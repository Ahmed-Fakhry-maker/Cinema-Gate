# Cinema Gate

A film review website. Members rate and review films, and everyone can read what they wrote. Film details come from The Movie Database (TMDB) API.

## Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4
- **Backend:** Node.js + Express (`server.ts`, `src/server/*`)
- **External Movie Data:** TMDB API v3 (`https://api.themoviedb.org/3`) via server-side proxy routes (`src/server/tmdb.ts`)
- **Database:** SQLite (`node:sqlite` `DatabaseSync`) stored in `data/cinema.db` for local account records, member reviews, and watchlists (optional Firestore watchlist storage)
- **Authentication:** Firebase Authentication with server-verified ID tokens
- **Testing:** Node.js native test runner (`tsx --test`) and Playwright browser tests

## Configuring Your TMDB API Key

The TMDB API key placeholder is stored in `.env.example` (and referenced via `TMDB_API_KEY` in `src/server/tmdb.ts`, with placeholder constant `TMDB_API_KEY_PLACEHOLDER = 'YOUR_TMDB_API_KEY'`):

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Replace `YOUR_TMDB_API_KEY` in `.env` with your real TMDB v3 API Key or v4 Read Access Token:
   ```env
   TMDB_API_KEY="YOUR_TMDB_API_KEY"
   ```

Both TMDB authentication formats documented in the TMDB Getting Started guide are supported automatically:
- **v4 Read Access Token (JWT):** sent via `Authorization: Bearer <token>`
- **v3 API Key:** sent via `?api_key=<key>`

## Running Locally

Requires Node.js 24 LTS.

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Start the development server (API + Vite frontend on port 3000):**
   ```bash
   npm run dev
   ```

3. **Run the automated tests:**
   ```bash
   npm test
   ```

   Browser tests run the built site with made-up films and accounts. Download their browser once with
   `npx playwright install chromium`, or set `BROWSER_CHANNEL=msedge` (or `chrome`) to use an installed one:
   ```bash
   npm run test:browser
   ```

   To try signed-in features with throwaway accounts instead of the real Firebase project, start the
   Firebase Auth emulator (`firebase emulators:start --only auth --project cinema-gate-a0d5f`) and run the
   development server with `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099` and
   `VITE_AUTH_EMULATOR_URL=http://127.0.0.1:9099`. Never set `FIREBASE_AUTH_EMULATOR_HOST` on a deployed
   server: it accepts unsigned sign-in tokens.

4. **Build and run in production:**
   ```bash
   npm run build
   npm start
   ```

## Home page

`/` shows the top rated films on TMDB. Members' ratings and reviews are on each film's own page, not on the home page, so `GET /api/home` reads only TMDB, never review storage. It is the same for everyone and cached for ten minutes per server instance; a failed answer is not kept. If TMDB is unavailable, the page says so and offers to try again.

The ten films are "gates" (`src/components/FilmGates.tsx`): one is always open on its still, which also lights the page. From 1024 px wide they stand side by side and open on hover, click or Enter; below that they are stacked and open on tap. A film with no still shows its poster, and with no poster a plain gate.

## Catalogue

The list of films is at `/browse`. Old addresses such as `/?genre=Drama` lead there.

Browse films with at least **500 TMDB votes**. Every genre and sort option uses this same catalogue, keeping all matching pages accessible and page counts specific to the selected genre. Pages contain up to 60 films. Search uses TMDB's title search, so accents, hyphens, alternative titles, and a trailing year (“godfather 1972”) all work. Results are limited to the same 500-vote catalogue and come from TMDB's first 200 matches, best match first, so very common words do not list every film containing them. The selected genre is applied before pagination, and results are cached for five minutes.

## Ratings and reviews

Members rate films from 1 to 10 stars. A rating can stand on its own, or come with a review: an optional headline (up to 100 characters) and 3 to 2,000 characters of text. A headline needs text to go with it. A review can be marked as a spoiler, which hides its text behind **Show spoiler** for everyone but its author.

A film's average and its 1–10 breakdown count every rating; the list of member reviews shows only ratings with text. Members can mark other people's reviews **Helpful** once each (not their own); removing a review's text removes its votes and reports.

Film pages include the newest 20 reviews. `GET /api/films/:id/reviews?sort=newest|helpful|highest|lowest&cursor=...` returns a page in any of those orders (no cursor for the first page; `400 INVALID_CURSOR` for an unknown order or a cursor from another order). `POST` and `DELETE /api/reviews/:id/helpful` add and take back a vote.

### Members and blocking

Every name leads to that member's public page at `/members/:id`: their name, how many films they've rated and since when, and their reviews with text, 20 at a time (`GET /api/members/:id?cursor=...`). In Firestore the id is a hash of the account id, so the address reveals neither the account nor its email. Spoilers start hidden there too.

Moderators (see `MODERATOR_EMAILS`) can block a member from a reported review, and unblock them on the same page. A blocked member gets `403 ACCOUNT_BLOCKED` when rating, reviewing, voting or reporting, but can still read, keep a watchlist, and delete what they wrote. The moderator chooses whether blocking also deletes their ratings, reviews and votes. Deleting the account does not lift a block: a marker without a name or email is kept.

- **Firestore:** `members/{hash}` holds the name, counts and any block; `members/{hash}/reviews/{tmdbId}` lists what they wrote about. Both change in the same transaction as each review. The first request after the release builds them from the stored ratings and then writes `meta/members`, so it never runs twice. Deleting `meta/members` rebuilds them on the next cold start.
- **SQLite:** profiles are read from `reviews`; blocks are in `blocked_users`.

New accounts need a password of at least 8 characters. The site checks this before creating the account; set the same minimum in Firebase Console (Authentication → Settings → Password policy) so Firebase enforces it as well.

### The move from 5 stars to 10

Ratings ran from 1 to 5 before December 2026. Each one was doubled once, so a 4 became an 8 and averages kept their place on the scale:

- **Firestore:** the first request after the release converts every film in one transaction each and then writes `meta/ratingScale` (`scale: 10`), so it never runs twice. The old totals and each member's old rating are kept in `ratingBackups/{tmdbId}`.
- **SQLite:** opening an older database copies `reviews` to `reviews_five_scale_backup`, then rebuilds the table with every rating doubled, in one transaction.

To undo it, halve the ratings (every rating is even until members rate again) or copy the old values back from those backups, and restore the previous release.

## When storage is unavailable

Films load without Firestore. Member ratings are cached for five minutes per server instance, so a new rating can take that long to reach the catalogue elsewhere. If Firestore fails or takes over four seconds, ratings show their last known value (or none), film pages say that reviews are temporarily unavailable, and the next attempt waits 15 seconds. Watchlists and saving need storage, so they return `503 STORAGE_UNAVAILABLE`. When Firestore credentials are configured, watchlists are never redirected to SQLite.

### Shared copies and personal data

Responses that are the same for everyone (`/api/home`, `/api/films`, `/api/films/:id`, its review pages, `/api/members/:id` and `/api/chat`) carry `Cache-Control: public, s-maxage=…`, so Vercel's network serves repeat visits without reaching the function, Firestore or TMDB: five minutes for the home page, film lists and chat, one minute for film pages, reviews and member pages. A film page missing its reviews is never kept. The browser sends these requests without the sign-in token, and they contain nothing about the visitor. A new review shows at once to the person who wrote it, and to others within a minute.

Everything personal is `private, no-store` and fetched separately: `GET /api/films/:id/mine` returns your own rating and the reviews you marked helpful, and `GET /api/watchlist/keys` returns the films you saved, read once per visit. A watchlist holds at most 500 films (`409 WATCHLIST_FULL`). When it loads, missing film details are fetched from TMDB ten at a time with one retry; a film that still fails is listed as "Film details unavailable" so it can be removed.

## Search engines and link previews

Every address without a file goes to the server (on Vercel, `vercel.json` rewrites it to the function). The server sends the built `index.html` with that page's own tags filled in between its `<!-- page-head -->` markers, so search engines and link previews (which don't run the site's JavaScript) see the right title, description, picture and address:

- **Film pages:** the title and year, the plot, the backdrop for previews, and structured data (schema.org `Movie`). Once members have rated the film, its description and structured data include their average out of 10. TMDB's rating is never presented as the members'.
- **Member pages:** the name and counts, as a schema.org `ProfilePage`. Pages without written reviews ask search engines not to list them.
- **Missing films, members and addresses** answer `404` with `noindex`, while the site still shows its own message. Search results, the watchlist, moderation and made-up genres are `noindex` as well.
- **`/sitemap.xml`** lists the main pages, every film members rated, and every member with written reviews (up to 20,000 of each). **`/robots.txt`** points to it; on preview deployments it asks search engines to stay away.

Pages are kept by Vercel's network for up to an hour, film and member pages for five minutes, and a new release replaces them all. A page waits at most 2.5 seconds for TMDB or Firestore, then goes out with the site's general description and is kept for 30 seconds. The home page is a plain file, so the build fills in its tags (`vite.config.ts`). The page's address for search engines comes from `SITE_URL` if set, else the production address Vercel provides.

On Vercel the function reads `dist/index.html`, which `includeFiles` bundles with it. If that file is missing, it fetches the same release's `/index.html` once instead. Locally, `npm run dev` fills in the tags too.

## Marquee chatbot

Use **Ask Marquee** on any page for the top five films in a category. Marquee’s capital **M** uses Cinema Gate’s logo gold (`#E5A00D`), with the remaining letters in white. Try “top 5 comedies”, “top 5 sci-fi films”, or “top 5 in every category”; the category menu uses the website’s live genres. Each result links to its Cinema Gate film page and includes its TMDB rating and catalog overview.

The public, read-only `GET /api/chat?message=...` endpoint uses the same TMDB client and Top Rated queries as the catalog (films require at least 500 votes). Results are cached for five minutes, with up to four concurrent category queries. It requires the existing `TMDB_API_KEY` and no separate AI key or sign-in. The guide handles category recommendations; other requests receive category help.

## Deployment

Production is configured for Render with one Node.js service and a persistent SQLite disk. See [DEPLOYMENT.md](DEPLOYMENT.md) for setup, verification, backups, and rollback.
