# Vibe

A single-page Streamlit application for combining Excel/CSV call metadata, call recordings, transcripts, AI-assisted workplace-concern analysis, and human review in one auditable workflow. Its responsive two-column workspace keeps uploads, focused-recording selection, processing controls, logs, field mapping, and privacy controls on the left, with Transcript / Insights / JSON results on the right.

The application is evidence-first: an unavailable recording is **unassessed**, not evidence that an agent has no concerns. Departure intent is only classified when supported by transcript evidence, and findings without a verifiable quote are downgraded to uncertain.

## Features

- Upload `.xlsx`, `.xlsm`, or `.csv` files and map operational fields.
- Combine calling data with an optional Agents workbook and the project `In-Active Data.xlsx` roster by matching normalized `Caller No` and `Contact No` values.
- Preserve calling-row and identity-source references, and flag unmatched or conflicting identities for manual verification.
- Profile missing, constant, sensitive, and identifier columns.
- Detect recording links and securely retrieve public audio while blocking private-network URLs.
- Attach missing audio manually.
- Transcribe completed calls with Gemini 3.5 Transcribe, OpenAI GPT-4o Transcribe, or optional local `faster-whisper`.
- Paste or correct transcripts manually.
- Extract structured summaries with Gemini or OpenAI, including departure intent, concerns, sentiment, uncertainty, and verbatim evidence.
- Classify evidence-supported exit reasons into eight business categories with recording-specific confidence scores; business reference weightages remain separate from individual scores.
- Detect the configured exit-reason subtopics and map each one to its required parent category with transcript evidence.
- Show an eight-category normalized distribution only when at least two identity-matched calls have supported exit reasons. Each call contributes one evidence unit, a one-call business-reference prior initializes the distribution, and displayed percentages total exactly 100.0% without adding confidence scores.
- Save a session-level prompt profile through the prompt assistant to guide the analysis focus without weakening evidence rules.
- Review and correct AI findings to create human-validated labels.
- Explore dashboard metrics, concern categories, agent-level evidence coverage, and call details.
- Export auditable Excel and CSV reports with privacy-safe source data by default.

## Run locally

The project-local environment in this workspace is ready to use:

```powershell
.\.venv\Scripts\python.exe -m streamlit run streamlit_app.py
```

Alternatively, double-click `Run Vibe.bat` in the project folder. Keep its command window open while using the app; closing it stops the local server.

For a clean installation on another machine:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
streamlit run streamlit_app.py
```

Open `http://localhost:8501`.

The included calling workbook can be loaded by choosing **Use sample** in the recording library. The app automatically uses `In-Active Data.xlsx` from the project root and accepts an optional Agents workbook in the identity-source uploader.

## Gemini and OpenAI configuration

Copy `.env.example` to `.env` in the project root and add separate project API keys. The app reads `GEMINI_API_KEY` and `OPENAI_API_KEY` directly from that file on each provider request, so a corrected local key is available without restarting Streamlit. Session-only keys in **Provider settings** override deployment secrets and the project `.env`; deployment secrets override `.env`. Never commit `.env` or `.streamlit/secrets.toml`.

Uploaded spreadsheets, manual or retrieved audio, transcripts, and generated reports are stored under `Files/YYYY-MM-DD/` in separate subfolders. Existing names are preserved when possible and numeric suffixes prevent overwrites.

The default provider is Gemini (`gemini-3.5-transcribe` for post-call transcription and `gemini-3.8-flash` for structured insight generation). OpenAI transcription uses `gpt-4o-transcribe` with JSON output and no speaker diarization; structured analysis remains configurable and uses `store=False`.

Official references:

- [Speaker-aware post-call transcription](https://developers.openai.com/cookbook/examples/audio/speaker_aware_meeting_intelligence/speaker_aware_meeting_intelligence)
- [Structured model outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
- [Gemini audio transcription](https://ai.google.dev/gemini-api/docs/transcribe)
- [Gemini structured outputs](https://ai.google.dev/gemini-api/docs/structured-output)

## Optional local transcription

Install `faster-whisper` and FFmpeg:

```powershell
python -m pip install faster-whisper
```

Local transcription does not perform speaker attribution in this application. Findings will therefore identify the speaker as unknown until a reviewer confirms it.

## Project structure

```text
streamlit_app.py          Single-page responsive workspace and dashboard
core/excel.py             Workbook validation, mapping, profiling, normalization
core/recordings.py        Safe URL retrieval and audio validation
core/transcription.py     OpenAI and optional local transcription providers
core/gemini.py            Gemini transcription and structured insight provider
core/analysis.py          Structured AI analysis and conservative fallback
core/reporting.py         Excel/CSV report preparation
core/state.py             Per-user session workspace
tests/                    Pure logic and Streamlit smoke tests
```

## Security and responsible-use notes

- Uploaded workbooks and audio are kept in Streamlit session memory and copied to the local date-wise `Files` folder.
- Recording URLs are validated on every redirect to reduce server-side request forgery risk.
- Phone numbers and recording URLs are masked from reader-facing tables by default.
- Do not enable recording analysis until your organization has the necessary consent, access, and retention policies.
- Do not use automated findings as the sole basis for employment decisions.
- Session state is not durable storage. Add an encrypted database and authenticated access before production deployment.

## Tests

```powershell
.\.venv\Scripts\python.exe -m pytest tests -q
```

