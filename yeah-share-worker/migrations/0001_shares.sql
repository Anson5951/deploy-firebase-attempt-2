CREATE TABLE yeah_shares (
    prefix TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    id TEXT NOT NULL UNIQUE,
    snapshot TEXT,
    created_at TEXT,
    source_ip TEXT,
    user_agent TEXT,
    firebase_uid TEXT,
    PRIMARY KEY (prefix, fingerprint)
) STRICT;
