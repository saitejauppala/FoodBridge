CREATE TABLE activity (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    event_key VARCHAR(100) NOT NULL UNIQUE,
    actor_id BIGINT,
    organization_id BIGINT,
    donor_id BIGINT,
    recipient_id BIGINT,
    listing_id BIGINT,
    reservation_id BIGINT,
    pickup_id BIGINT,
    event_type VARCHAR(32) NOT NULL,
    old_state VARCHAR(24),
    new_state VARCHAR(24),
    quantity DECIMAL(12,3),
    unit VARCHAR(5),
    category VARCHAR(12),
    occurred_at DATETIME(6) NOT NULL,
    reason VARCHAR(500),
    FOREIGN KEY (actor_id) REFERENCES account(id),
    FOREIGN KEY (organization_id) REFERENCES organization(id),
    FOREIGN KEY (donor_id) REFERENCES organization(id),
    FOREIGN KEY (recipient_id) REFERENCES organization(id),
    FOREIGN KEY (listing_id) REFERENCES food_listing(id),
    FOREIGN KEY (reservation_id) REFERENCES reservation(id),
    FOREIGN KEY (pickup_id) REFERENCES pickup(id),
    INDEX donor_events (donor_id,occurred_at,event_type),
    INDEX recipient_events (recipient_id,occurred_at,event_type),
    INDEX review_events (organization_id,occurred_at,event_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE notification (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    account_id BIGINT NOT NULL,
    event_key VARCHAR(100) NOT NULL,
    kind VARCHAR(20) NOT NULL,
    message VARCHAR(500) NOT NULL,
    resource VARCHAR(16) NOT NULL,
    resource_id BIGINT NOT NULL,
    created_at DATETIME(6) NOT NULL,
    read_at DATETIME(6),
    UNIQUE (account_id,event_key),
    FOREIGN KEY (account_id) REFERENCES account(id),
    INDEX inbox (account_id,read_at,created_at,id),
    INDEX newest (account_id,created_at,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE reservation_request (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    account_id BIGINT NOT NULL,
    request_key CHAR(36) NOT NULL,
    request_hash CHAR(64) NOT NULL,
    reservation_id BIGINT NOT NULL UNIQUE,
    creation_response JSON NOT NULL,
    created_at DATETIME(6) NOT NULL,
    UNIQUE (account_id,request_key),
    FOREIGN KEY (account_id) REFERENCES account(id),
    FOREIGN KEY (reservation_id) REFERENCES reservation(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
