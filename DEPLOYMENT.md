# Cinema Gate deployment

## Vercel movie browsing

`vercel.json` builds the Vite frontend and routes `/api/*`, and every other
address without a file, to the Express function exported by `api/index.ts`. The
function sends each page with its own title and description, plus `robots.txt`
and `sitemap.xml` (see "Search engines and link previews" in the README). After a
release, check that a film page's source shows its title and that
`/sitemap.xml` loads. Use Node.js 24 (as required by
`package.json`) and set `TMDB_API_KEY` in Vercel's Production and Preview
environment variables, then redeploy. Do not expose this key with a `VITE_` prefix.
Set `FIREBASE_PROJECT_ID` to `cinema-gate-a0d5f` and authorize the deployed
hostname in Firebase Authentication if using sign-in.

Verify `/api/health` returns 200, `/api/films?sort=popular` returns film JSON,
and a movie detail URL loads after a refresh. A missing TMDB key returns a
JSON 503 with `TMDB_KEY_MISSING`, rather than Vercel's plain-text 404.

This function uses in-memory SQLite only as a disposable cache. It rejects
review and watchlist writes with `503 PERSISTENT_STORAGE_REQUIRED` rather than
acknowledging saves that would be lost when instances restart. Existing SQLite
data is not uploaded. For durable reviews, watchlists, and personalized
recommendations, use the full Render deployment below. Do not configure a local
SQLite path on Vercel as durable storage.

## Architecture

Deploy the React build and Express API together on Render using `render.yaml`.
Use Node.js 24 LTS, the Starter web service, Frankfurt region, and one 1 GB
persistent disk mounted at `/var/data`. SQLite is stored at `/var/data/cinema.db`.
Firebase handles sign-in; the server verifies Firebase ID tokens. Reviews and local
account records remain in SQLite. Watchlists use SQLite unless Google credentials
are explicitly configured. The frontend Firebase project is currently fixed in
`src/lib/firebase.ts`; keep the server project ID consistent with it.

The service and persistent disk are paid resources. Review the current Render
price in the provisioning screen. Do not scale this service to multiple instances
or deploy SQLite on ephemeral serverless storage. Disk-backed redeployments can
cause brief downtime. This repository does not currently configure an offsite
backup destination or a custom domain.

## First deployment

1. Push this repository, including `render.yaml`, to GitHub.
2. In Render, create a Blueprint from the repository and the intended branch.
3. Enter the existing `TMDB_API_KEY` as the prompted secret. Never commit `.env`.
4. Provision the service and disk. The build installs locked dependencies, checks
   types, runs tests, and builds the frontend. Startup refuses a missing frontend
   build or placeholder TMDB key.
5. In Firebase Console for `cinema-gate-a0d5f`, confirm Email/Password and Google
   sign-in are enabled. Add the resulting Render hostname under Authentication > Settings >
   Authorized domains. Add a custom hostname there too if one is configured later.
6. Verify the checks below before sharing the public URL.

A new disk starts with a new database. Existing local data is never uploaded
implicitly. If it must be retained, stop writes to the source, run `npm run backup`,
transfer the consistent backup securely, and restore it on the mounted production
volume before allowing production writes. Local passwords cannot be migrated to
Firebase by copying SQLite; legacy email conflicts require a separate account
migration decision.

## Release checks

- GitHub CI must pass. Render waits for commit checks before automatic deployment.
- `GET /api/health` must return HTTP 200 and `{ "status": "ok" }`.
- Confirm the homepage and direct frontend URLs load over HTTPS.
- Browse a TMDB movie and verify posters and details load.
- Sign up/sign in, add a review, save a watchlist film, then sign out and back in.
- Confirm another account cannot modify the first account's review/watchlist.
- Restart the service and confirm the saved review/watchlist remain.

The health endpoint checks SQLite access. It deliberately does not call Firebase
or TMDB; the interactive checks verify those integrations separately.

## Backups and recovery

Run `npm run backup` in the Render service shell before database-affecting
releases and at least daily. This uses SQLite's online backup API, so WAL data is
included consistently. The default output is `/var/data/backups` when production
`DB_PATH` is set. Copy backups to independent secure storage and prune old copies;
backups on the same disk do not protect against disk/account loss. No daily
backup scheduler or offsite retention is provisioned by this repository.

To restore, first stop the application and all database writers. Preserve the
current database and its `-wal`/`-shm` files together for investigation, then install
a verified backup as `/var/data/cinema.db` with no stale WAL/SHM files alongside it.
Restart and repeat the release checks. Recovery loses writes made after the backup.

## Rollback

Use Render's previous successful deployment for code rollback. The attached disk
is preserved; reverting code does not revert data or schema. The existing startup
migrations add schema fields, so verify an older release against a backup before
rolling back across a schema change. Restore the database separately only when
necessary, with the service stopped.

Ratings moved from 1–5 to 1–10 in December 2026. A release from before that cannot
read the new table: restore `reviews` from `reviews_five_scale_backup` (see the
README's "The move from 5 stars to 10") before rolling back past it.

## Local production check

With `.env` configured and Node.js 24 installed:

```sh
npm ci
npm run lint
npm test
npm run build
npm start
```

Production starts cross-platform and respects `PORT` (default `3000`).
`SIGTERM`/`SIGINT` stop accepting requests, drain active requests, and close SQLite.
