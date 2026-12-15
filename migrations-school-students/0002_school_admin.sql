-- Keep the verified import intact. Each correction records who made it.
CREATE TABLE school_student_corrections (
    registration_no TEXT NOT NULL REFERENCES school_students(registration_no),
    revision INTEGER NOT NULL CHECK (revision > 0),
    admin_id INTEGER NOT NULL,
    corrected_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    participant_group TEXT NOT NULL CHECK (participant_group IN ('sub_junior','junior','senior','youth_adult')),
    age INTEGER CHECK (age BETWEEN 3 AND 120),
    gender TEXT,
    phone TEXT,
    whatsapp TEXT,
    PRIMARY KEY (registration_no, revision)
) STRICT;

CREATE VIEW school_roster AS
SELECT s.school_id, s.student_no, s.registration_no, s.email, s.source_batch, s.source_row,
       s.review_reason, s.login_digest IS NOT NULL AS login_issued,
       COALESCE(c.revision, 0) AS revision, c.corrected_at,
       COALESCE(c.name, s.name) AS name,
       COALESCE(c.participant_group, s.participant_group) AS participant_group,
       CASE WHEN c.revision IS NULL THEN s.age ELSE c.age END AS age,
       CASE WHEN c.revision IS NULL THEN s.gender ELSE c.gender END AS gender,
       CASE WHEN c.revision IS NULL THEN s.phone ELSE c.phone END AS phone,
       CASE WHEN c.revision IS NULL THEN s.whatsapp ELSE c.whatsapp END AS whatsapp
FROM school_students s
LEFT JOIN school_student_corrections c ON c.registration_no = s.registration_no
   AND c.revision = (SELECT MAX(v.revision) FROM school_student_corrections v
                     WHERE v.registration_no = s.registration_no);
