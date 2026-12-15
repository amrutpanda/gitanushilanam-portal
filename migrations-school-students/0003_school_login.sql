-- Apply only to SCHOOL_STUDENTS_DB. The original roster stays unchanged.
CREATE TABLE school_student_sessions (
    session_hash TEXT PRIMARY KEY CHECK (length(session_hash) = 64),
    registration_no TEXT NOT NULL REFERENCES school_students(registration_no) ON DELETE CASCADE,
    email TEXT NOT NULL COLLATE NOCASE,
    login_digest TEXT NOT NULL CHECK (length(login_digest) = 64),
    expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX school_session_expiry ON school_student_sessions(expires_at);
CREATE INDEX school_session_student ON school_student_sessions(registration_no);

CREATE TABLE school_login_failures (
    attempt_key TEXT PRIMARY KEY,
    attempts INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX school_failure_expiry ON school_login_failures(expires_at);
