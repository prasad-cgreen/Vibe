# Vibe — project guide for Claude Code

Vibe analyses exit-interview phone calls with former employees of Cgreen (a collections
call-centre company). It takes the calling report (Excel), fetches each call recording,
transcribes it, uses an LLM to find why the person left (with quotes as evidence), and
shows overall insights by reason, Team Leader and Assistant Manager. It exports PDF, PPT and
Excel reports.

Repository: https://github.com/prasad-cgreen/Vibe (public). **Never commit employee data:**
Excel files, `Files/`, recordings, SQLite databases, `.env`. The `.gitignore` already covers
these.

## Layout

| Path | What it is |
|---|---|
| `apps/web` | Next.js 16 (App Router, Turbopack) + MUI v7 front end, port 3000. **Read `apps/web/AGENTS.md`: this Next.js version has breaking changes, so check `node_modules/next/dist/docs/` before writing Next code.** |
| `apps/web/app/page.tsx` | Admin page: `src/components/Dashboard.tsx` (ControlPanel, RecordingLibrary, ResultsPanel). |
| `apps/web/app/ui/page.tsx` | HR wizard (`/ui`): `src/components/HrWizard.tsx`. Left step rail, sticky Back/Next bar. Four steps: 1 upload the calling report + exit list (upload starts automatically once both files are added; or continue with saved data), 2 check data; new calls are processed automatically (two at a time, calls under 20 s skipped, Gemini defaults as on the admin page), 3 choose an analysis (overall, Team Leader, Assistant Manager, process, early leavers, employees; the separate Reasons view was removed on 2026-12-12, reasons are in the Summary donuts), 4 results (donut charts only, no bar charts; clicking a slice or legend row opens a side panel with those people; long lists use screen-sized pages so nothing scrolls) with PDF/Slides/Excel and a call-date filter (last 7/30 days, each month in the report, or custom dates; `src/lib/dateFilter.ts` recalculates Overall with the processor's rules, so PDF/Slides follow the filter; the Excel export is server-side and always covers all dates). The employee side panel (facts, reasons, quotes, follow-up questions, call audio) is `src/components/EmployeeDrawer.tsx`. The older `/hr` demo page was removed on 2026-12-12 at the user's request; `/ui` is the only HR screen. |
| `apps/web/src/lib` | `api.ts` (API client), `types.ts`, `overallDetails.ts` (`buildOverallDetails`: the employee population, Team Leader and Assistant Manager groups), `overallPdf.ts` (jsPDF), `overallPpt.ts` (pptxgenjs), `theme.ts` (purple MUI theme). |
| `apps/api` | Express (ESM, `tsx watch`), port 4000. `src/server.ts` routes, `src/store.ts` JSON state (`api-state.json`), `src/processor.ts` calls the processor. |
| `services/processor` | FastAPI, port 8001 (`main.py`, `object_store.py`). Transcription, analysis, saved insights, overall insights. |
| `legacy/core` | Shared Python logic used by the processor: `storage.py`, `persistence.py`, `constants.py`, `overall_reporting.py`, `recordings.py` and others. Tests are in `legacy/tests`. |
| `deploy/Caddyfile`, `docker-compose.prod.yml`, `*/Dockerfile` | Server deployment: Caddy (80/443) → web:3000, `/api/*` → api:4000. |
| `run.bat` | Windows launcher: checks Node 22+, Python venv `legacy\.venv`, installs dependencies, and opens the three services. |

## Data: everything lives in one `Files` folder (not in git)

- `Files/data/agent_insights.sqlite3`: saved insights (processor).
- `Files/data/api-state.json`: datasets, recordings, workforce (the Exit Data sheet), analyses and transcripts (API).
- `Files/data/object-store/`: downloaded recordings.
- `Files/YYYY-MM-DD/...`: daily transcripts and reports.
- Saved transcript references are stored **relative to `FILES_ROOT`**. `legacy/core/storage.py`
  `resolve_reference()` also re-roots old absolute Windows paths, so the folder can be moved.
- `.env` keys: `FILES_ROOT`, `PROCESSOR_STORAGE_DIR`, `AGENT_INSIGHTS_DB_PATH`,
  `LOCAL_STATE_PATH`, plus `OPENAI_API_KEY` / `GEMINI_API_KEY`. Production also uses `APP_DOMAIN` and `DATA_DIR`.
  Keep `LOCAL_STATE_PATH` relative (`./Files/data/api-state.json`) so the project is portable.
  The API (`apps/api/src/store.ts`) resolves relative paths from the folder holding `.env` (the
  project root), because npm runs the API inside `apps/api`. Before that fix (2026-12-12) a
  relative path wrote state to `apps/api/Files/data/` by mistake.

How Overall Insights is built: the processor's `/v1/insights/overall` computes it from SQLite
(keyed by dataset name and sheet name). The web then enriches it with `buildOverallDetails`,
using the dataset's recordings and workforce from `api-state.json`. When a recording is
selected, the transcript comes from `api-state.json`; if it isn't there, the API asks the
processor for saved insights (`/v1/insights/saved`).

## Business rules (agreed with the user; keep them)

- Inconclusive calls (no clear reason) are **excluded** from the analysed population and the
  identity-review counts. They are only mentioned as "N more calls did not give a clear reason".
- A secondary exit reason is counted **once per employee** per category: the processor keeps each employee's most confident valid secondary reason (not the primary, at least 50% confident, with a quote). `apps/web/src/lib/reasons.ts` (`secondaryReasonOf`) mirrors this for the web.
- Wording: "Primary reason" and "Secondary reason" everywhere (not "Main reason" / "Also mentioned"). Each reason has one fixed chart colour (`reasonColor`, same as the PDF).
- The employee population is the classified employees, one row each, matched to the Exit Data
  roster by agent ID first and then by name. If not matched, the Team Leader is "Not in roster".
- The Team Leader and Assistant Manager breakdowns must **each add up to the classified
  count**:
  - an AM's own direct reports form the row "<AM> (AM direct reports)";
  - employees whose Asst Manager is "-" go under "No Assistant Manager".
- Exit type "Other" is shown as "Ask to Leave". Tenure is in days. "Median tenure" is
  explained to HR as "typical time in job". Early exit means fewer than 90 days.
- Pie charts and legends are sorted by count.
- PDF wording:
  - the dashboard card is "Team Leader";
  - the focus pages are titled "Exit Overview — Team Leader" and "Exit Overview — Assistant Manager";
  - there is no recordings-count pill on the card.
  - jsPDF Helvetica can't render an em dash, so `header()` in `overallPdf.ts` draws it as a line.
- App name is **Vibe** everywhere. The npm package names `@agent-analyser/*` stay as they are.

## Commands

```bash
npm install                       # root; workspaces apps/web and apps/api
npm run dev                       # web + api + processor (or double-click run.bat)
npm run typecheck                 # api + web
npm test                          # api + web vitest
legacy\.venv\Scripts\python -m pytest legacy/tests   # Python tests
```

Known pre-existing failure:
`legacy/tests/test_app.py::test_overall_insights_loads_saved_data_in_a_new_app_session`
(KeyError 'Agent count'). It isn't caused by recent changes.

`next dev` may stop once to print a Next.js security-upgrade notice. Run it again and it
continues. An upgrade has been recommended but not done yet.

## Working agreements

- **Never add Claude as co-author or any Claude attribution** to commits or PRs.
- Commit and push only when the user asks. Branch: `main`.
- The users of `/ui` are non-technical HR staff: plain language, no model or technical terms.
- The user often asks for explanations in simple language, sometimes in Hindi.

## Status and open items (as of 2026-12-12)

Done:
- admin app;
- PDF/PPT/Excel exports;
- full-screen results panel;
- Docker and Caddy deployment, with the data folder set by an env path;
- README deployment guide;
- HR wizard `/ui` (not yet committed at the time of writing).

Open:
- Add a login before going live (`/ui` shows employee names and call audio).
- Deploy on `vibe.cgreen.in` (the IT contact has the repo and the README steps; data is handed over as a zip of `Files`).
- Upgrade Next.js for the security notice.
- The dataset id depends on the calling file's **name**: a renamed file becomes a new dataset with no analyses, and `/ui` would then re-transcribe every call (paid). Consider matching datasets by content or reusing transcripts by call ID.
- Offered but not answered:
  - rebuild the completed Exit Data workbook;
  - fix the Coverage wording, which counts "No Assistant Manager" as an AM;
  - align the UI and PPT labels with the PDF;
  - merge the "Flot" / "Flot Finance" process names;
  - make the repo private.
