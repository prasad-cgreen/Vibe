from __future__ import annotations

APP_NAME = "Vibe"
APP_VERSION = "0.3.0"

DEFAULT_TRANSCRIPTION_MODEL = "gpt-4o-transcribe"
DEFAULT_ANALYSIS_MODEL = "gpt-4.1-mini"
OPENAI_TRANSCRIPTION_PROVIDER = "OpenAI GPT-4o Transcribe"
LOCAL_TRANSCRIPTION_PROVIDER = "Local faster-whisper"
MAX_EXCEL_BYTES = 100 * 1024 * 1024
MAX_AUDIO_BYTES = 25_000_000

AUDIO_EXTENSIONS = {".mp3", ".mp4", ".mpeg", ".mpga", ".m4a", ".wav", ".webm", ".ogg"}

FIELD_ALIASES = {
    "call_id": ["call id", "callid", "interaction id", "interactionid", "record id"],
    "agent": ["agent", "agent name", "employee", "employee name", "associate"],
    "agent_id": ["agent id", "agentid", "employee id", "employeeid"],
    "process": ["process", "process name", "campaign", "campaign name", "skill", "department"],
    "caller_phone": [
        "caller no", "caller number", "contact no", "contact number", "mobile", "mobile no", "phone", "phone no",
    ],
    "call_date": ["call date", "date", "interaction date"],
    "start_time": ["start time", "call start", "started at"],
    "status": ["status", "call status", "outcome"],
    "recording_url": ["recording url", "recordingurl", "audio url", "recording link"],
    "talk_time": ["talk time", "talktime", "conversation duration"],
    "handling_time": ["handling time", "handlingtime", "handle time", "aht"],
    "wrap_time": ["wrapup duration", "wrap up duration", "wrap time", "acw"],
    "answer_time": ["time to answer", "answer time", "ring duration"],
    "hangup_by": ["hangup by", "disconnected by", "ended by"],
    "disposition": ["disposition", "call disposition", "reason"],
}

EXIT_REASON_REFERENCE_WEIGHTS = {
    "Better Salary/Incentives": 40,
    "Collection Target Pressure": 18,
    "Team Leader/Management Issues": 10,
    "Difficult Portfolio/Collection Bucket": 8,
    "Process Change/Reallocation": 6,
    "Better Job Opportunity": 7,
    "Personal/Health/Family Reasons": 4,
    "Working Hours/Leave/Work Environment": 7,
    "Bad Language": 0,
}

SUBTOPIC_TO_CATEGORY = {
    "Pressure": "Collection Target Pressure",
    "TL Misbehaves": "Team Leader/Management Issues",
    "Better Opportunity": "Better Job Opportunity",
    "Family or Medical Issue": "Personal/Health/Family Reasons",
    "Timing Issue": "Working Hours/Leave/Work Environment",
    "Unable to Handle the Write-off": "Difficult Portfolio/Collection Bucket",
    "Break Timing": "Working Hours/Leave/Work Environment",
}

BEHAVIOUR_CATEGORIES = [*EXIT_REASON_REFERENCE_WEIGHTS, "Inconclusive"]

