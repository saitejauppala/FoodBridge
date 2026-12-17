CREATE TABLE organization (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(120) NOT NULL,
    type VARCHAR(12) NOT NULL,
    contact VARCHAR(120) NOT NULL,
    area VARCHAR(80) COLLATE utf8mb4_0900_as_ci NOT NULL,
    decision VARCHAR(12) NOT NULL DEFAULT 'PENDING',
    reason VARCHAR(500),
    reviewer_id BIGINT,
    reviewed_at DATETIME(6),
    created_at DATETIME(6) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    version INT NOT NULL DEFAULT 0,
    CHECK (type IN ('DONOR','RECIPIENT')),
    CHECK (decision IN ('PENDING','APPROVED','REJECTED')),
    CHECK (decision <> 'REJECTED' OR CHAR_LENGTH(TRIM(reason)) > 0 AND reason IS NOT NULL),
    CHECK ((decision='PENDING' AND reviewed_at IS NULL AND reviewer_id IS NULL)
        OR (decision<>'PENDING' AND reviewed_at IS NOT NULL AND reviewer_id IS NOT NULL)),
    INDEX applications (decision,created_at,id),
    INDEX recipients (type,decision,area)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE account (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    email VARCHAR(254) NOT NULL UNIQUE,
    password_hash VARCHAR(60) NOT NULL,
    name VARCHAR(120) NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    role VARCHAR(12) NOT NULL,
    organization_id BIGINT UNIQUE,
    created_at DATETIME(6) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    version INT NOT NULL DEFAULT 0,
    CHECK ((role='REVIEWER' AND organization_id IS NULL) OR
           (role IN ('DONOR','RECIPIENT') AND organization_id IS NOT NULL)),
    FOREIGN KEY (organization_id) REFERENCES organization(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE organization ADD FOREIGN KEY (reviewer_id) REFERENCES account(id) ON DELETE RESTRICT;
