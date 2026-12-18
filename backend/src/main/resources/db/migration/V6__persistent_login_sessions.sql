CREATE TABLE persistent_login_session (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    account_id BIGINT NOT NULL,
    token_hash BINARY(32) NOT NULL,
    previous_token_hash BINARY(32),
    rotated_at DATETIME(6),
    created_at DATETIME(6) NOT NULL,
    last_used_at DATETIME(6) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    revoked_at DATETIME(6),
    FOREIGN KEY (account_id) REFERENCES account(id) ON DELETE CASCADE,
    CHECK ((previous_token_hash IS NULL AND rotated_at IS NULL)
        OR (previous_token_hash IS NOT NULL AND rotated_at IS NOT NULL)),
    INDEX sessions_by_account (account_id, revoked_at, expires_at),
    INDEX sessions_by_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
