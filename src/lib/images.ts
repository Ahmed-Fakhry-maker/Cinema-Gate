/** The same TMDB image at another of its published widths, e.g. "w342". Other addresses are left alone. */
export function tmdbImage(url: string, size: string): string {
  return url.replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)[^/]+\//, `$1${size}/`);
}
