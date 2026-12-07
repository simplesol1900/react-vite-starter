ALTER TABLE paperwork_invites
    ADD COLUMN document_hash CHAR(64) NULL AFTER code_hash,
    ADD COLUMN edit_count INT UNSIGNED NOT NULL DEFAULT 0 AFTER usage_count,
    ADD COLUMN processing_started_at TIMESTAMP NULL DEFAULT NULL AFTER last_used_at;
