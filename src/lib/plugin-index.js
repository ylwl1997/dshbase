/**
 * Plugin helpers.
 *
 * Historical note: googlebot noindex via indexable-plugins.json whitelist was
 * a regression for organic plugin-detail traffic. Plugin detail pages (EN+ZH)
 * are indexable again — Astro SSG and Pages Functions on-demand renderer alike.
 * Keep whitelist data/scripts for analytics only.
 *
 * Soft-deleted plugin URLs that 301 via public/_redirects must not appear in
 * sitemaps (see scripts/gen-sitemap.py).
 */
import plugins from '../data/plugins.json';
import indexable from '../data/indexable-plugins.json';
export { demoteReadmeHeadings, ensureImgAlt } from '../../functions/_data/plugin-seo.js';

const enSet = new Set(indexable.en);
const zhSet = new Set(indexable.zh);

/** @deprecated Whitelist kept for analytics; plugin pages no longer use this for robots. */
export function isPluginIndexable(slug, lang = 'en') {
  return lang === 'zh' ? zhSet.has(slug) : enSet.has(slug);
}

export function allPluginsFlat() {
  return Object.entries(plugins).flatMap(([cat, items]) =>
    items.map((p) => ({ ...p, cat, slug: p.slug ?? p.name })),
  );
}

export const INDEXABLE_COUNTS = indexable.counts;
