CREATE TABLE IF NOT EXISTS datasets (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  sheet_name TEXT NOT NULL,
  metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS recordings (
  id UUID PRIMARY KEY,
  dataset_id UUID NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  call_id TEXT NOT NULL,
  metadata JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'available',
  asset_id TEXT,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(dataset_id, call_id)
);

CREATE TABLE IF NOT EXISTS jobs (
  id UUID PRIMARY KEY,
  dataset_id UUID NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  call_id TEXT NOT NULL,
  status TEXT NOT NULL,
  phase TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transcripts (
  dataset_id UUID NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  call_id TEXT NOT NULL,
  transcript JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(dataset_id, call_id)
);

CREATE TABLE IF NOT EXISTS analyses (
  id UUID PRIMARY KEY,
  dataset_id UUID NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  call_id TEXT NOT NULL,
  transcript JSONB NOT NULL,
  insight JSONB NOT NULL,
  metadata JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(dataset_id, call_id)
);

CREATE INDEX IF NOT EXISTS idx_recordings_dataset ON recordings(dataset_id);
CREATE INDEX IF NOT EXISTS idx_jobs_dataset ON jobs(dataset_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_analyses_dataset ON analyses(dataset_id, updated_at DESC);
