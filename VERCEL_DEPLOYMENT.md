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

### Enable reviews, watchlists, and For You

1. Enable the default Firestore database in the Firebase project configured by
   `FIREBASE_PROJECT_ID`. Keep direct client access denied using
   `firestore.rules`. The API uses Firebase Admin and checks Firebase ID tokens.
2. Use a dedicated service account in that project with the Cloud Datastore User
   role (`roles/datastore.user`). Add its JSON key to the Vercel **Production**
   environment as a sensitive variable named `FIREBASE_SERVICE_ACCOUNT_JSON`.
   Enter the JSON directly in Vercel. Keep it out of Git and the frontend bundle.
3. Redeploy. Sign in, save a film, rate a second film, and reload. Confirm that the
   watchlist and review persist and that the catalogue shows For You when TMDB
   has related films. Remove both items and confirm the suggestions update.

Firestore keeps these records between function instances. Review edits update
the public review, film totals, and personal rating in one transaction. Existing
Firestore watchlists in the same project are picked up automatically. SQLite
data from a local or Render deployment is separate and requires an explicit
migration. Until Firestore is configured, Vercel continues to serve movie pages
and rejects writes with `503 PERSISTENT_STORAGE_REQUIRED`.

To exercise the storage integration locally, start the Firestore emulator and
run the test suite with `FIRESTORE_EMULATOR_HOST` set to its local host and port.
Leave that variable unset on Vercel.
