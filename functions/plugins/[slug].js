import fallback from '../_data/plugin-fallback.js';
import { renderPluginPage } from '../_data/render-plugin.js';

const RESERVED = new Set(['directory', 'compare']);
const RENAMES = {
  'dsh-plugin-market-internal': '/plugins/dsh-plugin-market-selfhosted/',
};

async function assetsOrNext(env, request) {
  const url = new URL(request.url);
  const candidates = [request];
  // try trailing-slash variants — CF asset keys are picky
  if (url.pathname.endsWith('/')) {
    const u = new URL(url); u.pathname = u.pathname.replace(/\/$/, '') || '/';
    candidates.push(new Request(u, request));
  } else {
    const u = new URL(url); u.pathname = u.pathname + '/';
    candidates.push(new Request(u, request));
  }
  for (const req of candidates) {
    const res = await env.ASSETS.fetch(req);
    if (res.status !== 404) return res;
  }
  return null;
}

export async function onRequestGet(context) {
  const slug = context.params.slug;
  const { request, env } = context;

  const renamed = RENAMES[slug];
  if (renamed) return Response.redirect(new URL(renamed, request.url), 301);

  if (RESERVED.has(slug)) {
    const asset = await assetsOrNext(env, request);
    if (asset) return asset;
    // last resort: do not emit plain "Not found" — redirect to directory index path
    return Response.redirect(new URL('/plugins/directory/', request.url), 302);
  }

  const asset = await assetsOrNext(env, request);
  if (asset) return asset;

  const p = fallback[slug];
  if (!p) {
    return Response.redirect(new URL('/plugins/directory/', request.url), 302);
  }
  return renderPluginPage(p, 'en');
}

export async function onRequestHead(context) {
  const res = await onRequestGet(context);
  return new Response(null, { status: res.status, headers: res.headers });
}
