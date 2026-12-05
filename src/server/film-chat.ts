import type { ChatFilm, FilmChatResponse } from '../types/cinema.ts';
import type { TmdbClient } from './tmdb.ts';
import { CATALOGUE_MIN_VOTES } from '../lib/catalogue.ts';

const CACHE_TTL_MS = 5 * 60 * 1000;
const ALIASES: Record<string, string[]> = {
  'Science Fiction': ['sci fi', 'scifi', 'sci-fi', 'science fiction'],
  'Sci-Fi': ['sci fi', 'scifi', 'science fiction'],
  Comedy: ['comedies', 'funny', 'laugh'],
  Horror: ['scary', 'scare'],
  Romance: ['romantic', 'love story', 'love stories'],
  Animation: ['animated', 'anime', 'cartoons'],
  Documentary: ['documentaries'],
  Family: ['kids', 'children'],
  Thriller: ['thrillers', 'suspense'],
};

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function containsPhrase(text: string, phrase: string): boolean {
  return ` ${text} `.includes(` ${normalize(phrase)} `);
}

/** Ground every answer in the same top-rated catalog queries used by the site. */
export function createFilmChat(tmdb: TmdbClient) {
  const cache = new Map<string, { expiresAt: number; films: Promise<ChatFilm[]> }>();

  function topFilms(category: string): Promise<ChatFilm[]> {
    const cached = cache.get(category);
    if (cached && cached.expiresAt > Date.now()) return cached.films;

    const films = tmdb.browseMovies({ genre: category, sort: 'rating', page: 1 })
      .then(({ movies }) => {
        const seen = new Set<number>();
        return movies
          .filter((film) => {
            if (seen.has(film.tmdbId) || film.tmdbRating === null ||
              (category !== 'All' && !film.genres.includes(category))) return false;
            seen.add(film.tmdbId);
            return true;
          })
          .sort((a, b) => b.tmdbRating! - a.tmdbRating! || b.tmdbVoteCount - a.tmdbVoteCount)
          .slice(0, 5)
          .map(({ tmdbId, slug, title, releaseYear, posterUrl, plotBrief, tmdbRating, tmdbVoteCount }) =>
            ({ tmdbId, slug, title, releaseYear, posterUrl, plotBrief, tmdbRating, tmdbVoteCount }));
      }).catch((err) => {
        if (cache.get(category)?.films === films) cache.delete(category);
        throw err;
      });
    // There are only as many entries as catalog genres, plus the overall top five.
    cache.set(category, { expiresAt: Date.now() + CACHE_TTL_MS, films });
    return films;
  }

  return async function answer(message: string): Promise<FilmChatResponse> {
    const genres = (await tmdb.getGenres()).map((genre) => genre.name);
    const text = normalize(message);
    const everyCategory = /\b(each|every|all)\s+(?:of\s+(?:the\s+)?)?(?:(?:film|movie)\s+)?(categor(?:y|ies)|genres?)\b/.test(text);
    const matched = genres.filter((genre) =>
      [genre, `${genre}s`, ...(ALIASES[genre] ?? [])].some((alias) => containsPhrase(text, alias)));

    let categories = everyCategory ? genres : matched;
    if (!categories.length && /\b(overall|anything|any|recommend|suggest|best|top|popular)\b/.test(text) &&
      !/\b(categories|genres)\b/.test(text)) {
      // A request naming an unknown category should get help rather than unrelated picks.
      if (/^(?:(?:please|can you|show me|give me|suggest|recommend|the|what are|your)\s+)*(?:(?:top|best)\s+)?(?:5|five)?\s*(?:films?|movies?|picks?|anything|overall|to watch|for me|some|any|popular|highest rated|\s)*$/.test(text)) {
        categories = ['All'];
      }
    }

    if (!categories.length) {
      return {
        reply: 'I can suggest the top five films in any Cinema Gate category. Choose a category below, ask “top 5 sci-fi films”, or try “top 5 in every category”. Picks use the same TMDB catalog as this website, ranked by TMDB rating.',
        genres,
        groups: [],
      };
    }

    // Limit fan-out for requests covering the entire catalog; shared promises coalesce repeats.
    const groups: FilmChatResponse['groups'] = [];
    for (let offset = 0; offset < categories.length; offset += 4) {
      groups.push(...await Promise.all(categories.slice(offset, offset + 4).map(async (category) => ({
        category: category === 'All' ? 'All films' : category,
        films: await topFilms(category),
      }))));
    }
    return {
      reply: `Top picks from Cinema Gate’s catalog, ranked by TMDB rating. Films have at least ${CATALOGUE_MIN_VOTES} votes.`,
      genres,
      groups,
    };
  };
}
