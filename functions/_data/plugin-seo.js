/**
 * Shared SEO title & meta description builders for both Astro SSG plugin pages
 * and Cloudflare Pages Functions on-demand plugin pages.
 *
 * Keeps every title <= 68 chars and every description unique & 55-158 chars
 * to satisfy Bing Webmaster Tools / Google SEO guidelines.
 */

export const SLOT_EN = {
  Developer: 'Tools', 'AI Models': 'Model', 'UI & Skins': 'UI', Knowledge: 'Skills',
  Desktop: 'Desktop', Automation: 'Workflow', Network: 'Integrations', Browser: 'Browser',
  Terminal: 'Terminal', Storage: 'Storage', Vision: 'Vision', Data: 'Data',
  Security: 'Security', Productivity: 'Productivity', Content: 'Content',
};

export const SLOT_ZH = {
  Developer: '工具', 'AI Models': '模型', 'UI & Skins': '界面', Knowledge: '技能',
  Desktop: '桌面端', Automation: '工作流', Network: '集成', Browser: '浏览器',
  Terminal: '终端', Storage: '存储', Vision: '视觉', Data: '数据',
  Security: '安全', Productivity: '效率', Content: '内容',
};

const PLACEHOLDER_DESC_RE = /^(?:no description\.?|no description provided\.?|n\/a|none|tbd|todo|coming soon\.?|无描述[。.]?|暂无描述[。.]?|暂无简介[。.]?|deepseek harness plugin\.?|dsh plugin\.?)$/i;

function collapseWs(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function cleanMarkdown(s) {
  let out = String(s || '');
  // Convert markdown links [label](url) -> label
  out = out.replace(/\[([^\]]+)\]\((?:https?:\/\/[^)\s]+)\)/g, '$1');
  // Strip inline formatting chars without breaking snake_case error codes / identifiers
  out = out.replace(/__|[*`~#>]+/g, ' ');
  return collapseWs(out);
}

function trimClean(s, maxLen, minLen = 0) {
  const str = collapseWs(s);
  if (str.length <= maxLen) return str;
  if (maxLen <= 1) return str.slice(0, maxLen);
  const budget = maxLen - 1; // leave room for ellipsis
  let cut = str.slice(0, budget);
  // Prefer breaking at a natural boundary without ever dropping below minLen
  const minBreak = Math.min(budget, Math.max(minLen, Math.floor(budget * 0.72)));
  let breakIdx = -1;
  for (let i = cut.length - 1; i >= minBreak; i--) {
    const ch = cut[i];
    if (ch === ' ' || ch === '—' || ch === '–' || ch === ':' || ch === '：' || ch === ',' || ch === '，' || ch === '、' || ch === ';' || ch === '；' || ch === '·' || ch === '|') {
      breakIdx = i;
      break;
    }
  }
  if (breakIdx >= minBreak) {
    const candidate = cut.slice(0, breakIdx).replace(/[\s—–:：,，、;；·|\-([（【]+$/u, '');
    if (candidate.length + 1 >= minLen) {
      cut = candidate;
    }
  } else {
    const trimmed = cut.replace(/[\s—–:：,，、;；·|\-([（【]+$/u, '');
    if (trimmed.length + 1 >= minLen) {
      cut = trimmed;
    }
  }
  return `${cut}…`;
}

/** Normalize any page <title> so it never exceeds maxLen (default 68 chars). */
export function fitTitle(raw, maxLen = 68) {
  const str = collapseWs(raw);
  if (str.length <= maxLen) return str;

  // Preserve brand suffix when present
  const suffixes = [' | dshbase 中文', ' | dshbase'];
  for (const sfx of suffixes) {
    if (str.endsWith(sfx)) {
      const stem = str.slice(0, -sfx.length).trim();
      // Try shorter " | dshbase" before truncating stem
      const shortSfx = ' | dshbase';
      if (sfx !== shortSfx && stem.length + shortSfx.length <= maxLen) {
        return `${stem}${shortSfx}`;
      }
      const useSfx = shortSfx;
      const stemBudget = maxLen - useSfx.length;
      if (stemBudget >= 12) {
        return `${trimClean(stem, stemBudget)}${useSfx}`;
      }
    }
  }
  return trimClean(str, maxLen);
}

/**
 * Normalize any <meta name="description"> to stay within [minLen, maxLen].
 * Bing Webmaster Tools ruleId=118 flags descriptions under ~100 chars (even in CJK),
 * so pass locale ('en' | 'zh') to pad short descriptions cleanly to >= 100 chars
 * without mutating already-complete hand-crafted descriptions.
 */
export function fitDescription(raw, maxLen = 158, locale = '') {
  let out = collapseWs(cleanMarkdown(raw));
  const minTarget = locale === 'zh' ? 100 : locale === 'en' ? 105 : 0;
  if (minTarget && out && out.length < minTarget) {
    const pads = locale === 'zh'
      ? [
          '——dshbase 提供 DeepSeek Harness（DSH）安装教程、插件目录与排错指南。',
          '涵盖 DSH 一键安装命令、实测兼容状态与开源插件生态。',
        ]
      : [
          ' — DeepSeek Harness (DSH) install guides, tutorials, and verified plugin directory on dshbase.',
          ' Browse DSH plugins, setup commands, and troubleshooting tips.',
        ];
    for (const pad of pads) {
      if (out.length >= minTarget) break;
      if (!out.includes(pad.slice(4, 18))) {
        out = `${out.replace(/[。.\s]+$/u, '')}${pad}`;
      }
    }
  }
  const minTrim = locale === 'zh' ? 95 : 102;
  return trimClean(out, maxLen, Math.min(minTrim, out.length));
}

export function extractOwner(p) {
  const explicit = collapseWs(p?.repoOwner || '');
  if (explicit) return explicit;
  const url = String(p?.url || '');
  const m = url.match(/github\.com\/([^/\s#?]+)\//i);
  if (m) return m[1];
  const pkg = String(p?.pkg || '');
  if (pkg.startsWith('@') && pkg.includes('/')) {
    return pkg.slice(1, pkg.indexOf('/'));
  }
  return '';
}

export function buildPluginTitle(p, cat, lang = 'en') {
  const name = collapseWs(p?.name || p?.slug || 'Plugin');
  if (lang === 'zh') {
    const slot = SLOT_ZH[cat] || '插件';
    const c1 = `${name} — ${slot}插件 · DSH | dshbase`;
    if (c1.length <= 68) return c1;
    const c2 = `${name} — ${slot}插件 | dshbase`;
    if (c2.length <= 68) return c2;
    const c3 = `${name} | dshbase`;
    if (c3.length <= 68) return c3;
    return fitTitle(c3, 68);
  }
  const slot = SLOT_EN[cat] || 'Plugin';
  const c1 = `${name} — ${slot} Plugin for DSH | dshbase`;
  if (c1.length <= 68) return c1;
  const c2 = `${name} — DSH ${slot} | dshbase`;
  if (c2.length <= 68) return c2;
  const c3 = `${name} | dshbase`;
  if (c3.length <= 68) return c3;
  return fitTitle(c3, 68);
}

export function buildPluginDescription(p, cat, lang = 'en', opts = {}) {
  const slug = collapseWs(p?.slug || p?.name || 'plugin');
  const name = collapseWs(p?.name || slug);
  const owner = extractOwner(p);
  const rawSummary = lang === 'zh'
    ? (p?.desc_zh || p?.desc || '')
    : (p?.desc_en || p?.desc || p?.desc_zh || '');
  let summary = cleanMarkdown(rawSummary);
  if (
    !summary
    || PLACEHOLDER_DESC_RE.test(summary)
    || summary.toLowerCase() === name.toLowerCase()
    || summary.toLowerCase() === slug.toLowerCase()
  ) {
    summary = '';
  }

  const metaHow = collapseWs(
    opts.metaHow
      || (p?.npm && p?.pkg
        ? (lang === 'zh' ? 'npm 安装' : 'npm install')
        : (lang === 'zh' ? 'GitHub 源码安装' : 'GitHub source install')),
  );

  // Include slug whenever it differs from name (including case) so forked/duplicate-name plugins never share a description.
  const needSlug = slug !== name;

  if (lang === 'zh') {
    const slot = SLOT_ZH[cat] || '扩展';
    const idTag = needSlug ? `${name}（${slug}）` : name;
    const ownerBit = owner && !idTag.toLowerCase().includes(owner.toLowerCase()) ? `（${owner}）` : '';
    const prefix = `${idTag}${ownerBit} 是 DeepSeek Harness（DSH）${slot}插件`;
    let desc = summary
      ? `${prefix}：${summary}。支持${metaHow}，在 dshbase 查看安装命令、星标与实测兼容状态，快速扩展你的 DSH Agent 能力。`
      : `${prefix}，支持${metaHow}。在 dshbase 查看一键安装命令、GitHub 源码仓库、星标趋势与 DeepSeek Harness 实测兼容状态，快速为你的 DSH 扩展${slot}能力。`;
    if (desc.length < 110) {
      desc += ' 附 dsh plugin add 安装步骤、版本更新记录与 DeepSeek Harness 插件生态推荐。';
    }
    if (desc.length < 110) {
      desc += ' 访问 dshbase 获取完整 DSH 教程与排错指南。';
    }
    return fitDescription(desc, 155);
  }

  const slot = SLOT_EN[cat] || 'Extension';
  const idTag = needSlug ? `${name} (${slug})` : name;
  const ownerBit = owner && !idTag.toLowerCase().includes(owner.toLowerCase()) ? ` by ${owner}` : '';
  const prefix = `${idTag}${ownerBit} — DSH ${slot} plugin`;
  let desc = summary
    ? `${prefix}: ${summary} Install via ${metaHow} and check DeepSeek Harness compatibility, stars, and setup guide on dshbase.`
    : `${prefix}. Install via ${metaHow} and view setup commands, GitHub stars, and DeepSeek Harness (DSH) compatibility status on dshbase.`;
  if (desc.length < 110) {
    desc += ' Browse verified DeepSeek Harness plugins, install commands, and troubleshooting guides on dshbase.';
  }
  return fitDescription(desc, 155);
}

/** Demote README headings one level (h1→h2 … h5→h6) so the page keeps a single h1. Idempotent when no h1 remains. */
export function demoteReadmeHeadings(html) {
  if (!html) return '';
  if (!/<h1(?:\s|>)/i.test(html)) return html;
  let out = html;
  for (let n = 5; n >= 1; n--) {
    const reOpen = new RegExp(`<h${n}(\\s|>)`, 'gi');
    const reClose = new RegExp(`</h${n}\\s*>`, 'gi');
    out = out.replace(reOpen, `<h${n + 1}$1`).replace(reClose, `</h${n + 1}>`);
  }
  return out;
}

/** Ensure every <img> in third-party README HTML has a non-empty alt attribute without touching quoted attribute values (e.g. src URLs containing "-alt/" or "?alt=media"). */
export function ensureImgAlt(html, fallbackAlt = 'Plugin screenshot') {
  if (!html) return '';
  const safeAlt = String(fallbackAlt || 'Plugin screenshot')
    .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const attrRe = /\s*([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  return html.replace(/<img\b((?:[^>"']|"[^"]*"|'[^']*')*?)(\s*\/?)>/gi, (m, attrs, close) => {
    const kept = [];
    let hasValidAlt = false;
    let droppedAlt = false;
    attrRe.lastIndex = 0;
    let tok;
    while ((tok = attrRe.exec(attrs)) !== null) {
      const [full, name, dq, sq, unq] = tok;
      if (name.toLowerCase() === 'alt') {
        const val = dq ?? sq ?? unq ?? '';
        if (!hasValidAlt && val.trim().length > 0) {
          hasValidAlt = true;
          kept.push(` ${full.trimStart()}`);
        } else {
          droppedAlt = true;
        }
      } else {
        kept.push(` ${full.trimStart()}`);
      }
    }
    if (hasValidAlt && !droppedAlt) return m;
    if (!hasValidAlt) kept.push(` alt="${safeAlt}"`);
    return `<img${kept.join('')}${close}>`;
  });
}
