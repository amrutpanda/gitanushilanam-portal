-- Additive: practice tables and demo-v2 cleanup remain unchanged.
CREATE TABLE official_exams (
    id TEXT PRIMARY KEY,
    competition TEXT NOT NULL CHECK (competition IN ('bhagavad_gita_quiz','treasure_hunt')),
    title TEXT NOT NULL,
    opens_at INTEGER NOT NULL,
    closes_at INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL CHECK (duration_ms > 0),
    step_ms INTEGER NOT NULL CHECK (step_ms > 0),
    delivery_ms INTEGER NOT NULL DEFAULT 5000 CHECK (delivery_ms BETWEEN 0 AND 30000),
    enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
    results_published INTEGER NOT NULL DEFAULT 0 CHECK (results_published IN (0,1))
) STRICT;
CREATE TABLE official_banks (
    version TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    question_count INTEGER NOT NULL,
    source_version TEXT NOT NULL
) STRICT;
CREATE TABLE official_exam_banks (
    exam TEXT NOT NULL REFERENCES official_exams(id),
    category TEXT NOT NULL,
    bank_version TEXT NOT NULL REFERENCES official_banks(version),
    PRIMARY KEY (exam,category)
) STRICT;
CREATE TABLE official_questions (
    bank_version TEXT NOT NULL REFERENCES official_banks(version),
    id INTEGER NOT NULL CHECK (id BETWEEN 1 AND 65535),
    source_id TEXT NOT NULL,
    type TEXT NOT NULL,
    difficulty TEXT NOT NULL,
    lesson TEXT NOT NULL,
    case_study INTEGER NOT NULL,
    parent_id TEXT,
    content TEXT NOT NULL CHECK (json_valid(content)),
    PRIMARY KEY (bank_version,id),
    UNIQUE (bank_version,source_id)
) STRICT;
CREATE TABLE official_answer_keys (
    bank_version TEXT NOT NULL,
    question_id INTEGER NOT NULL,
    answer TEXT NOT NULL CHECK (json_valid(answer)),
    PRIMARY KEY (bank_version,question_id),
    FOREIGN KEY (bank_version,question_id) REFERENCES official_questions(bank_version,id)
) STRICT;
CREATE TABLE official_attempts (
    id TEXT PRIMARY KEY,
    exam TEXT NOT NULL REFERENCES official_exams(id),
    participant TEXT NOT NULL,
    category TEXT NOT NULL,
    language TEXT NOT NULL CHECK (language IN ('en','hi')),
    bank_version TEXT NOT NULL REFERENCES official_banks(version),
    attempt_no INTEGER NOT NULL DEFAULT 1,
    session_hash TEXT NOT NULL,
    session_version INTEGER NOT NULL DEFAULT 1,
    revision INTEGER NOT NULL DEFAULT 0,
    started_at INTEGER NOT NULL,
    deadline INTEGER NOT NULL,
    step_ms INTEGER NOT NULL,
    delivery_ms INTEGER NOT NULL,
    assignment BLOB NOT NULL,
    responses BLOB NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL,
    saved_at INTEGER,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','submitted','incomplete')),
    submitted_at INTEGER,
    receipt TEXT,
    score INTEGER,
    answered INTEGER,
    UNIQUE (exam,participant)
) STRICT;
CREATE INDEX official_attempt_status ON official_attempts(exam,status,category);
CREATE INDEX official_attempt_expiry ON official_attempts(deadline) WHERE status='active';
CREATE TABLE official_results (
    attempt_id TEXT PRIMARY KEY REFERENCES official_attempts(id),
    exam TEXT NOT NULL,
    participant TEXT NOT NULL,
    category TEXT NOT NULL,
    score INTEGER NOT NULL,
    maximum INTEGER NOT NULL,
    evaluated_at INTEGER NOT NULL,
    UNIQUE (exam,participant)
) STRICT;
-- The result and receipt commit with the final response UPDATE in one SQLite statement.
CREATE TRIGGER official_submission_result AFTER UPDATE OF status ON official_attempts
WHEN NEW.status='submitted' AND OLD.status='active'
BEGIN
    INSERT INTO official_results VALUES (NEW.id,NEW.exam,NEW.participant,NEW.category,NEW.score,20,NEW.submitted_at);
END;
