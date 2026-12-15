-- Keep one counter per participant and exam. Only open sessions have a separate row.
CREATE TABLE quiz_attempt_counts (
    exam TEXT NOT NULL,
    participant TEXT NOT NULL,
    attempt_no INTEGER NOT NULL CHECK (attempt_no > 0),
    PRIMARY KEY (exam, participant)
) STRICT;
INSERT INTO quiz_attempt_counts
    SELECT exam, participant, MAX(attempt_no) FROM quiz_attempts GROUP BY exam, participant;
DELETE FROM quiz_attempts WHERE submitted_at IS NOT NULL;
DROP INDEX quiz_open_attempt;
DROP INDEX quiz_expiry;
ALTER TABLE quiz_attempts DROP COLUMN score;
ALTER TABLE quiz_attempts DROP COLUMN answered;
ALTER TABLE quiz_attempts DROP COLUMN submitted_at;
ALTER TABLE quiz_attempts DROP COLUMN answers;
ALTER TABLE quiz_attempts DROP COLUMN saved_at;
ALTER TABLE quiz_attempts DROP COLUMN position;
ALTER TABLE quiz_attempts DROP COLUMN next_at;
CREATE UNIQUE INDEX quiz_open_attempt ON quiz_attempts(exam, participant);
CREATE INDEX quiz_expiry ON quiz_attempts(exam, deadline);

-- Resuming or retrying an existing session does not increment its counter.
CREATE TRIGGER quiz_count_starts AFTER INSERT ON quiz_attempts
BEGIN
    INSERT INTO quiz_attempt_counts (exam, participant, attempt_no)
    VALUES (NEW.exam, NEW.participant, NEW.attempt_no)
    ON CONFLICT (exam, participant) DO UPDATE SET attempt_no = excluded.attempt_no;
END;
