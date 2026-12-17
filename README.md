# ShelfScale — Self-Hosted Personal E-Library & 2D Bookshelf Planner

ShelfScale is a lightweight, self-hosted personal e-library with exact centimeter-scale 2D bookshelf layouts, SQLite persistence, reading notes & loan tracking, a bookstore fit-check tool, and strict separation between the mobile-first Reader UI (`/`) and the password-protected Admin Studio (`/admin`).

## Features

- **Reader UI (`/`)**: Mobile-first, iPhone Safari + PWA ready (`Add to Home Screen`), read-only real-scale 2D shelves, instant search across titles and notes, filter chips, Book Detail Drawer (reading status/dates, notes/quotes/thoughts, loan tracker), "Locate on Shelf" spotlight, and a **Bookstore Fit Check** calculator.
- **Admin Studio (`/admin`)**: Password-protected 2D layout studio with drag-and-drop placement, standing/flat rotation (`R`), L-shape cutout collision, gravity snapping, depth overhang warnings, soft-delete with note-preserving Undo/Redo (`Ctrl+Z` / `Ctrl+Y`, layout-independent via `event.code`), optimistic concurrency (`revision` conflict detection), and full JSON backup/restore.
- **SQLite Persistence**: Uses `better-sqlite3` in WAL mode with automatic one-time migration from `data/library.json` when starting on an empty database.

## Environment Variables

Copy `.env.example` to `.env` and set strong private values before starting:

```bash
cp .env.example .env
openssl rand -hex 32   # use output for SESSION_SECRET
```

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port exposed by Express and Docker Compose. |
| `HOST` | `127.0.0.1` (`0.0.0.0` in Docker) | Network interface to bind. |
| `DB_PATH` | `./data/library.db` | Path to the SQLite database file (`/app/data/library.db` in Docker). |
| `ADMIN_PASSWORD` | *(required)* | Admin login password (min 8 chars, placeholder values rejected at startup). |
| `SESSION_SECRET` | *(required)* | HMAC secret for signing session cookies (min 32 chars, placeholder values rejected). |
| `PROTECT_USER_WRITES` | `true` | Require authentication to create/edit/delete notes, reading status, and loans. Set to `false` only on a trusted private network. |
| `PUBLIC_PRIVATE_FIELDS` | `false` | When `false`, personal notes and borrower names (`loaned_to`, `loaned_at`) are hidden from unauthenticated requests. |
| `TRUST_PROXY` | `false` | Express `trust proxy` setting (`false`, hop count like `1`, or `loopback`). Keep `false` unless behind a trusted reverse proxy so `X-Forwarded-For` cannot spoof rate limiting. |

## Local Development

Requires Node.js 20+.

```bash
npm install
cp .env.example .env
# Edit .env with a real ADMIN_PASSWORD and SESSION_SECRET
npm run dev
```

- Frontend (Vite dev server with `/api` proxy): `http://localhost:5173`
- Backend API (Express): `http://127.0.0.1:3000`

## Production Deployment with Docker

```bash
cp .env.example .env
# Edit .env with your private ADMIN_PASSWORD and SESSION_SECRET
mkdir -p ./data
sudo chown -R 1000:1000 ./data
docker compose up -d --build
```

- **Linux Host Bind-Mount Permissions (`UID 1000` / `USER node`)**: The Docker image runs as the unprivileged `node` user (`UID 1000`, `GID 1000`). On Linux hosts, if `./data` does not exist prior to `docker compose up`, Docker creates it owned by `root:root`, which causes SQLite to fail opening `/app/data/library.db` (and its `-wal`/`-shm` sidecar files) with `SQLITE_CANTOPEN` / `EACCES`. Always create `./data` first and ensure UID `1000:1000` owns it (`mkdir -p ./data && sudo chown -R 1000:1000 ./data`).
- Persists SQLite data in `./data/library.db` via `./data:/app/data`.
- Built-in Docker healthcheck polls `GET /api/health`.
- To try the app with generic sample books, import `data/sample-library.json` from `/admin` (or copy it to `data/library.json` before first startup).

## Running Tests & Checks

```bash
npm test              # Backend integration tests (Vitest + Supertest) + 2D physics suite
npm run test:physics  # 2D bookshelf physics & bookstore fit-check assertions only
npm run build         # TypeScript checks + production client & server builds
```

## Backup & Restore

- **Export**: Sign in to `/admin` and click **Export** (calls `GET /api/admin/export`) to download a full JSON snapshot containing shelves, books, reading statuses, loans, placements, and all notes/quotes.
- **Restore**: Click **Import** in `/admin` (calls `POST /api/admin/import`) to restore either a v2 full backup JSON or a legacy v1 `library.json`. Personal exports (`data/library.json`, `data/*.db*`) are excluded by `.gitignore`.
