-- One current session, durable submission history, and one latest result per exam/person.
CREATE TABLE official_allowances (
    exam TEXT NOT NULL REFERENCES official_exams(id),
    participant TEXT NOT NULL,
    remaining_submissions INTEGER NOT NULL DEFAULT 1 CHECK(remaining_submissions BETWEEN 0 AND 1000),
    reopen_incomplete INTEGER NOT NULL DEFAULT 0 CHECK(reopen_incomplete IN (0,1)),
    version INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(exam,participant)
) STRICT;
INSERT INTO official_allowances(exam,participant,remaining_submissions)
SELECT exam,participant,CASE WHEN status='submitted' THEN 0 ELSE 1 END FROM official_attempts;
CREATE TABLE official_test_participants (
    participant TEXT PRIMARY KEY,
    label TEXT NOT NULL
) STRICT;
CREATE TABLE official_attempt_history (
    id TEXT PRIMARY KEY,
    exam TEXT NOT NULL,
    participant TEXT NOT NULL,
    attempt_no INTEGER NOT NULL,
    category TEXT NOT NULL,
    language TEXT NOT NULL,
    bank_version TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    deadline INTEGER NOT NULL,
    submitted_at INTEGER,
    score INTEGER,
    answered INTEGER,
    assignment BLOB NOT NULL,
    responses BLOB NOT NULL,
    receipt TEXT,
    recorded_at INTEGER NOT NULL,
    UNIQUE(exam,participant,attempt_no)
) STRICT;
CREATE INDEX official_history_person ON official_attempt_history(participant,exam,attempt_no);
INSERT INTO official_attempt_history
SELECT id,exam,participant,attempt_no,category,language,bank_version,status,started_at,deadline,
    submitted_at,score,answered,assignment,responses,receipt,COALESCE(submitted_at,started_at)
FROM official_attempts WHERE status='submitted';
DROP TRIGGER official_submission_result;
ALTER TABLE official_results RENAME TO official_results_v1;
CREATE TABLE official_results (
    attempt_id TEXT PRIMARY KEY REFERENCES official_attempt_history(id),
    exam TEXT NOT NULL,
    participant TEXT NOT NULL,
    category TEXT NOT NULL,
    score INTEGER NOT NULL,
    maximum INTEGER NOT NULL,
    evaluated_at INTEGER NOT NULL,
    UNIQUE(exam,participant)
) STRICT;
INSERT INTO official_results SELECT * FROM official_results_v1;
DROP TABLE official_results_v1;
CREATE INDEX official_result_scores ON official_results(exam,category,score);
CREATE TRIGGER official_submission_allowance BEFORE UPDATE OF status ON official_attempts
WHEN NEW.status='submitted' AND OLD.status='active'
BEGIN
    SELECT CASE WHEN COALESCE((SELECT remaining_submissions FROM official_allowances
        WHERE exam=NEW.exam AND participant=NEW.participant),0)<1 THEN RAISE(ABORT,'submission_allowance_exhausted') END;
END;
CREATE TRIGGER official_submission_result AFTER UPDATE OF status ON official_attempts
WHEN NEW.status='submitted' AND OLD.status='active'
BEGIN
    UPDATE official_allowances SET remaining_submissions=remaining_submissions-1,version=version+1
        WHERE exam=NEW.exam AND participant=NEW.participant;
    INSERT INTO official_attempt_history VALUES(NEW.id,NEW.exam,NEW.participant,NEW.attempt_no,NEW.category,
        NEW.language,NEW.bank_version,NEW.status,NEW.started_at,NEW.deadline,NEW.submitted_at,NEW.score,
        NEW.answered,NEW.assignment,NEW.responses,NEW.receipt,NEW.submitted_at);
    INSERT INTO official_results VALUES(NEW.id,NEW.exam,NEW.participant,NEW.category,NEW.score,20,NEW.submitted_at)
        ON CONFLICT(exam,participant) DO UPDATE SET attempt_id=excluded.attempt_id,category=excluded.category,
        score=excluded.score,maximum=excluded.maximum,evaluated_at=excluded.evaluated_at;
END;
CREATE TRIGGER official_archive_incomplete BEFORE UPDATE OF id ON official_attempts
WHEN OLD.status='incomplete' AND NEW.id<>OLD.id
BEGIN
    INSERT OR IGNORE INTO official_attempt_history VALUES(OLD.id,OLD.exam,OLD.participant,OLD.attempt_no,
        OLD.category,OLD.language,OLD.bank_version,OLD.status,OLD.started_at,OLD.deadline,OLD.submitted_at,
        OLD.score,OLD.answered,OLD.assignment,OLD.responses,OLD.receipt,NEW.started_at);
END;
