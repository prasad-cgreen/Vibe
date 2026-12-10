# Vibe

Vibe analyses HR exit-interview call recordings. It transcribes each call, identifies the employee's evidence-backed reasons for leaving, and summarises them by Team Leader, Assistant Manager and process (Overall Insights, with PDF and PowerPoint exports).

## Architecture

```text
Browser ── https://vibe.cgreen.in
              |
        Caddy (HTTPS, ports 80/443)            production only
          |                     |
  Next.js website (3000)   Node.js API (4000)  ── /api/*
                                |
                    FastAPI processor (8001)   Python analysis logic
                                |
                     Data folder ("Files")     database, recordings, transcripts, reports
```

- `apps/web`: Next.js, React, TypeScript, Material UI.
- `apps/api`: uploads, job tracking, app state, exports.
- `services/processor`: FastAPI service around the Python logic in `legacy/core` (Excel parsing, recordings, transcription, insights, reports).
- `deploy/Caddyfile`, `docker-compose.prod.yml`: production server setup.

## Data folder

All saved data lives in **one folder, `Files`**. It is not in Git (it holds employee data and recordings); copy it separately.

| Path inside `Files` | Contents |
|---|---|
| `data/agent_insights.sqlite3` | Analysed insights behind Overall Insights (most important) |
| `data/api-state.json` | Datasets, analyses and transcripts shown in the app |
| `data/object-store/` | Recordings and uploaded workbooks |
| `YYYY-MM-DD/` | Daily transcripts, reports, charts and audio |

The app finds this folder through `.env`:

| Variable | Points to |
|---|---|
| `FILES_ROOT` | the `Files` folder |
| `PROCESSOR_STORAGE_DIR` | `Files/data/object-store` |
| `AGENT_INSIGHTS_DB_PATH` | `Files/data/agent_insights.sqlite3` |
| `LOCAL_STATE_PATH` | `Files/data/api-state.json` |

Saved transcript references are resolved relative to `FILES_ROOT`, including references saved on another machine (for example a Windows `C:\...\Files\2026-12-02\...` path on a Linux server). Moving the data therefore only needs the folder copied and the paths above changed.

## Local setup (Windows)

1. Copy `.env.example` to `.env`, add `GEMINI_API_KEY` / `OPENAI_API_KEY`, and check the four data paths.
2. Install dependencies:

   ```powershell
   npm install
   .\legacy\.venv\Scripts\python.exe -m pip install -r .\services\processor\requirements.txt
   ```

3. Start the website, API and processor together (or double-click `run.bat`):

   ```powershell
   npm run dev
   ```

Open `http://localhost:3000`. Upload the calling-data workbook, and optionally the Exit Data sheet as the agents file.

## Server deployment (vibe.cgreen.in)

Requirements: a Linux server with Docker and Docker Compose, a DNS record for `vibe.cgreen.in` pointing to it, and ports 80 and 443 open. Caddy obtains the HTTPS certificate automatically.

1. **Get the code.**

   ```bash
   git clone https://github.com/prasad-cgreen/Vibe.git /srv/vibe/app
   cd /srv/vibe/app
   ```

2. **Copy the data folder** from the PC to the server, e.g. to `/srv/vibe/Files`. Make sure `Files/data/api-state.json` is the current state file (copy it from the path in the PC's `LOCAL_STATE_PATH` if that points elsewhere). Stop the app on the PC before copying so the database is not mid-write.

3. **Create `.env`** from `.env.example` and set:

   ```env
   APP_DOMAIN=vibe.cgreen.in
   DATA_DIR=/srv/vibe/Files
   GEMINI_API_KEY=...
   OPENAI_API_KEY=...
   ```

   `docker-compose.prod.yml` mounts `DATA_DIR` as `/data/Files` and sets `FILES_ROOT`, `PROCESSOR_STORAGE_DIR`, `AGENT_INSIGHTS_DB_PATH`, `LOCAL_STATE_PATH`, the API URL and the allowed origin itself. The local paths in `.env` are ignored there.

4. **Start it.**

   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   ```

5. **Check it.** Open `https://vibe.cgreen.in`, load the dataset and open **Overall Insights**. The counts should match the local version (46 analysed employees; Team Leader and Assistant Manager totals both 46), and saved transcripts should open.

Updating after new code is pushed:

```bash
cd /srv/vibe/app
git pull
docker compose -f docker-compose.prod.yml up -d --build
```

Logs: `docker compose -f docker-compose.prod.yml logs -f api processor`.

**Backups:** back up `DATA_DIR` daily (for example to an S3 bucket in the Mumbai region). It is the only place the data lives; the containers can be rebuilt from Git at any time.

**Without Docker:** install Node.js 22+ and Python 3.12+, run `npm install`, `npm run build`, install `services/processor/requirements.txt`, set the four data paths in `.env` to the server's `Files` folder, and run the API (`node apps/api/dist/server.js`), the website (`npm run start -w @agent-analyser/web`) and the processor (`uvicorn services.processor.main:app --port 8001`) behind a reverse proxy that sends `/api/*` to port 4000 and everything else to port 3000.

## Environment variables

| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY`, `OPENAI_API_KEY` | Transcription and insight providers (server-side only) |
| `FILES_ROOT`, `PROCESSOR_STORAGE_DIR`, `AGENT_INSIGHTS_DB_PATH`, `LOCAL_STATE_PATH` | Data folder paths (see above) |
| `APP_DOMAIN`, `DATA_DIR` | Production domain and server data folder (Docker) |
| `NEXT_PUBLIC_API_URL` | API address used by the browser (built into the website) |
| `WEB_ORIGIN` | Website address allowed to call the API |
| `PROCESSOR_URL` | Processor address used by the API |
| `DATABASE_URL` | Optional PostgreSQL for the API; leave unset to use `api-state.json` |
| `S3_BUCKET`, `S3_ENDPOINT_URL`, `AWS_REGION` | Optional S3-compatible storage for recordings |

## Verification

```powershell
npm run typecheck
npm test
.\legacy\.venv\Scripts\python.exe -m pytest .\legacy\tests -q
```

Health checks: `GET /health` on the API (port 4000) and the processor (port 8001).

## Safety notes

Vibe processes employee information and call recordings. Restrict access to authorised HR users before exposing it on the internet, obtain the required consent, and apply retention rules. AI findings are evidence-linked decision support and must not be the sole basis for employment action. Missing audio, silence or unavailable transcripts are never treated as proof that an employee had no concerns.
