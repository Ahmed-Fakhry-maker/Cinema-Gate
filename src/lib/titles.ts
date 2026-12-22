// Page names, shared by the browser and the server so a page keeps one title from first load to fully drawn.
import type { CatalogueQuery } from './routes.ts';

export const SITE_NAME = 'Cinema Gate';
export const HOME_TITLE = 'Cinema Gate – Film Reviews and Ratings';

/** The browser tab title for a page; the home page has none of its own. */
export function pageTitle(name: string | null | undefined): string {
  return name ? `${name} – ${SITE_NAME}` : HOME_TITLE;
}

export function filmName(title: string, releaseYear: number): string {
  return releaseYear > 0 ? `${title} (${releaseYear})` : title;
}

export function memberName(name: string): string {
  return `${name}’s reviews`;
}

export function catalogueName({ q, genre, sort }: Pick<CatalogueQuery, 'q' | 'genre' | 'sort'>): string {
  if (q) return `“${q}”`;
  if (genre !== 'All') return `${genre} Movies`;
  return sort === 'rating' ? 'Top Rated Movies' : 'Browse Films';
}
