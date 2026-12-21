import assert from 'node:assert/strict';
import test from 'node:test';
import { cataloguePath, filmPath, memberPath, movedPath, parseCatalogueQuery, parseRoute } from '../src/lib/routes.ts';

test('addresses map to pages, and unknown or malformed ones are handled', () => {
  assert.deepEqual(parseRoute('/'), { view: 'home' });
  assert.deepEqual(parseRoute('/browse'), { view: 'catalogue' });
  assert.deepEqual(parseRoute('/watchlist/'), { view: 'watchlist' });
  assert.deepEqual(parseRoute('/privacy'), { view: 'privacy' });
  assert.deepEqual(parseRoute('/moderation'), { view: 'moderation' });
  assert.deepEqual(parseRoute('/films/550'), { view: 'film', slug: '550' });
  assert.deepEqual(parseRoute(filmPath('a b/c')), { view: 'film', slug: 'a b/c' });
  assert.deepEqual(parseRoute('/films/%E0%A4'), { view: 'film', slug: '%E0%A4' });
  assert.deepEqual(parseRoute(memberPath('ab12')), { view: 'member', id: 'ab12' });
  for (const path of ['/nope', '/members', '/members/a/b', '/members/%E0%A4', '/films', '/films/1/2', '/watchlist/x']) assert.equal(parseRoute(path).view, 'not-found');
});

test('catalogue filters survive a round trip through the address', () => {
  const query = { genre: 'Science Fiction', q: 'tom & jerry 50%', sort: 'rating', page: 3 } as const;
  const path = cataloguePath(query);
  assert.deepEqual(parseCatalogueQuery(path.slice(path.indexOf('?'))), query);
  assert.equal(cataloguePath(parseCatalogueQuery('')), '/browse');
  assert.deepEqual(parseCatalogueQuery('?sort=bogus&page=-2&genre=all&q=%20%20'),
    { genre: 'All', q: '', sort: 'popular', page: 1 });
  for (const page of ['0', '1.5', 'abc', '99999999']) assert.equal(parseCatalogueQuery(`?page=${page}`).page, 1);
});

test('old links to filtered lists lead to the browse page', () => {
  assert.equal(movedPath('/', '?sort=rating&page=2'), '/browse?sort=rating&page=2');
  for (const [path, search] of [['/', ''], ['/', '?utm_source=x'], ['/films/5', '?q=x'], ['/browse', '?q=x']]) {
    assert.equal(movedPath(path, search), null);
  }
});
