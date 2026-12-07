#!/usr/bin/env python3
"""插件详情页富化数据管道：拉 contributors 数 / Builds on N 官方包数 / README 转 HTML。

用法:
  GITHUB_TOKEN=xxx python scripts/fetch-repo-enrich.py [--limit 100] [--start 0]

- contributors:  GitHub REST /repos/{o}/{r}/contributors?per_page=1&anon=1，从 Link header 的 last 页号取总数
- depsOfficial:  npm 源统计 registry dependencies 里 @deepseek-ai/* 数；git 源读 raw package.json
- README:        GitHub /repos/{o}/{r}/readme (raw) 或 npm readme，marked 转 HTML 存 readmes.json

输出:
  src/data/readmes.json           { slug: {html, updatedAt} }
  plugins.json 写回 contributors / depsOfficial / repoOwner 字段

限流: --limit N 默认 100；已拉取且有 updatedAt 的跳过（--force 重拉）。
  --slugs a,b,c  只富化这些 slug（优先 backlog / issue-ingest）。
"""
import argparse
import importlib.util
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
DATA = os.path.join(ROOT, "src", "data", "plugins.json")
README_OUT = os.path.join(ROOT, "src", "data", "readmes.json")
MAX_README_MD_CHARS = 80_000
MAX_READMES_BYTES = 90 * 1024 * 1024  # Keep safely under GitHub's 100 MB hard file limit


def _load_ssg_slugs(db):
    """Only SSG plugin pages read src/data/readmes.json; Pages Functions do not."""
    path = os.path.join(os.path.dirname(__file__), "gen-plugin-fallback.py")
    spec = importlib.util.spec_from_file_location("gen_plugin_fallback", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    en_i, zh_i = mod.load_indexable()
    slugs = set()
    for items in db.values():
        for p in items:
            if mod.ssg_en(p, en_i) or mod.ssg_zh(p, zh_i):
                slugs.add(p.get("slug") or p["name"])
    return slugs
API = "https://api.github.com"
NPM = "https://registry.npmjs.org"

TOKEN = os.environ.get("GITHUB_TOKEN", "") or os.environ.get("GH_TOKEN", "")
if not TOKEN:
    try:
        r = subprocess.run(
            ["git", "credential", "fill"],
            input="protocol=https\nhost=github.com\n\n",
            capture_output=True, text=True, timeout=10,
        )
        for line in (r.stdout or "").splitlines():
            if line.startswith("password="):
                TOKEN = line.split("=", 1)[1].strip()
                break
    except Exception:
        TOKEN = TOKEN or ""
HDRS = {"User-Agent": "dshbase-enrich", "Accept": "application/vnd.github+json"}
if TOKEN:
    HDRS["Authorization"] = "Bearer " + TOKEN


def gh(path, raw=False, timeout=20):
    hdr = dict(HDRS)
    if raw:
        hdr["Accept"] = "application/vnd.github.raw"
    req = urllib.request.Request(API + path, headers=hdr)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        if raw:
            return r.read().decode("utf-8", errors="replace")
        return (json.loads(r.read()), dict(r.headers))


def gh_headers(path, timeout=20):
    req = urllib.request.Request(API + path, headers=HDRS, method="HEAD")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return dict(r.headers)


def parse_repo(url):
    m = re.search(r"github\.com/([^/\s]+)/([^/\s#?]+)", url or "")
    if not m:
        return None
    return f"{m.group(1)}/{m.group(2)}".removesuffix(".git")


def fetch_contributors(repo):
    """contributors 总数：per_page=1 拿 Link header last 页号。"""
    try:
        hdrs = gh_headers(f"/repos/{repo}/contributors?per_page=1&anon=1")
        link = hdrs.get("Link", "")
        m = re.search(r'page=(\d+)>; rel="last"', link)
        return int(m.group(1)) if m else (1 if "page=" in link else 0)
    except Exception:
        return 0


def fetch_deps(repo, pkg):
    """Builds on N official DSH packages。统计 dependencies + peerDependencies 里的 @deepseek-ai/*。
    npm 源从 registry；git 源从 raw package.json。devDependencies 不算（构建工具非运行时）。"""
    deps = {}
    peers = {}
    if pkg:
        try:
            with urllib.request.urlopen(NPM + "/" + pkg.replace("/", "%2F"), timeout=20) as r:
                d = json.loads(r.read())
            v = d["dist-tags"]["latest"]
            deps = d["versions"][v].get("dependencies", {})
            peers = d["versions"][v].get("peerDependencies", {})
        except Exception:
            deps = {}
    elif repo:
        try:
            with urllib.request.urlopen(
                    f"https://raw.githubusercontent.com/{repo}/main/package.json", timeout=20) as r:
                d = json.loads(r.read())
            deps = d.get("dependencies", {})
            peers = d.get("peerDependencies", {})
        except Exception:
            try:
                with urllib.request.urlopen(
                        f"https://raw.githubusercontent.com/{repo}/master/package.json", timeout=20) as r:
                    d = json.loads(r.read())
                deps = d.get("dependencies", {})
                peers = d.get("peerDependencies", {})
            except Exception:
                deps = {}
    merged = {**deps, **peers}
    official = sum(1 for k in merged if k.startswith("@deepseek-ai/"))
    return len(merged), official


def fetch_readme(repo, pkg):
    """README 原文（优先 GitHub，npm 源兜底 registry readme）。"""
    if repo:
        try:
            return gh(f"/repos/{repo}/readme", raw=True)
        except Exception:
            pass
    if pkg:
        try:
            with urllib.request.urlopen(NPM + "/" + pkg.replace("/", "%2F"), timeout=20) as r:
                d = json.loads(r.read())
            v = d["dist-tags"]["latest"]
            rm = d["versions"][v].get("readme") or d.get("readme")
            if rm:
                return rm
        except Exception:
            pass
    return ""


def detect_branch(repo):
    """探测仓库默认分支（main/master）。"""
    for b in ("main", "master"):
        try:
            with urllib.request.urlopen(f"https://raw.githubusercontent.com/{repo}/{b}/package.json", timeout=10):
                return b
        except Exception:
            continue
    return "main"


def sanitize_html(html, repo=None, branch="main"):
    """剥离第三方 README 里的危险内容；相对路径资源重写为 GitHub raw URL。"""
    # 1. 删 script/style/iframe/object/embed
    html = re.sub(r'<(script|style|iframe|object|embed|form)\b.*?</\1>', '', html, flags=re.S | re.I)
    html = re.sub(r'<script\b[^>]*>.*', '', html, flags=re.S | re.I)  # 未闭合的兜底
    # 2. 删 on* 事件属性
    html = re.sub(r'\son\w+\s*=\s*("[^"]*"|\'[^\']*\'|[^\s>]+)', '', html, flags=re.I)
    # 3. 禁 javascript:/data: 协议链接
    html = re.sub(r'(href|src)\s*=\s*(["\'])\s*(?:javascript|data|vbscript):[^"\']*\2', r'\1=\2#\2', html, flags=re.I)
    # 4. 相对路径重写：
    #    - src（图片/资源）→ jsDelivr CDN（国内可访问）
    #    - href（链接）→ 锚点保留；.md/相对路径 → GitHub 页面（避免跳到 raw 源文件）
    if repo:
        cdn = f"https://cdn.jsdelivr.net/gh/{repo}@{branch}/"
        gh_base = f"https://github.com/{repo}/blob/{branch}/"
        def _rw(m):
            attr, path = m.group(1), m.group(2)
            if path.startswith(("#", "mailto:", "data:", "http")):
                return m.group(0)
            clean = path
            while clean.startswith("./"):
                clean = clean[2:]
            if attr == "src":
                return f'{attr}="{cdn}{clean}"'
            return f'{attr}="{gh_base}{clean}"'
        html = re.sub(r'(src|href)="([^"]*)"', _rw, html)
    # 5. Demote embedded README headings (h1→h2 … h5→h6) when h1 exists so plugin pages keep a single <h1>
    if re.search(r'<h1(?:\s|>)', html, flags=re.I):
        for level in range(5, 0, -1):
            html = re.sub(rf'<h{level}(\s|>)', rf'<h{level + 1}\1', html, flags=re.I)
            html = re.sub(rf'</h{level}\s*>', f'</h{level + 1}>', html, flags=re.I)
    # 6. Ensure every <img> has a non-empty alt attribute without touching quoted attribute values (e.g. src URLs containing "-alt/" or "?alt=media")
    _attr_re = re.compile(r'\s*([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s"\'>]+)))?')
    def _ensure_alt(m):
        attrs, close = m.group(1), m.group(2)
        kept = []
        has_valid_alt = False
        dropped_alt = False
        for tok in _attr_re.finditer(attrs):
            full, name, dq, sq, unq = tok.group(0), tok.group(1), tok.group(2), tok.group(3), tok.group(4)
            if name.lower() == "alt":
                val = dq if dq is not None else (sq if sq is not None else (unq or ""))
                if not has_valid_alt and val.strip():
                    has_valid_alt = True
                    kept.append(" " + full.lstrip())
                else:
                    dropped_alt = True
            else:
                kept.append(" " + full.lstrip())
        if has_valid_alt and not dropped_alt:
            return m.group(0)
        if not has_valid_alt:
            label = (repo.split("/")[-1] if repo else "Plugin") + " screenshot"
            label = label.replace('"', '&quot;')
            kept.append(f' alt="{label}"')
        return f'<img{"".join(kept)}{close}>'
    html = re.sub(r'<img\b((?:[^>"\']|"[^"]*"|\'[^\']*\')*?)(\s*/?)>', _ensure_alt, html, flags=re.I)
    return html


def to_html(md, repo=None, branch="main"):
    """markdown → HTML（用 marked，node 侧），后处理 sanitize + 相对路径重写。"""
    if not md:
        return ""
    try:
        r = subprocess.run(
            ["node", "-e", "const {marked}=require('marked');let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(marked.parse(s,{breaks:true})))"],
            input=md.encode("utf-8"),
            capture_output=True,
            timeout=30,
        )
        out = (r.stdout or b"").decode("utf-8", errors="replace")
        if r.returncode == 0 and out.strip():
            return sanitize_html(out, repo, branch)
    except Exception:
        pass
    # fallback: 基本转义 + 段落
    import html as _html
    esc = _html.escape(md)
    esc = re.sub(r"^#{1,4} (.+)$", r"<h2>\1</h2>", esc, flags=re.M)
    esc = re.sub(r"`([^`]+)`", r"<code>\1</code>", esc)
    esc = re.sub(r"\[([^\]]+)\]\((https?://[^)]+)\)", r'<a href="\1" rel="noopener">\2</a>', esc)
    return f"<div class=\"readme-fallback\">{esc}</div>"


def _flush(db, readmes, ssg_slugs=None):
    json.dump(db, open(DATA, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    if ssg_slugs is not None:
        # Prune README entries for non-SSG plugins (never rendered; keeps file under GitHub 100 MB cap).
        for k in list(readmes):
            if k not in ssg_slugs:
                del readmes[k]
    raw = json.dumps(readmes, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(raw) > MAX_READMES_BYTES:
        # Safety trim: evict largest READMEs in O(1)/key until under MAX_READMES_BYTES so git push never hits GH001.
        entry_sizes = [
            (
                len(json.dumps(k, ensure_ascii=False).encode("utf-8"))
                + len(json.dumps(v, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
                + 2,
                k,
            )
            for k, v in readmes.items()
        ]
        entry_sizes.sort(reverse=True)
        est_bytes = len(raw)
        idx = 0
        while est_bytes > MAX_READMES_BYTES and idx < len(entry_sizes):
            sz, k = entry_sizes[idx]
            idx += 1
            del readmes[k]
            est_bytes -= sz
        raw = json.dumps(readmes, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        while len(raw) > MAX_READMES_BYTES and idx < len(entry_sizes):
            _, k = entry_sizes[idx]
            idx += 1
            del readmes[k]
            raw = json.dumps(readmes, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with open(README_OUT, "wb") as f:
        f.write(raw)


def _needs_enrich(p, readmes, force):
    """未打标、缓存失效、或还没有 README 缓存的，都要跑。"""
    if force:
        return True
    if not p.get("slug") and not p.get("name"):
        return False
    cur = f"{p.get('updated')}|{p.get('ver')}"
    return (p.get("_enriched") or "") != cur


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=100)
    ap.add_argument("--start", type=int, default=0)
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--slugs", type=str, default="",
                    help="Comma-separated slugs to enrich preferentially (filter queue to these)")
    args = ap.parse_args()

    db = json.load(open(DATA, encoding="utf-8"))
    ssg_slugs = _load_ssg_slugs(db)
    readmes = {}
    if os.path.exists(README_OUT):
        readmes = json.load(open(README_OUT, encoding="utf-8"))

    allp = []
    for items in db.values():
        for p in items:
            allp.append(p)
    pending = [p for p in allp if _needs_enrich(p, readmes, args.force)]
    slug_filter = {s.strip() for s in args.slugs.split(",") if s.strip()}
    if slug_filter:
        pending = [p for p in pending if p.get("slug") in slug_filter]
        # also include already-enriched if force not set but missing from readmes
        if not args.force:
            have = set(readmes)
            extra = [p for p in allp if p.get("slug") in slug_filter and p.get("slug") not in have and p not in pending]
            pending = extra + pending
    queue = pending[args.start:args.start + args.limit]
    print(f"catalog={len(allp)} pending={len(pending)} this_run={len(queue)} (start={args.start} limit={args.limit} slugs={sorted(slug_filter) or 'ALL'})", flush=True)

    done = 0
    for i, p in enumerate(queue, 1):
        name = p["name"]
        repo = parse_repo(p.get("url"))
        pkg = p.get("pkg") or ""
        cur = f"{p.get('updated')}|{p.get('ver')}"
        if not repo and not pkg:
            p["_enriched"] = cur
            print(f"[{i}/{len(queue)}] {name}: skip (no repo/pkg)", flush=True)
            continue
        time.sleep(0.15)

        contrib = fetch_contributors(repo) if repo else 0
        dep_cnt, dep_off = fetch_deps(repo, pkg)
        p["contributors"] = contrib
        p["depCount"] = dep_cnt
        p["depsOfficial"] = dep_off
        p["repoOwner"] = repo.split("/")[0] if repo else (pkg.split("/")[0].lstrip("@") if "/" in pkg else "")
        p["_enriched"] = cur  # 即使无 README 也打标，避免永久重试

        slug = p.get("slug") or name
        md = fetch_readme(repo, pkg) if slug in ssg_slugs else ""
        if md:
            if len(md) > MAX_README_MD_CHARS:
                md = md[:MAX_README_MD_CHARS]
            branch = detect_branch(repo) if repo else "main"
            readmes[slug] = {"html": to_html(md, repo, branch), "updatedAt": p.get("updated", "")}
        done += 1
        print(f"[{i}/{len(queue)}] {name}: contrib={contrib} deps={dep_cnt} official={dep_off} readme={len(md)}", flush=True)
        if done % 40 == 0:
            _flush(db, readmes, ssg_slugs)
            print(f"  flushed ({done} new, readmes={len(readmes)})", flush=True)

    _flush(db, readmes, ssg_slugs)
    left = len([p for p in allp if _needs_enrich(p, readmes, False)])
    print(f"done: {done} plugins enriched, readmes={len(readmes)}, still_pending={left}")


if __name__ == "__main__":
    main()
