CREATE TABLE IF NOT EXISTS ai_token_usage_daily (
    usage_day DATE NOT NULL,
    provider VARCHAR(16) NOT NULL,
    prompt_tokens BIGINT UNSIGNED NOT NULL DEFAULT 0,
    completion_tokens BIGINT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (usage_day, provider)
) ENGINE=InnoDB;
INSERT IGNORE INTO schema_version(version) VALUES (47);
