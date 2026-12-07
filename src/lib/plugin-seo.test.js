import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPluginDescription,
  buildPluginTitle,
  demoteReadmeHeadings,
  ensureImgAlt,
  fitDescription,
  fitTitle,
} from '../../functions/_data/plugin-seo.js';
import { renderPluginPage } from '../../functions/_data/render-plugin.js';
import { onRequest as badgeOnRequest } from '../../functions/badges/[slug].js';

test('fitTitle keeps every title <= 68 chars and preserves brand suffix', () => {
  const long = 'DeepSeek Harness Install & Download — Official Channels + One-Line Setup (Windows / macOS / Linux / WSL) | dshbase';
  const out = fitTitle(long, 68);
  assert.ok(out.length <= 68, `expected <= 68, got ${out.length}: ${out}`);
  assert.ok(out.endsWith(' | dshbase'), `expected brand suffix: ${out}`);
});

test('fitDescription pads short EN/ZH descriptions without mangling already complete ones', () => {
  const shortZh = '把 DeepSeek Harness 塞进聊天软件。';
  const paddedZh = fitDescription(shortZh, 158, 'zh');
  assert.ok(paddedZh.length >= 80 && paddedZh.length <= 158, `len=${paddedZh.length}`);

  const fullZh = 'DeepSeek Harness（DSH）开源一切皆插件 Agent 中文站：提供 DSH 一键安装教程、26,000+ 插件目录、常见报错排错指南及与 Claude Code 深度对比，助你快速上手 DSH。';
  assert.equal(fitDescription(fullZh, 158, 'zh'), fullZh);

  const shortEn = 'DSH plugin guide.';
  const paddedEn = fitDescription(shortEn, 158, 'en');
  assert.ok(paddedEn.length >= 100 && paddedEn.length <= 158, `len=${paddedEn.length}`);
});

test('buildPluginDescription keeps EN >= 100 chars even with CJK unbroken summary and avoids EN/ZH duplicates', () => {
  const p = {
    slug: 'dsh-h3-seg-prompt-design',
    name: 'dsh-h3-seg-prompt-design',
    url: 'https://github.com/northern-penguin/dsh-h3-seg-prompt-design',
    desc: '一个DeepSeekHarness插件用于自动分割提示词设计并管理多段上下文与输出模板的高级工具集用于长文本处理场景',
    desc_zh: '一个DeepSeekHarness插件用于自动分割提示词设计并管理多段上下文与输出模板的高级工具集用于长文本处理场景',
  };
  const en = buildPluginDescription(p, 'Content', 'en');
  const zh = buildPluginDescription(p, 'Content', 'zh');
  assert.ok(en.length >= 100 && en.length <= 155, `en len=${en.length}: ${en}`);
  assert.ok(zh.length >= 80 && zh.length <= 155, `zh len=${zh.length}: ${zh}`);
  assert.notEqual(en.toLowerCase(), zh.toLowerCase());
  assert.ok(buildPluginTitle(p, 'Content', 'en').length <= 68);
  assert.ok(buildPluginTitle(p, 'Content', 'zh').length <= 68);
});

test('demoteReadmeHeadings downgrades h1..h5 -> h2..h6 and is idempotent once h1 is gone', () => {
  const raw = '<H1 id="top">Title</H1><h2>Sub</h2><p>Body</p>';
  const once = demoteReadmeHeadings(raw);
  assert.equal(once, '<h2 id="top">Title</h2><h3>Sub</h3><p>Body</p>');
  assert.equal(demoteReadmeHeadings(once), once);
});

test('ensureImgAlt fills missing/empty/whitespace alt without duplicating valid alt attributes', () => {
  assert.equal(
    ensureImgAlt('<img src="a.png">', 'Demo screenshot'),
    '<img src="a.png" alt="Demo screenshot">',
  );
  assert.equal(
    ensureImgAlt('<img src="a.png" alt="" width="18" />', 'Demo screenshot'),
    '<img src="a.png" width="18" alt="Demo screenshot" />',
  );
  assert.equal(
    ensureImgAlt('<img src="a.png" alt="   " width="18">', 'Demo screenshot'),
    '<img src="a.png" width="18" alt="Demo screenshot">',
  );
  assert.equal(
    ensureImgAlt('<img src="a.png" alt>', 'Demo screenshot'),
    '<img src="a.png" alt="Demo screenshot">',
  );
  assert.equal(
    ensureImgAlt('<img src="a.png" alt=" Leading space" width="18">', 'Demo screenshot'),
    '<img src="a.png" alt=" Leading space" width="18">',
  );
  assert.equal(
    ensureImgAlt('<img src="https://cdn.jsdelivr.net/gh/civaapple-alt/mini-dsh@main/home.jpg">', 'Demo'),
    '<img src="https://cdn.jsdelivr.net/gh/civaapple-alt/mini-dsh@main/home.jpg" alt="Demo">',
  );
  assert.equal(
    ensureImgAlt('<img src="https://firebasestorage.googleapis.com/v0/b/x/o/a.png?alt=media">', 'Demo'),
    '<img src="https://firebasestorage.googleapis.com/v0/b/x/o/a.png?alt=media" alt="Demo">',
  );
  assert.equal(
    ensureImgAlt('<img alt="" src="https://cdn.jsdelivr.net/gh/user-alt/repo@main/a.png?alt=media" width="20" />', 'Demo'),
    '<img src="https://cdn.jsdelivr.net/gh/user-alt/repo@main/a.png?alt=media" width="20" alt="Demo" />',
  );
});

test('renderPluginPage outputs compliant SEO tags for EN and ZH dynamic plugin pages', async () => {
  const p = {
    slug: 'awesome-dsh-background-plugin-super-long-slug-name-for-testing-title-cap',
    name: 'awesome-dsh-background-plugin-super-long-slug-name-for-testing-title-cap',
    url: 'https://github.com/octocat/awesome-dsh-background-plugin',
    cat: 'Developer',
    stars: 42,
    test: 'listed',
    desc: '',
    desc_zh: '',
  };
  for (const lang of ['en', 'zh']) {
    const res = renderPluginPage(p, lang);
    const html = await res.text();
    const title = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '';
    const desc = html.match(/<meta name="description" content="([^"]*)"/i)?.[1] || '';
    const h1s = html.match(/<h1(?:\s[^>]*)?>/gi) || [];
    const canon = html.match(/<link rel="canonical" href="([^"]*)"/i)?.[1] || '';
    assert.ok(title.length > 0 && title.length <= 70, `${lang} title len=${title.length}`);
    assert.ok(desc.length >= (lang === 'zh' ? 80 : 100) && desc.length <= 160, `${lang} desc len=${desc.length}`);
    assert.equal(h1s.length, 1, `${lang} h1 count`);
    assert.ok(canon.startsWith('https://dshbase.com/'), `${lang} canon=${canon}`);
  }
});

test('badge endpoint sets X-Robots-Tag: noindex, nofollow for both .svg and .svg/', async () => {
  for (const slug of ['dsh-lark-bot.svg', 'dsh-lark-bot.svg/']) {
    const res = await badgeOnRequest({ params: { slug } });
    assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow');
    assert.ok((res.headers.get('Content-Type') || '').includes('image/svg+xml'));
  }
});
