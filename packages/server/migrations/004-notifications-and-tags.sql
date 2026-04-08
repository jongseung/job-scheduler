ALTER TABLE jobs ADD COLUMN notification TEXT;  -- JSON NotificationConfig
ALTER TABLE jobs ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';  -- JSON string[]
ALTER TABLE jobs ADD COLUMN job_group TEXT NOT NULL DEFAULT '';  -- group name

CREATE TABLE IF NOT EXISTS env_variables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  value TEXT NOT NULL,
  is_secret INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
