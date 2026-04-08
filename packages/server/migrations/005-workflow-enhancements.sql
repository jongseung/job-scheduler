-- Workflow enhancements: notification config, input schema, input params for executions

ALTER TABLE workflows ADD COLUMN notification TEXT;         -- JSON NotificationConfig
ALTER TABLE workflows ADD COLUMN input_schema TEXT DEFAULT '{}'; -- JSON Schema for workflow inputs

ALTER TABLE workflow_executions ADD COLUMN input_params TEXT; -- JSON Record<string, unknown>
