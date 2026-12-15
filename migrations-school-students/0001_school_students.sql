-- Apply only to SCHOOL_STUDENTS_DB. School numbers come from mentor_schools.
CREATE TABLE schools (
    school_id INTEGER PRIMARY KEY CHECK (school_id BETWEEN 10000 AND 19999),
    name TEXT NOT NULL,
    state TEXT NOT NULL,
    district TEXT NOT NULL,
    place TEXT NOT NULL
) STRICT;

CREATE TABLE school_imports (
    school_id INTEGER NOT NULL REFERENCES schools(school_id),
    roster_hash TEXT NOT NULL CHECK (length(roster_hash) = 64),
    row_count INTEGER NOT NULL CHECK (row_count BETWEEN 1 AND 99999),
    imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (school_id, roster_hash)
) STRICT;

CREATE TABLE school_students (
    school_id INTEGER NOT NULL,
    student_no INTEGER NOT NULL CHECK (student_no BETWEEN 1 AND 99999),
    registration_no TEXT NOT NULL UNIQUE CHECK (
        registration_no = printf('%05d%05d', school_id, student_no)
    ),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    email TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(email)) > 0),
    participant_group TEXT CHECK (participant_group IN ('sub_junior','junior','senior','youth_adult')),
    age INTEGER CHECK (age BETWEEN 3 AND 120),
    gender TEXT,
    phone TEXT,
    whatsapp TEXT,
    source_batch TEXT,
    roster_hash TEXT NOT NULL,
    source_row INTEGER NOT NULL CHECK (source_row > 0),
    review_reason TEXT,
    login_digest TEXT UNIQUE,
    PRIMARY KEY (school_id, student_no),
    FOREIGN KEY (school_id, roster_hash) REFERENCES school_imports (school_id, roster_hash),
    UNIQUE (school_id, roster_hash, source_row),
    CHECK ((review_reason IS NOT NULL AND login_digest IS NULL)
        OR (review_reason IS NULL AND participant_group IS NOT NULL
            AND login_digest IS NOT NULL AND length(login_digest) = 64
            AND login_digest NOT GLOB '*[^0-9a-f]*'))
) STRICT;
