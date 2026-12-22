import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { IdTokenVerifier } from '../src/server/auth.ts';
import { createDatabase } from '../src/server/db.ts';
import type { ReviewStore } from '../src/server/reviews.ts';
import { clip } from '../src/server/page-head.ts';
import { TEMPLATE_REQUEST_HEADER, type PageOptions } from '../src/server/pages.ts';
import { TmdbApiError, type TmdbClient, type TmdbMovieRecord } from '../src/server/tmdb.ts';
import { HOME_TITLE } from '../src/lib/titles.ts';

const TEMPLATE = `<!doctype html>
<html lang="en">
  <head>
    <!-- page-head -->
    <title>Cinema Gate</title>
    <!-- /page-head -->
    <script type="module" src="/assets/index.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>`;

const film = (tmdbId: number, title: string, extra: Partial<TmdbMovieRecord> = {}): TmdbMovieRecord => ({
  tmdbId, slug: String(tmdbId), title, releaseYear: 1999, genre: 'Drama', genres: ['Drama'], director: 'David Fincher',
  runtimeMinutes: 139, country: 'US', plotBrief: 'An office worker starts an underground club.',
  posterUrl: `https://image.tmdb.org/t/p/w500/${tmdbId}.jpg`, backdropUrl: `https://image.tmdb.org/t/p/w1280/${tmdbId}.jpg`,
  tagline: null, tmdbRating: 8.4, tmdbVoteCount: 1000, cast: [], trailerKey: null, ...extra,
});
const FILMS = [
  film(550, 'Fight Club'),
  film(27205, 'Inception', { releaseYear: 2010, director: 'Unknown', plotBrief: '', backdropUrl: null }),
  film(666, 'Bad "Title" </script><script>alert(1)</script>'),
];

const tmdbClient: TmdbClient = {
  getGenres: async () => [{ id: 18, name: 'Drama' }, { id: 35, name: 'Comedy' }],
  browseMovies: async () => ({ movies: FILMS, genres: [], page: 1, totalPages: 1 }),
  getMovieDetail: async (id) => {
    const found = FILMS.find((item) => item.tmdbId === id);
    if (!found) throw new TmdbApiError('TMDB_NOT_FOUND', 404, 'Movie not found on TMDB.');
    return found;
  },
  getMovieRecommendations: async () => [],
};

// A token is "uid|email|name".
const verifyIdToken: IdTokenVerifier = async (token) => {
  const [uid, email, name] = token.split('|');
  return { uid, email, name, authTime: Math.floor(Date.now() / 1000), emailVerified: true };
};
const ANA = 'uid-ana|ana@cinemagate.example|Ana';
const BEN = 'uid-ben|ben@cinemagate.example|Ben';

async function withSite(
  pages: Partial<PageOptions>,
  run: (get: (path: string, init?: RequestInit & { token?: string }) => Promise<{ status: number; text: string; headers: Headers }>) => Promise<void>,
  extra: Parameters<typeof createApp>[1] = {},
) {
  const server = createApp(createDatabase(':memory:'), {
    tmdbClient,
    verifyIdToken,
    ...extra,
    pages: { template: async () => TEMPLATE, siteUrl: 'https://cinema.example', ...pages },
  }).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await run(async (path, init) => {
      const { token, ...rest } = init ?? {};
      const response = await fetch(base + path, {
        ...rest,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(rest.headers as Record<string, string> | undefined),
        },
      });
      return { status: response.status, text: await response.text(), headers: response.headers };
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const titleOf = (html: string) => html.match(/<title>(.*?)<\/title>/)?.[1];
const metaOf = (html: string, name: string) =>
  html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`))?.[1];
const canonicalOf = (html: string) => html.match(/<link rel="canonical" href="([^"]*)"/)?.[1];
const dataOf = (html: string) => {
  const json = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)?.[1];
  return json ? JSON.parse(json) as Record<string, any> : null;
};

test('a film page names the film, describes it, and gains its rating once members rate it', async () => {
  await withSite({}, async (get) => {
    let page = await get('/films/550');
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.match(page.headers.get('cache-control')!, /s-maxage=300/);
    assert.equal(titleOf(page.text), 'Fight Club (1999) – Cinema Gate');
    assert.equal(metaOf(page.text, 'description'), 'An office worker starts an underground club.');
    assert.equal(canonicalOf(page.text), 'https://cinema.example/films/550');
    assert.equal(metaOf(page.text, 'og:url'), 'https://cinema.example/films/550');
    assert.equal(metaOf(page.text, 'og:type'), 'video.movie');
    assert.equal(metaOf(page.text, 'og:image'), 'https://image.tmdb.org/t/p/w1280/550.jpg');
    assert.equal(metaOf(page.text, 'twitter:card'), 'summary_large_image');
    assert.equal(metaOf(page.text, 'robots'), undefined);
    assert.ok(page.text.includes('<script type="module" src="/assets/index.js"></script>'), 'the rest of the page is untouched');
    assert.equal(page.text.match(/<title>/g)?.length, 1);
    let data = dataOf(page.text)!;
    assert.deepEqual(
      [data['@type'], data.name, data.dateCreated, data.director, data.duration, data.url],
      ['Movie', 'Fight Club', '1999', [{ '@type': 'Person', name: 'David Fincher' }], 'PT2H19M', 'https://cinema.example/films/550'],
    );
    assert.equal(data.aggregateRating, undefined, 'no rating before members rate it');

    assert.equal((await get('/api/films/550/review', { token: ANA, method: 'PUT', body: JSON.stringify({ rating: 8, comment: 'Loud.' }) })).status, 200);
    assert.equal((await get('/api/films/550/review', { token: BEN, method: 'PUT', body: JSON.stringify({ rating: 7 }) })).status, 200);
    page = await get('/films/550');
    assert.equal(metaOf(page.text, 'description'), 'Rated 7.5/10 by 2 members on Cinema Gate. An office worker starts an underground club.');
    data = dataOf(page.text)!;
    assert.deepEqual(data.aggregateRating, { '@type': 'AggregateRating', ratingValue: 7.5, bestRating: 10, worstRating: 1, ratingCount: 2 });

    // No plot, no known director, no wide picture.
    page = await get('/films/27205/');
    assert.equal(metaOf(page.text, 'description'), 'Inception (2010).');
    assert.equal(metaOf(page.text, 'twitter:card'), 'summary');
    assert.equal(dataOf(page.text)!.director, undefined);
    assert.equal(canonicalOf(page.text), 'https://cinema.example/films/27205');
  });
});

test('text from films can’t break out of the page head', async () => {
  await withSite({}, async (get) => {
    const page = await get('/films/666');
    assert.equal(page.status, 200);
    assert.ok(!page.text.includes('<script>alert(1)'), 'no script from the title');
    assert.ok(titleOf(page.text)!.startsWith('Bad &quot;Title&quot; &lt;/script&gt;'));
    assert.ok(page.text.includes('\\u003c/script>\\u003cscript>alert(1)\\u003c/script>'), 'escaped inside the structured data');
    assert.equal(dataOf(page.text)!.name, 'Bad "Title" </script><script>alert(1)</script>');
  });
});

test('pages that shouldn’t be found say so, and missing pages answer 404', async () => {
  await withSite({}, async (get) => {
    for (const path of ['/films/999999', '/films/not-a-film', '/nope', '/members/abc', '/members/999']) {
      const page = await get(path);
      assert.equal(page.status, 404, path);
      assert.equal(metaOf(page.text, 'robots'), 'noindex', path);
      assert.equal(canonicalOf(page.text), undefined, path);
      assert.ok(page.text.includes('<div id="root"></div>'), 'the site still loads and shows its own message');
    }
    const checks: Array<[string, string, boolean, string | undefined]> = [
      ['/', HOME_TITLE, true, 'https://cinema.example/'],
      ['/browse', 'Browse Films – Cinema Gate', true, 'https://cinema.example/browse'],
      ['/browse?sort=rating&utm_source=x', 'Top Rated Movies – Cinema Gate', true, 'https://cinema.example/browse?sort=rating'],
      ['/browse?genre=Drama&page=2', 'Drama Movies – Cinema Gate', true, 'https://cinema.example/browse?genre=Drama&amp;page=2'], // & is written &amp; in HTML
      ['/browse?genre=Free%20Money', 'Free Money Movies – Cinema Gate', false, undefined],
      ['/browse?q=fight', '“fight” – Cinema Gate', false, undefined],
      ['/privacy', 'Privacy – Cinema Gate', true, 'https://cinema.example/privacy'],
      ['/watchlist', 'Your Watchlist – Cinema Gate', false, undefined],
      ['/moderation', 'Reported Reviews – Cinema Gate', false, undefined],
    ];
    for (const [path, title, index, canonical] of checks) {
      const page = await get(path);
      assert.equal(page.status, 200, path);
      assert.equal(titleOf(page.text), title, path);
      assert.equal(metaOf(page.text, 'robots'), index ? undefined : 'noindex', path);
      assert.equal(canonicalOf(page.text), canonical, path);
    }
    assert.equal(dataOf((await get('/')).text)!['@type'], 'WebSite');
  });
});

test('member pages show who wrote what; pages without written reviews stay out of search results', async () => {
  await withSite({}, async (get) => {
    await get('/api/films/550/review', { token: ANA, method: 'PUT', body: JSON.stringify({ rating: 8, comment: 'Loud.' }) });
    await get('/api/films/27205/review', { token: ANA, method: 'PUT', body: JSON.stringify({ rating: 6 }) });
    await get('/api/films/550/review', { token: BEN, method: 'PUT', body: JSON.stringify({ rating: 7 }) });
    const id = async (token: string) => (JSON.parse((await get('/api/auth/me', { token })).text) as { user: { memberId: number } }).user.memberId;
    const [ana, ben] = [await id(ANA), await id(BEN)];

    let page = await get(`/members/${ana}`);
    assert.equal(page.status, 200);
    assert.equal(titleOf(page.text), 'Ana’s reviews – Cinema Gate');
    assert.match(metaOf(page.text, 'description')!, /^Read Ana’s film reviews on Cinema Gate: 1 review and 2 ratings since [A-Z][a-z]+ \d{4}\.$/);
    assert.equal(canonicalOf(page.text), `https://cinema.example/members/${ana}`);
    assert.equal(metaOf(page.text, 'og:type'), 'profile');
    const data = dataOf(page.text)!;
    assert.deepEqual([data['@type'], data.mainEntity.name, data.mainEntity.interactionStatistic.userInteractionCount], ['ProfilePage', 'Ana', 1]);
    assert.ok(!/uid-|@cinemagate/.test(page.text), 'no account id or email');

    page = await get(`/members/${ben}`);
    assert.equal(page.status, 200);
    assert.equal(metaOf(page.text, 'robots'), 'noindex');
    assert.match(metaOf(page.text, 'description')!, /^Ben on Cinema Gate: 1 rating since /);
  });
});

test('the sitemap lists rated films and members who wrote reviews; robots.txt points to it', async () => {
  await withSite({}, async (get) => {
    await get('/api/films/550/review', { token: ANA, method: 'PUT', body: JSON.stringify({ rating: 8, comment: 'Loud.' }) });
    await get('/api/films/27205/review', { token: BEN, method: 'PUT', body: JSON.stringify({ rating: 6 }) });
    const ana = (JSON.parse((await get('/api/auth/me', { token: ANA })).text) as { user: { memberId: number } }).user.memberId;

    const sitemap = await get('/sitemap.xml');
    assert.equal(sitemap.status, 200);
    assert.match(sitemap.headers.get('content-type')!, /^application\/xml/);
    assert.match(sitemap.headers.get('cache-control')!, /s-maxage=21600/);
    const locations = [...sitemap.text.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
    assert.deepEqual(locations, [
      'https://cinema.example/', 'https://cinema.example/browse', 'https://cinema.example/browse?sort=rating',
      'https://cinema.example/privacy', 'https://cinema.example/films/550', 'https://cinema.example/films/27205',
      `https://cinema.example/members/${ana}`,
    ]);
    assert.match(sitemap.text, /<loc>https:\/\/cinema\.example\/films\/550<\/loc><lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
    assert.match(sitemap.text, /<loc>https:\/\/cinema\.example\/films\/27205<\/loc><\/url>/, 'no date without written reviews');

    const robots = await get('/robots.txt');
    assert.equal(robots.text, 'User-agent: *\nAllow: /\n\nSitemap: https://cinema.example/sitemap.xml\n');
  });
  await withSite({ indexable: false, siteUrl: null }, async (get) => {
    assert.equal((await get('/robots.txt')).text, 'User-agent: *\nDisallow: /\n', 'test copies stay out');
    const page = await get('/films/550', { headers: { 'X-Forwarded-Proto': 'https' } });
    assert.match(canonicalOf(page.text)!, /^https:\/\/127\.0\.0\.1:\d+\/films\/550$/, 'the address asked for, without SITE_URL');
  });
});

test('pages get the site’s own headers; the API, files and loops are left alone', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const csp = "default-src 'self'";
  await withSite({ headers: [{ key: 'Content-Security-Policy', value: csp }] }, async (get) => {
    assert.equal((await get('/films/550')).headers.get('content-security-policy'), csp);
    assert.equal((await get('/nope')).headers.get('content-security-policy'), csp);
    const api = await get('/api/films/550');
    assert.equal(api.status, 200);
    assert.notEqual(api.headers.get('content-security-policy'), csp);
    assert.equal(JSON.parse(api.text).film.title, 'Fight Club');
    assert.equal((await get('/api/nope')).status, 404);
    for (const path of ['/assets/index-old.js', '/favicon.png', '/films/550.json']) {
      const file = await get(path);
      assert.equal(file.status, 404, path);
      assert.ok(!file.text.includes('<!-- page-head -->'), `${path} is not a page`);
    }
    const loop = await get('/films/550', { headers: { [TEMPLATE_REQUEST_HEADER]: '1' } });
    assert.equal(loop.status, 404);
    assert.equal(loop.text, '');
  });
  await withSite({ template: async () => { throw new Error('no build'); } }, async (get) => {
    const page = await get('/films/550');
    assert.equal(page.status, 503);
    assert.equal(page.headers.get('cache-control'), 'no-store');
  });
  await withSite({ template: async () => '<html><head></head></html>' }, async (get) => {
    assert.equal((await get('/')).status, 503, 'a page without markers is not sent half-made');
  });
});

test('a film page still goes out when TMDB is down, with the site’s own description', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  const down = async () => { throw new TmdbApiError('TMDB_REQUEST_FAILED', 502, 'Down.'); };
  await withSite({}, async (get) => {
    const page = await get('/films/550');
    assert.equal(page.status, 200);
    assert.equal(titleOf(page.text), HOME_TITLE);
    assert.equal(canonicalOf(page.text), 'https://cinema.example/films/550');
    assert.match(page.headers.get('cache-control')!, /s-maxage=30\b/, 'kept only briefly');
  }, { tmdbClient: { ...tmdbClient, getMovieDetail: down, getGenres: down } });
});

test('pages wait only briefly for storage, and never guess a film’s rating', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  // Every storage call hangs, as Firestore can during an outage.
  const hangs = new Proxy({}, { get: () => () => new Promise(() => undefined) }) as ReviewStore;
  await withSite({}, async (get) => {
    let started = Date.now();
    let page = await get('/films/550');
    assert.ok(Date.now() - started < 2000, 'member ratings are optional');
    assert.equal(page.status, 200);
    assert.equal(titleOf(page.text), 'Fight Club (1999) – Cinema Gate');
    assert.equal(metaOf(page.text, 'description'), 'An office worker starts an underground club.');
    assert.equal(dataOf(page.text)!.aggregateRating, undefined);
    assert.match(page.headers.get('cache-control')!, /s-maxage=30\b/);

    started = Date.now();
    page = await get(`/members/${'a'.repeat(64)}`);
    assert.ok(Date.now() - started < 4000, 'gives up on a member after a few seconds');
    assert.equal(page.status, 200);
    assert.equal(titleOf(page.text), HOME_TITLE);
    assert.match(page.headers.get('cache-control')!, /s-maxage=30\b/);
  }, { reviewStore: hangs, optionalReads: { timeoutMs: 100, pauseMs: 60_000 } });
});

test('one visitor asking for many pages gets them without film details past the limit', async (t) => {
  t.mock.method(console, 'error', () => undefined);
  await withSite({ lookupsPerMinute: 2 }, async (get) => {
    assert.equal(titleOf((await get('/films/550')).text), 'Fight Club (1999) – Cinema Gate');
    assert.equal(titleOf((await get('/films/27205')).text), 'Inception (2010) – Cinema Gate');
    const third = await get('/films/550');
    assert.equal(third.status, 200, 'never refused');
    assert.equal(titleOf(third.text), HOME_TITLE);
    assert.equal(titleOf((await get('/privacy')).text), 'Privacy – Cinema Gate', 'pages without lookups are unaffected');
  });
});

test('descriptions are cut at a word break', () => {
  assert.equal(clip('short', 10), 'short');
  assert.equal(clip('one two three four', 12), 'one two…');
  assert.equal(clip('  spaced\n\nout  ', 20), 'spaced out');
  assert.equal(clip('abcdefghijklmnop', 8), 'abcdefg…');
});
