// What each page tells search engines and link previews. The build uses it for the home page too,
// so it imports nothing from Node or the browser.
import { pageTitle, SITE_NAME } from '../lib/titles.ts';

export const DEFAULT_DESCRIPTION =
  'Read film reviews from Cinema Gate members, see the highest rated films, and share your own ratings and reviews.';

export interface PageHead {
  /** The page's own name, such as "Clayface (2026)"; null on the home page. */
  name: string | null;
  description: string;
  /** The page's one address, such as /films/550, or null when there isn't one. */
  path: string | null;
  /** False keeps the page out of search results. */
  index: boolean;
  type: 'website' | 'video.movie' | 'profile';
  /** `wide` pictures suit large link previews. */
  image?: { url: string; alt: string; wide: boolean } | null;
  /** Structured data for search engines (schema.org). */
  data?: Record<string, unknown> | null;
}

export const HOME_HEAD: PageHead = {
  name: null,
  description: DEFAULT_DESCRIPTION,
  path: '/',
  index: true,
  type: 'website',
  data: { '@context': 'https://schema.org', '@type': 'WebSite', name: SITE_NAME },
};

const START = '<!-- page-head -->';
const END = '<!-- /page-head -->';

/**
 * Where the site lives for search engines: SITE_URL, else the production address Vercel provides.
 * Null when neither is set; then the address someone asked for is used.
 */
export function configuredSiteUrl(env: Record<string, string | undefined>): string | null {
  const production = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const raw = env.SITE_URL?.trim() || (production ? `https://${production}` : '');
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
  } catch {
    return null;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Shortens text to at most `max` characters, at a word break. */
export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, '')}…`;
}

export function renderHead(head: PageHead, siteUrl: string | null): string {
  const url = siteUrl && head.path ? siteUrl + head.path : null;
  const data = head.data && url ? { ...head.data, url } : head.data;
  const meta = (key: 'name' | 'property', name: string, content: string) =>
    `<meta ${key}="${name}" content="${escapeHtml(content)}" />`;
  const tags = [
    `<title>${escapeHtml(pageTitle(head.name))}</title>`,
    meta('name', 'description', head.description),
    head.index ? null : meta('name', 'robots', 'noindex'),
    head.index && url ? `<link rel="canonical" href="${escapeHtml(url)}" />` : null,
    meta('property', 'og:site_name', SITE_NAME),
    meta('property', 'og:title', head.name ?? pageTitle(null)),
    meta('property', 'og:description', head.description),
    meta('property', 'og:type', head.type),
    url ? meta('property', 'og:url', url) : null,
    head.image ? meta('property', 'og:image', head.image.url) : null,
    head.image ? meta('property', 'og:image:alt', head.image.alt) : null,
    meta('name', 'twitter:card', head.image?.wide ? 'summary_large_image' : 'summary'),
    data
      // "<" is escaped so text such as "</script>" in a title can't end the block early.
      ? `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`
      : null,
  ];
  return tags.filter(Boolean).map((tag) => `    ${tag}`).join('\n');
}

/** Puts a page's head tags into the built index.html, between its page-head markers. */
export function withHead(template: string, headTags: string): string {
  const start = template.indexOf(START);
  const end = template.indexOf(END, start);
  if (start < 0 || end < 0) throw new Error('index.html is missing its page-head markers.');
  return `${template.slice(0, start + START.length)}\n${headTags}\n    ${template.slice(end)}`;
}

export function renderSitemap(siteUrl: string, pages: Array<{ path: string; updated?: string | null }>): string {
  const entries = pages.map(({ path, updated }) => {
    const day = updated && /^\d{4}-\d{2}-\d{2}/.test(updated) ? updated.slice(0, 10) : null;
    return `  <url><loc>${escapeHtml(siteUrl + path)}</loc>${day ? `<lastmod>${day}</lastmod>` : ''}</url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`;
}

/** Test copies of the site ask search engines to stay away. */
export function renderRobots(siteUrl: string, indexable: boolean): string {
  return indexable ? `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n';
}
