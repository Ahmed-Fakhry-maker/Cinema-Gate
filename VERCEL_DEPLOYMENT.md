# Vercel deployment

The Vite frontend is built to `dist`. `vercel.json` routes `/api/*` to the
Express function in `api/index.ts`, before the frontend fallback.

Use Node.js 24 and set `TMDB_API_KEY` for the Production and Preview environments
in Vercel, then redeploy. Never prefix the server-side key with `VITE_`.
For sign-in, set `FIREBASE_PROJECT_ID=cinema-gate-a0d5f` and authorize the
deployment hostname in Firebase Authentication.

Verify `/api/health` returns 200 and `/api/films?sort=popular` returns film JSON.
A missing TMDB key produces JSON 503 with `TMDB_KEY_MISSING`.

The `jwks-rsa` dependency overrides `jose` to the compatible 5.x release line.
Firebase Admin imports this CommonJS dependency on startup; jose 6 is ESM-only
and otherwise fails with `ERR_REQUIRE_ESM` on Vercel. The regression test checks
Firebase Admin startup with `--no-experimental-require-module`.

Vercel instances have no persistent shared local disk. This function uses
in-memory SQLite only for disposable movie and identity caching. Review and
watchlist writes return `503 PERSISTENT_STORAGE_REQUIRED`, so saves are never
acknowledged and then silently lost. Durable reviews, watchlists, and personal
data require a persistent backend or hosted database; local SQLite files must
not be used as persistent storage on Vercel.
