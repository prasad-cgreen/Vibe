# Vibe

Full-stack migration of the supplied Streamlit application. The React interface preserves the original blue-and-white visual system, card layout, three-column workspace, controls, tabs, KPI cards, and donut-chart presentation while moving orchestration and long-running work out of Streamlit.

## Architecture

```text
Next.js / React / Material UI (port 3000)
                 |
                 v
Node.js / Express orchestration API (port 4000)
        |                    |
        v                    v
PostgreSQL            FastAPI processor (port 8001)
                             |
                 existing Python business logic
                             |
                S3-compatible storage or volume
```

- `apps/web`: Next.js App Router, React, TypeScript, Material UI, and MUI X Charts.
- `apps/api`: upload coordination, duplicate-job protection, workflow state, persistence, exports, and frontend-safe responses.
- `services/processor`: FastAPI adapter around the original Pandas/OpenPyXL, recording, transcription, grounding, and reporting logic.
- `legacy`: inspected source project retained as the migration reference and processing core.
- `infra/schema.sql`: PostgreSQL tables for datasets, recordings, transcripts, jobs, and completed analyses.

## Preserved and migrated behavior

- Calling-data workbook analysis and field auto-detection.
- Optional Agents Data Sheet shown only after a calling workbook is chosen.
- Contact No ↔ Caller No identity matching with phone normalization and ambiguous/unmatched review states.
- Automatic recording retrieval when the focused row changes, with SSRF checks, audio validation, de-duplication, and manual upload fallback.
- User-initiated transcription followed by automatic insight generation.
- Successful transcripts are saved before insight generation. If analysis fails, retrying reuses the transcript instead of repeating transcription.
- Evidence-grounded primary/secondary reasons, subtopics, confidence, uncertainty, and transcript evidence.
- Eight-category distribution based on actual classified-agent counts. Business reference weightages do not drive the chart.
- Separate inconclusive and identity-review counts.
- JSON, CSV, and formatted Excel output.
- PostgreSQL persistence with in-memory fallback when `DATABASE_URL` is omitted for quick local development.
- S3-compatible encrypted object storage when `S3_BUCKET` is configured, with persistent local-volume fallback.

## Local setup

1. Copy `.env.example` to `.env` and add the server-side provider keys you intend to use.
2. Install JavaScript dependencies:

   ```powershell
   npm install
   ```

3. Install the processing service dependencies. The extracted source environment can be reused:

   ```powershell
   .\legacy\.venv\Scripts\python.exe -m pip install -r .\services\processor\requirements.txt
   ```

4. Start the frontend, Node API, and Python processor together:

   ```powershell
   npm run dev
   ```

Open `http://localhost:3000`. Choose **Use sample** to analyse the supplied workbooks without uploading files.

For separate terminals, use `npm run dev -w @agent-analyser/web`, `npm run dev -w @agent-analyser/api`, and `npm run dev:processor`.

To run PostgreSQL locally, start only the database service and then run the apps as above:

```powershell
docker compose up postgres -d
```

For the complete container stack:

```powershell
docker compose up --build
```

## Environment and deployment

- `NEXT_PUBLIC_API_URL`: browser-facing Node API URL.
- `PROCESSOR_URL`: private FastAPI URL used by Node.
- `DATABASE_URL`: PostgreSQL connection string.
- `GEMINI_API_KEY`, `OPENAI_API_KEY`: processing-service secrets; never exposed to frontend code.
- `S3_BUCKET`, `S3_ENDPOINT_URL`, `AWS_REGION`: optional AWS S3, Cloudflare R2, MinIO, or other S3-compatible storage.
- `PROCESSOR_STORAGE_DIR`: persistent-volume fallback when S3 is not configured.
- `WEB_ORIGIN`: allowed frontend origin for the Node API.

Recommended production topology:

- deploy `apps/web` to Vercel or a compatible Next.js host;
- deploy `apps/api` and `services/processor` as independent containers;
- use managed PostgreSQL and encrypted S3-compatible object storage;
- place the application behind the organization’s SSO or identity-aware proxy;
- run the processor on a background worker platform for high-volume workloads.

## Verification

```powershell
npm run typecheck
npm test
npm run build
.\legacy\.venv\Scripts\python.exe -m pytest .\legacy\tests -q
```

The migrated API also exposes health checks at `GET /health` on ports 4000 and 8001.

## Safety notes

This application processes employee-related information and recordings. Obtain the required consent, enforce retention rules, and restrict access before deployment. AI findings are evidence-linked decision support and must not be used as the sole basis for employment action. Missing audio, silence, or unavailable transcripts are never treated as proof that an agent has no concerns.
