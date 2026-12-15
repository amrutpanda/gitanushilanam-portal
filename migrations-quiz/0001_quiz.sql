-- QUIZ_DB only. Published papers are immutable. Issue a new exam ID for a new paper.
CREATE TABLE quiz_papers (
    exam TEXT NOT NULL,
    language TEXT NOT NULL CHECK (language IN ('en','hi')),
    questions TEXT NOT NULL CHECK (json_valid(questions)),
    answer_key TEXT NOT NULL CHECK (json_valid(answer_key)),
    PRIMARY KEY (exam, language)
) STRICT;

CREATE TABLE quiz_attempts (
    id TEXT PRIMARY KEY,
    exam TEXT NOT NULL,
    language TEXT NOT NULL,
    participant TEXT NOT NULL,
    attempt_no INTEGER NOT NULL CHECK (attempt_no > 0),
    started_at INTEGER NOT NULL,
    deadline INTEGER NOT NULL,
    answers TEXT NOT NULL CHECK (json_valid(answers)),
    position INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL,
    saved_at INTEGER,
    submitted_at INTEGER,
    score INTEGER NOT NULL DEFAULT 0,
    answered INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (exam, language) REFERENCES quiz_papers(exam, language),
    UNIQUE (exam, participant, attempt_no)
) STRICT;

CREATE UNIQUE INDEX quiz_open_attempt ON quiz_attempts(exam, participant) WHERE submitted_at IS NULL;
CREATE INDEX quiz_expiry ON quiz_attempts(exam, deadline) WHERE submitted_at IS NULL;
