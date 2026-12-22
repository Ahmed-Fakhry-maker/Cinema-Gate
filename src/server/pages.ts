// Serves the site's pages, each with its own title, description and link preview, plus robots.txt and
// the sitemap. Search engines and link previews read these without running the site's JavaScript.
import type express from 'express';
import { cataloguePath, filmPath, parseCatalogueQuery, parseRoute, type CatalogueQuery } from '../lib/routes.ts';
import { catalogueName, filmName, memberName } from '../lib/titles.ts';
import type { FilmSummary, MemberProfile } from '../types/cinema.ts';
import {
  clip, DEFAULT_DESCRIPTION, HOME_HEAD, renderHead, renderRobots, renderSitemap, withHead, type PageHead,
} from './page-head.ts';
import { markPerMinute } from './rate-limit.ts';
import { withTimeout } from './resilience.ts';

/** Sent when the server fetches its own index.html, so that request can never come back here. */
export const TEMPLATE_REQUEST_HEADER = 'x-cinema-gate-template';

export interface PageOptions {
  /** The built index.html for this request. */
  template(req: express.Request): Promise<string>;
  /** Sent with every page, such as the site's security policy. */
  headers?: Array<{ key: string; value: string }>;
  /** Where search engines should find the site. By default, the address that was asked for. */
  siteUrl?: string | null;
  /** False on test copies of the site, which search engines should leave alone. */
  indexable?: boolean;
  /** Pages one visitor may have filled in from TMDB or storage a minute; later ones get the site's description. Defaults to 300. */
  lookupsPerMinute?: number;
}

export interface PageLookups {
  /** Null when there is no such film. `ratingsKnown` is false when member ratings couldn't be read. */
  film(slug: string): Promise<{ film: FilmSummary; ratingsKnown: boolean } | null>;
  member(id: string): Promise<MemberProfile | null>;
  genres(): Promise<string[]>;
  /** Films and members worth finding in search results. */
  listed(): Promise<Array<{ path: string; updated: string | null }>>;
}

// A page waits this long for film or member details before going out with the site's own description.
const LOOKUP_TIMEOUT_MS = 2500;
const SITEMAP_TIMEOUT_MS = 15_000;
const STATIC_PAGES = ['/', '/browse', '/browse?sort=rating', '/privacy'];
// What TMDB records say when nobody knows the director.
const UNKNOWN_DIRECTORS = new Set(['', 'Unknown', 'TMDB Archive']);
// Files the build makes. Asking for one that isn't there gets a plain 404, not a page.
const FILE = /\.(?:js|mjs|css|map|json|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|txt|xml|html?|tsx?|jsx)$/i;

interface Page {
  head: PageHead;
  status: number;
  /** How long shared caches may keep the page. Vercel empties its cache with every release. */
  seconds: number;
}

const shared = (seconds: number) => `public, max-age=0, s-maxage=${seconds}, stale-while-revalidate=${seconds * 2}`;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

function filmHead(film: FilmSummary, ratingsKnown: boolean): PageHead {
  const name = filmName(film.title, film.releaseYear);
  const rated = ratingsKnown && film.reviewCount > 0 && film.averageRating !== null;
  const director = UNKNOWN_DIRECTORS.has(film.director.trim()) ? '' : film.director.trim();
  const plot = film.plotBrief.trim();
  const lead = rated ? `Rated ${film.averageRating}/10 by ${plural(film.reviewCount, 'member')} on Cinema Gate.` : '';
  const about = plot || `${name}${director ? `, directed by ${director}` : ''}.`;
  return {
    name,
    description: clip(`${lead} ${about}`, 160),
    path: filmPath(film.slug),
    index: true,
    type: 'video.movie',
    image: film.backdropUrl ? { url: film.backdropUrl, alt: `A scene from ${film.title}`, wide: true }
      : film.posterUrl ? { url: film.posterUrl, alt: `Poster for ${film.title}`, wide: false }
      : null,
    data: {
      '@context': 'https://schema.org',
      '@type': 'Movie',
      name: film.title,
      ...(film.posterUrl ? { image: film.posterUrl } : {}),
      ...(film.releaseYear > 0 ? { dateCreated: String(film.releaseYear) } : {}),
      ...(plot ? { description: plot } : {}),
      ...(director ? { director: director.split(', ').map((person) => ({ '@type': 'Person', name: person })) } : {}),
      ...(film.genres.length ? { genre: film.genres } : {}),
      ...(film.runtimeMinutes > 0
        ? { duration: `PT${Math.floor(film.runtimeMinutes / 60)}H${film.runtimeMinutes % 60}M` } : {}),
      // Only ratings members gave here, never TMDB's.
      ...(rated ? {
        aggregateRating: {
          '@type': 'AggregateRating', ratingValue: film.averageRating, bestRating: 10, worstRating: 1,
          ratingCount: film.reviewCount,
        },
      } : {}),
    },
  };
}

function memberHead(member: MemberProfile, path: string): PageHead {
  const since = member.since
    ? ` since ${new Date(member.since).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}`
    : '';
  const description = member.reviewCount > 0
    ? `Read ${member.name}’s film reviews on Cinema Gate: ${plural(member.reviewCount, 'review')} and ${plural(member.ratingCount, 'rating')}${since}.`
    : member.ratingCount > 0
      ? `${member.name} on Cinema Gate: ${plural(member.ratingCount, 'rating')}${since}.`
      : `${member.name} is a Cinema Gate member.`;
  return {
    name: memberName(member.name),
    description,
    path,
    // A page without written reviews has little to read yet.
    index: member.reviewCount > 0,
    type: 'profile',
    data: {
      '@context': 'https://schema.org',
      '@type': 'ProfilePage',
      ...(member.since ? { dateCreated: member.since } : {}),
      mainEntity: {
        '@type': 'Person',
        name: member.name,
        identifier: String(member.id),
        interactionStatistic: {
          '@type': 'InteractionCounter',
          interactionType: 'https://schema.org/WriteAction',
          userInteractionCount: member.reviewCount,
        },
      },
    },
  };
}

const notFound = (name: string): Page => ({
  head: { name, description: 'This page isn’t on Cinema Gate.', path: null, index: false, type: 'website' },
  status: 404,
  seconds: 300,
});

export function registerPages(app: express.Express, options: PageOptions, lookups: PageLookups): void {
  const siteUrlFor = (req: express.Request) => options.siteUrl
    ?? `${(req.get('x-forwarded-proto') ?? req.protocol).split(',')[0].trim()}://${req.get('host')}`;

  async function catalogue(query: CatalogueQuery): Promise<Page> {
    const name = catalogueName(query);
    // Search results are for the person searching. Made-up genres shouldn't become pages either.
    if (query.q) {
      return {
        head: { name, description: `Films matching “${clip(query.q, 80)}” on Cinema Gate.`, path: null, index: false, type: 'website' },
        status: 200,
        seconds: 3600,
      };
    }
    let known = true;
    if (query.genre !== 'All') {
      const genres = await withTimeout(lookups.genres(), LOOKUP_TIMEOUT_MS).catch(() => null);
      if (!genres) return { head: { ...HOME_HEAD, name, path: cataloguePath(query), index: false, data: null }, status: 200, seconds: 30 };
      known = genres.includes(query.genre);
    }
    const description = query.genre !== 'All'
      ? `${query.genre} films on Cinema Gate. See how members rated them and read their reviews.`
      : query.sort === 'rating'
        ? 'The top rated films on Cinema Gate. See how members rated them and read their reviews.'
        : 'Browse popular films on Cinema Gate, read member reviews, and add your own ratings.';
    return {
      head: { name, description: clip(description, 160), path: cataloguePath(query), index: known, type: 'website' },
      status: 200,
      seconds: 3600,
    };
  }

  async function describe(req: express.Request, res: express.Response): Promise<Page> {
    const route = parseRoute(req.path);
    if ((route.view === 'film' || route.view === 'member') && res.locals.overLimit) throw new Error('Too many page lookups.');
    switch (route.view) {
      case 'home':
        return { head: HOME_HEAD, status: 200, seconds: 3600 };
      case 'catalogue': {
        const at = req.originalUrl.indexOf('?');
        return catalogue(parseCatalogueQuery(at >= 0 ? req.originalUrl.slice(at) : ''));
      }
      case 'privacy':
        return {
          head: {
            name: 'Privacy', path: '/privacy', index: true, type: 'website',
            description: 'What Cinema Gate keeps about you, who can see your ratings and reviews, and how to delete your account.',
          },
          status: 200,
          seconds: 3600,
        };
      case 'watchlist':
        return {
          head: { name: 'Your Watchlist', description: 'Films you saved to watch.', path: '/watchlist', index: false, type: 'website' },
          status: 200,
          seconds: 3600,
        };
      case 'moderation':
        return {
          head: { name: 'Reported Reviews', description: DEFAULT_DESCRIPTION, path: '/moderation', index: false, type: 'website' },
          status: 200,
          seconds: 3600,
        };
      case 'film': {
        const found = await withTimeout(lookups.film(route.slug), LOOKUP_TIMEOUT_MS);
        if (!found) return notFound('Film not found');
        // Without member ratings, keep the page briefly so the next visit can include them.
        return { head: filmHead(found.film, found.ratingsKnown), status: 200, seconds: found.ratingsKnown ? 300 : 30 };
      }
      case 'member': {
        const member = await withTimeout(lookups.member(route.id), LOOKUP_TIMEOUT_MS);
        return member ? { head: memberHead(member, req.path.replace(/\/+$/, '')), status: 200, seconds: 300 } : notFound('Member not found');
      }
      default:
        return notFound('Page not found');
    }
  }

  app.get('/robots.txt', (req, res) => {
    res.set('Cache-Control', shared(86_400)).type('text/plain').send(renderRobots(siteUrlFor(req), options.indexable !== false));
  });

  app.get('/sitemap.xml', async (req, res) => {
    try {
      const listed = await withTimeout(lookups.listed(), SITEMAP_TIMEOUT_MS);
      const pages = [...STATIC_PAGES.map((path) => ({ path })), ...listed];
      res.set('Cache-Control', shared(21_600)).type('application/xml').send(renderSitemap(siteUrlFor(req), pages));
    } catch (err) {
      console.error('Sitemap unavailable:', err);
      res.status(503).set({ 'Cache-Control': 'no-store', 'Retry-After': '600' }).type('text/plain').send('The sitemap is unavailable. Please try again later.');
    }
  });

  const markOverLimit = markPerMinute(options.lookupsPerMinute ?? 300);

  app.get(/^\/(?!api(?:\/|$)|@|__\/)/, markOverLimit, async (req, res, next) => {
    if (FILE.test(req.path)) {
      next();
      return;
    }
    // The server fetched its own index.html and the request came back here: answering with a page would loop.
    if (req.get(TEMPLATE_REQUEST_HEADER)) {
      res.status(404).set('Cache-Control', 'no-store').end();
      return;
    }
    let template: string;
    try {
      template = await options.template(req);
      withHead(template, ''); // throws if the markers are missing
    } catch (err) {
      console.error('Page template unavailable:', err);
      res.status(503).set({ 'Cache-Control': 'no-store', 'Retry-After': '10' }).type('text/plain')
        .send('Cinema Gate is starting up. Please refresh in a moment.');
      return;
    }
    let page: Page;
    try {
      page = await describe(req, res);
    } catch (err) {
      // TMDB or storage didn't answer in time. The page still works; it just goes out with the site's description.
      console.error('Page details unavailable:', err);
      const route = parseRoute(req.path);
      page = {
        head: { ...HOME_HEAD, path: route.view === 'film' ? filmPath(route.slug) : req.path, data: null },
        status: 200,
        seconds: 30,
      };
    }
    for (const { key, value } of options.headers ?? []) res.setHeader(key, value);
    res.status(page.status).set('Cache-Control', shared(page.seconds)).type('html')
      .send(withHead(template, renderHead(page.head, siteUrlFor(req))));
  });
}
