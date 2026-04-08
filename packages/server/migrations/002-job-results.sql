CREATE TABLE IF NOT EXISTS job_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  execution_id TEXT NOT NULL,
  job_id TEXT NOT NULL,
  job_name TEXT NOT NULL,
  plugin_name TEXT NOT NULL,
  row_index INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL,                      -- JSON row data
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_job_results_execution ON job_results(execution_id);
CREATE INDEX IF NOT EXISTS idx_job_results_job ON job_results(job_id);
CREATE INDEX IF NOT EXISTS idx_job_results_created ON job_results(created_at);
