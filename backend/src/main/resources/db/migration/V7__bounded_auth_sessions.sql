-- V6 is retained byte-for-byte because it may already be in Flyway history.
-- Do not accept legacy refresh credentials after replacing the session protocol.
UPDATE persistent_login_session SET revoked_at = UTC_TIMESTAMP(6) WHERE revoked_at IS NULL;

CREATE TABLE auth_session (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    account_id BIGINT NOT NULL,
    generation BIGINT NOT NULL,
    token_hash BINARY(32) NOT NULL,
    rotated_at DATETIME(6) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    revoked_at DATETIME(6),
    FOREIGN KEY (account_id) REFERENCES account(id) ON DELETE CASCADE,
    INDEX auth_session_expiry (expires_at),
    INDEX auth_session_account (account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE auth_session_token (
    session_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    generation BIGINT NOT NULL,
    token_hash BINARY(32) NOT NULL,
    PRIMARY KEY (session_id, generation),
    UNIQUE KEY auth_spent_token (session_id, token_hash),
    FOREIGN KEY (session_id) REFERENCES auth_session(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
