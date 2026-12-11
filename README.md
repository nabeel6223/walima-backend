# Walima backend

Standalone Node.js / Express API for guest forms in PostgreSQL and photo/video uploads to Google Cloud Storage. This is an independent Git repository, with its own package.json, lockfile, dependencies, tests, environment settings, and nodemon configuration. It does not serve or start the React frontend. Node.js 22.16+ is required.

All work is local only. No remote repository or hosting is configured. Stop any servers and watchers started for a task when finished.

## Run locally

```powershell
npm install
Copy-Item .env.example .env
npm run db:migrate
npm run dev
```

Before migration, set `DATABASE_URL` and your GCP values in `.env`; do not overwrite an existing `.env` when updating. The Express API listens on `http://127.0.0.1:9090`. `npm run dev` uses nodemon; `npm start` runs plain Node. Ctrl+C stops the process and closes the PostgreSQL pool. Forms require a configured, migrated database; uploads also require GCS. Start the frontend separately from the sibling `walima-site` repository with `npm run dev`.

## PostgreSQL setup

Create a PostgreSQL database named `walima` using your local PostgreSQL installation or pgAdmin. Set the backend environment variable:

```dotenv
DATABASE_URL=postgresql://postgres:your-password@127.0.0.1:5432/walima
```

Use your own PostgreSQL username/password and URL-encode special characters. This value stays on the server and must never be placed in the frontend. The application does not create the database itself. Run `npm run db:migrate` after configuration. Migrations run in a transaction on one connection, record applied files in `walima_schema_migrations`, and take an advisory lock to prevent concurrent migration runs. Running the command again safely skips applied files. The server does not silently migrate or change schema on startup. For managed PostgreSQL, use its recommended certificate-verified TLS connection settings.

The initial migration creates:

- `walima_guest_submissions`: UUID, required name, optional relation, upload-token hash, submission timestamp.
- `walima_media_uploads`: UUID, guest foreign key, GCS object path, original filename, MIME type, byte count, timestamps, and `uploading` / `uploaded` / `failed` / `cancelled` status.

Guest form records are saved when the guest presses Continue, even before they select media. A saved form receives a private random upload token. Only its SHA-256 hash is stored in PostgreSQL; the token stays in browser memory. Uploads must present both the guest UUID and token. Media metadata uses the saved guest details rather than trusting client-supplied names. Editing and resubmitting creates a new submission; already-uploaded files retain their original association. Database access uses parameterized queries and a bounded connection pool.

To review saved submissions locally in pgAdmin:

```sql
SELECT g.name, g.relation, g.created_at AS submitted_at,
       u.original_name, u.object_name, u.status, u.size_bytes
FROM walima_guest_submissions AS g
LEFT JOIN walima_media_uploads AS u ON u.guest_id = g.id
ORDER BY g.created_at DESC, u.created_at DESC;
```

The public leaderboard intentionally exposes uploader names and completed-upload counts only; relations, files, IDs, tokens, timestamps and storage paths remain private. Apply your own retention policy to these personal details. PostgreSQL and GCS cannot participate in one atomic transaction: an upload row is created before storage and marked uploaded afterward. If storage completes but final database confirmation fails, the API returns 503, keeps the file and pending row, and logs the upload UUID for reconciliation. Check that object's existence and byte count before changing the row manually. A process crash can likewise leave `uploading` rows; these should be reviewed rather than blindly retried. Form retries after a lost success response can create a duplicate submission.

## Vercel entry point

`src/app.js` default-exports the fully configured Express application for Vercel. It imports shared initialization from `src/runtime.js`, which creates the PostgreSQL pool and GCS client once without listening on a port. `src/create-app.js` contains the testable app factory. Local `npm start` and nodemon still use `src/index.js`, which starts the listener and closes connections on shutdown. Importing the Vercel entry does not start a local server or run migrations.

Use the backend repository as the Vercel project root with the Express framework preset. The entry is `src/app.js`; remove any custom setting that points to the old factory or a frontend directory. No frontend build or static output directory is required. Apply the changes by redeploying through your normal workflow; this task does not publish or change the deployed environment. Database, admin, GCP, and origin settings remain server-side environment variables.

Vercel's request-body limit still applies to the current server-mediated media upload endpoint; exporting the app fixes startup, not large-file hosting limits.

## Connect the frontend

For local development or one frontend ngrok tunnel, leave `VITE_API_BASE_URL=` empty in the frontend. Vite dev/preview proxies `/api` to this Express server on port 9090 by default, and the browser keeps the admin session on the frontend's origin. Set the frontend-only `API_PROXY_TARGET` to another local port or your deployed HTTPS API origin when needed. Keep the exact frontend origin in `APP_ORIGINS` on that backend; the proxy preserves the Origin header. For local frontend → deployed backend testing, include `http://localhost:5173` in the deployed backend environment and redeploy it, then restart Vite after changing the frontend environment.

For a directly connected, separately hosted frontend/API, set the frontend's public `VITE_API_BASE_URL` (for example, `https://api.your-domain.example`) before building the frontend. It must be the API origin, without `/api`. Add the exact frontend browser origin to this backend's comma-separated `APP_ORIGINS`. The API supports allowlisted CORS requests and OPTIONS preflight for file upload headers. Unknown origins are rejected; origin checking is not authentication. CORS headers also cover configuration, validation errors, and rate-limit responses. The API never contacts the frontend repository or reads its config.

## Google Cloud Storage

1. Choose a GCP project and bucket with uniform bucket-level access and public access prevention enforced. The API never grants public access or returns public download URLs.
2. Give the backend identity bucket-scoped **Storage Object User** (`roles/storage.objectUser`) access for creation and SDK integrity cleanup. Use a dedicated identity; guests do not need bucket access.
3. For local credentials use `gcloud auth application-default login`. Alternatively set `GOOGLE_APPLICATION_CREDENTIALS` to a service-account key **outside either repository**. On GCP, prefer an attached service account. See [Google's ADC setup](https://docs.cloud.google.com/docs/authentication/set-up-adc-local-dev-environment).

Service-account credentials are loaded into an explicit `JWT` auth client and passed to Storage via `authClient`, avoiding the deprecated `keyFilename`/`credentials` constructor options. Loading priority is: `GOOGLE_APPLICATION_CREDENTIALS_JSON` (full JSON contents), then `GOOGLE_APPLICATION_CREDENTIALS` (file path), then gitignored `wedding-gcp.json` in the backend repository root, then ADC. An invalid configured JSON value fails rather than silently falling back. Credentials must be a `service_account` object; other credential types should use the appropriate ADC setup. Key contents are never logged.

For Vercel, keep `wedding-gcp.json` gitignored. In the **backend** project's Settings → Environment Variables, create a **Secret** named `GOOGLE_APPLICATION_CREDENTIALS_JSON` and paste the complete JSON file contents, including the outer braces. Preserve the JSON `private_key` escapes exactly; do not add wrapping quotes or use a `VITE_` prefix. Set `GOOGLE_CLOUD_PROJECT` and `GCS_BUCKET` separately. Remove any Vercel `GOOGLE_APPLICATION_CREDENTIALS` value that points at a local computer path. Select Production (and Preview if needed), save, then redeploy the backend with this code change. No credential file needs to be committed, generated during build, or bundled with the function. The frontend receives no key material.
4. Set `GOOGLE_CLOUD_PROJECT`, `GCS_BUCKET`, and optionally `GCS_UPLOAD_PREFIX` in this repository's `.env`. Keep all GCP credentials and `UPLOAD_CODE` out of the React repository and all `VITE_` variables. `.env` and common credential filenames are gitignored.
5. Set optional `UPLOAD_CODE` if guests should enter a shared code. Blank permits anonymous uploads to anyone who can reach the API. Start both projects, upload a photo through the frontend, and confirm it appears in your bucket under `walima/YYYY-MM-DD/`. Real GCP verification requires your credentials; tests use fake storage.

Files stream browser → API → GCS without local files or full-file buffering. The SDK uses resumable uploads and CRC32C validation. Bucket CORS is unnecessary because only this backend contacts GCS. The browser restarts a file on retry; resume across page refresh is not implemented. See [Google's object upload guide](https://docs.cloud.google.com/storage/docs/uploading-objects).

## Configuration and API

- `PORT` / `HOST`: Express API listener (defaults to `9090` / `127.0.0.1`).
- `DATABASE_URL`: PostgreSQL connection string; required for saving forms and upload records.
- `GCS_UPLOAD_PREFIX`: object path prefix (default `walima`).
- `UPLOAD_MAX_FILE_MB`: per-file limit, 1–1024 MiB, default 250.
- `UPLOAD_CODE`: optional shared guest code.
- `APP_ORIGINS`: exact frontend origins allowed to access the API.
- `TRUST_PROXY_HOPS`: optional non-negative integer override for a known proxy topology. When unset, `VERCEL=1` defaults to one trusted forwarding hop; direct localhost defaults to false. This lets Express rate limiting use Vercel's forwarded client address instead of grouping requests by the proxy socket or reporting `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR`. Do not use `true` or arbitrary forwarded headers to enable blanket trust. Explicit `0` disables proxy trust, including on Vercel. Other proxies (including local tunnels) require a hop count matched to their topology. A separate upstream proxy can still cause clients to share the upstream address when Vercel overwrites the forwarded chain; adding more trusted hops does not recover a discarded address.

`GET /api/health` returns database readiness (503 if unavailable/unmigrated) and whether a bucket is configured; it does not validate GCS credentials. `GET /api/uploads/config` returns upload limits, `formAvailable`, and `available` (both PostgreSQL and bucket required). `POST /api/guests` accepts JSON `{ "name": "Guest Name", "relation": "Friend" }` and returns 201 with `id`, `name`, `relation`, and `uploadToken` only after PostgreSQL saves it. Name is required (max 100 characters); relation is optional (max 120). Both form submissions and uploads require `X-Upload-Code` if configured and have separate per-IP rate limits.

`POST /api/uploads` accepts the raw file body, a supported `Content-Type`, URI-encoded `X-File-Name`, `X-Guest-Id`, `X-Guest-Token`, and optional `X-Upload-Code`. It returns 201 with the GCS object ID, upload record UUID, and guest UUID only after storage and the database upload record are completed. Upload tokens are returned only to the submitting guest; database credentials and token hashes are never returned. The previous `X-Guest-Name` / `X-Guest-Relation` upload-header flow has been replaced by saved guest credentials.

Supported media: JPEG, PNG, WebP, GIF, HEIC/HEIF, MP4, MOV, WebM. File signatures must match the declared content type. Detection is best-effort, not malware scanning. Objects use random UUID filenames and create-only preconditions. Original names are stored as URI-encoded metadata. A retry after an ambiguous connection failure can create a duplicate.

Uploads are limited to 60 attempts per IP per 15 minutes. This single-process in-memory limit resets on restart and applies collectively to guests sharing an IP. If later hosted, use HTTPS and configure the proxy's body size and timeout for streaming uploads. Infrastructure is not provisioned automatically.

## Admin login and memory collection

1. Apply the new session-table migration with `npm run db:migrate` using your configured PostgreSQL database. Existing guest/media data is preserved.
2. Run `npm run admin:password` in an interactive terminal. Enter a password of 12–256 characters; input is hidden. Copy the generated `ADMIN_PASSWORD_HASH=...` line into this backend's `.env`, and set `ADMIN_USERNAME` (for example, `admin`). No default password is supplied, and admin login stays disabled until both settings are valid. Never place the password or hash in frontend config.
3. Start the backend on 9090 and frontend on 5173 separately. Open `http://127.0.0.1:5173/admin`, the frontend ngrok URL plus `/admin`, or the footer's **Admin login** link. Keep the frontend's `VITE_API_BASE_URL` empty to use its same-origin `/api` proxy. If choosing a direct API URL instead, the frontend/API must use compatible same-site cookie hosts; mixing localhost, 127.0.0.1, and unrelated tunnel sites can cause a successful password check followed by a rejected session.

Passwords are verified with salted scrypt. Sessions use opaque random tokens in HTTP-only, SameSite=Lax cookies, scoped to `/api/admin`, with an 8-hour lifetime. Only token hashes are stored in PostgreSQL. Log out invalidates the stored token; changing the username/password hash invalidates old sessions when the backend restarts. Login is limited to 10 attempts per IP per 15 minutes. `ADMIN_COOKIE_SECURE=true` enables HTTPS-only cookies; production mode always enables them. On HTTPS use the same site for frontend/API (a shared domain or a same-origin reverse proxy) because cross-site cookies may be blocked. CORS only permits configured origins and supports credentials. The frontend keeps passwords only for the login attempt and stores no admin tokens in localStorage.

The dashboard includes total files, photos, videos and uploaders, a paginated leaderboard, uploader/date filters, and a paginated media gallery. Counts include only `uploaded` records, not failures or pending transfers. Each saved guest introduction is a separate uploader; matching names are not automatically merged. All filters apply to totals, leaderboard and gallery. Calendar dates use IST (UTC+05:30), including the full selected end date. The uploader selector includes up to 1,000 uploaders; gallery and leaderboard are paginated.

Private media is streamed through authenticated API routes—no public bucket or signed URL is required. Each file has **Open original** and **Download** actions. Photos load lazily; previews use the original file, not generated thumbnails. HEIC/HEIF or unsupported browser formats can still be downloaded. Videos support byte-range requests for playback/seeking. Downloads stream without buffering entire videos in browser JavaScript. GCS credentials need object-read permission (already included in the documented Storage Object User role). Only records in PostgreSQL marked uploaded appear; older untracked bucket objects are not imported automatically.

Admin endpoints (all protected except login): `POST /api/admin/login`, `GET /api/admin/session`, `POST /api/admin/logout`, `GET /api/admin/summary`, `GET /api/admin/leaderboard`, `GET /api/admin/uploaders`, `GET /api/admin/media`, `GET /api/admin/media/:id/content`. Add `?download=1` to stream an attachment. Summary, leaderboard and media accept `uploader` (guest UUID), `from` / `to` (`YYYY-MM-DD`), and pagination uses `page` / `limit` (1–60). No guest/admin token hashes are returned in dashboard data.

## Public leaderboard and API safeguards

`GET /api/leaderboard?page=1&limit=10` requires no login. It returns `items` containing exactly `{ name, files }`, plus `total`, `page`, and `pageSize`. Counts include completed uploads only. Each saved guest introduction is counted separately; identical names are not merged. The SQL selects only public columns and uses parameterized pagination with deterministic ordering. The response applies an additional explicit projection so internal fields cannot accidentally escape through this route.

Only `page` (1–1000) and `limit` (1–50) are accepted; repeated/malformed parameters, extra fields and out-of-range values return 400. Requests are limited to 120 per IP per minute, with 429 and Retry-After on excess. This limit is per process, resets on restart, and is shared by users behind one public IP. Keep `TRUST_PROXY_HOPS` matched to your actual trusted proxy topology; do not trust arbitrary forwarded IP headers. SQL connection/statement timeouts and the bounded pool remain enabled.

The public route has no media links, relation lookup, upload mutation, or session cookie. Unknown browser origins remain blocked by the existing allowlist. Responses are JSON with no-store caching and no MIME sniffing. Helmet adds API security headers, restrictive API CSP/frame protection, and no-referrer policy. Production mode enables HSTS; local HTTP development does not. These are API response headers, not a replacement for security headers on the frontend hosting service. Internal storage errors are logged by code/name rather than serializing credential-bearing error objects. Existing admin authentication, HTTP-only sessions, upload validation and guest-token verification are retained. No bucket permissions are broadened.

Public names/counts are disclosed in the guest form and upload copy. Guest names are rendered as React text, not HTML. The frontend leaderboard is `/leaderboard`, linked before the upload form, and is paginated at 10 guests per page. The admin leaderboard and all media remain behind admin authorization.

Both repositories override nodemon's transitive minimatch dependency to the patched `^11.0.10` release line, resolving the advisories found during this review. Keep lockfiles committed and run `npm audit` periodically; an audit result is a check of known dependency advisories, not a penetration test or guarantee of application security. For multiple server instances, replace in-memory rate-limit counters with shared storage and apply request limiting at your hosting edge.

## Tests

Tests apply the SQL schema and execute the parameterized repository queries using `pg-mem`, a PostgreSQL-compatible in-memory test engine, plus fake GCS storage. The test adapter provides PostgreSQL's trim/length functions, which the emulator omits. This verifies guest persistence, form validation, token matching, media associations/status, and failure handling; it is not a live PostgreSQL or GCS integration check.

```powershell
npm test
```

Temporary test HTTP servers and database adapters automatically close. Tests never touch your configured real database or upload to GCP. Run the migration and one form/upload against your actual services to finish live verification after supplying credentials.
