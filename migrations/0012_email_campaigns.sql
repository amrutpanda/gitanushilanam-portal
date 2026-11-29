-- Campaigns are durable; Queue messages contain only a campaign ID.
CREATE TABLE email_campaigns (
    id TEXT PRIMARY KEY NOT NULL,
    fingerprint TEXT NOT NULL,
    audience TEXT NOT NULL,
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    created_by INTEGER NOT NULL,
    created_by_email TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','running','paused','completed')),
    recipient_count INTEGER NOT NULL DEFAULT 0,
    unique_email_count INTEGER NOT NULL DEFAULT 0,
    lease_token TEXT,
    lease_until INTEGER NOT NULL DEFAULT 0,
    next_run_at INTEGER NOT NULL DEFAULT 0,
    note TEXT
);
CREATE INDEX idx_email_campaigns_created ON email_campaigns(created_at DESC, id);
CREATE INDEX idx_email_campaigns_due ON email_campaigns(status, next_run_at);
CREATE UNIQUE INDEX idx_email_campaigns_single_running ON email_campaigns(status) WHERE status = 'running';

CREATE TABLE email_campaign_recipients (
    campaign_id TEXT NOT NULL REFERENCES email_campaigns(id) ON DELETE CASCADE,
    registration_id INTEGER NOT NULL,
    batch_number INTEGER NOT NULL,
    email TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    PRIMARY KEY (campaign_id, registration_id)
);
CREATE INDEX idx_email_recipients_batch ON email_campaign_recipients(campaign_id, batch_number, registration_id);

CREATE TABLE email_campaign_batches (
    campaign_id TEXT NOT NULL REFERENCES email_campaigns(id) ON DELETE CASCADE,
    batch_number INTEGER NOT NULL,
    recipient_count INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','accepted','failed','review')),
    payload TEXT,
    first_attempt_at INTEGER,
    attempts INTEGER NOT NULL DEFAULT 0,
    provider_ids TEXT,
    accepted_at INTEGER,
    error TEXT,
    PRIMARY KEY (campaign_id, batch_number)
);
CREATE INDEX idx_email_batches_pending ON email_campaign_batches(campaign_id, status, batch_number);

-- Conservative application budgets leave room for registrations and admin activity.
CREATE TABLE email_campaign_daily_budget (
    day TEXT PRIMARY KEY NOT NULL,
    recipients_created INTEGER NOT NULL DEFAULT 0 CHECK (recipients_created <= 10000),
    emails_reserved INTEGER NOT NULL DEFAULT 0 CHECK (emails_reserved <= 5000)
);

-- Administrator enters remaining Resend quota. Reservations are made before sending,
-- never refunded for ambiguous delivery, and never charged twice for a retry.
CREATE TABLE email_campaign_allowance (
    id INTEGER PRIMARY KEY CHECK (id=1),
    configured INTEGER NOT NULL CHECK (configured BETWEEN 0 AND 50000),
    remaining INTEGER NOT NULL CHECK (remaining BETWEEN 0 AND 50000),
    valid_until INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    updated_by INTEGER NOT NULL
);
