export type SortMode = 'popular' | 'rating' | 'year' | 'title';

export interface CatalogueQuery {
  genre: string;
  q: string;
  sort: SortMode;
  page: number;
}

export type Route =
  | { view: 'home' }
  | { view: 'catalogue' }
  | { view: 'watchlist' }
  | { view: 'privacy' }
  | { view: 'moderation' }
  | { view: 'film'; slug: string }
  | { view: 'member'; id: string }
  | { view: 'not-found' };

export function parseRoute(pathname: string): Route {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return { view: 'home' };
  if (path === '/browse') return { view: 'catalogue' };
  if (path === '/watchlist') return { view: 'watchlist' };
  if (path === '/privacy') return { view: 'privacy' };
  if (path === '/moderation') return { view: 'moderation' };
  const member = path.match(/^\/members\/([a-z0-9]{1,64})$/);
  if (member) return { view: 'member', id: member[1] };
  const film = path.match(/^\/films\/([^/]+)$/);
  if (!film) return { view: 'not-found' };
  try {
    return { view: 'film', slug: decodeURIComponent(film[1]) };
  } catch {
    // Malformed escape such as /films/%E0%A4: look it up as typed, which shows "Movie Unavailable".
    return { view: 'film', slug: film[1] };
  }
}

export function filmPath(slug: string): string {
  return `/films/${encodeURIComponent(slug)}`;
}

/** A member's public profile, by the id their reviews are shown with. */
export function memberPath(id: number | string): string {
  return `/members/${encodeURIComponent(id)}`;
}

/** Reads catalogue filters from a query string, ignoring anything invalid. */
export function parseCatalogueQuery(search: string): CatalogueQuery {
  const params = new URLSearchParams(search);
  const sort = params.get('sort');
  const page = params.get('page') ?? '';
  const genre = params.get('genre')?.trim() ?? '';
  return {
    genre: !genre || genre.toLowerCase() === 'all' ? 'All' : genre,
    q: params.get('q')?.trim() ?? '',
    sort: sort === 'rating' || sort === 'year' || sort === 'title' ? sort : 'popular',
    page: /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1,
  };
}

/** The list of films used to be the home page. Returns the new address for an old link with filters, or null. */
export function movedPath(pathname: string, search: string): string | null {
  const params = new URLSearchParams(search);
  return pathname === '/' && ['q', 'genre', 'sort', 'page'].some((name) => params.has(name)) ? `/browse${search}` : null;
}

/** The address for a set of filters. Defaults are left out, so the plain catalogue stays "/browse". */
export function cataloguePath({ genre, q, sort, page }: CatalogueQuery): string {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (genre !== 'All') params.set('genre', genre);
  if (sort !== 'popular') params.set('sort', sort);
  if (page > 1) params.set('page', String(page));
  const search = params.toString();
  return search ? `/browse?${search}` : '/browse';
}
