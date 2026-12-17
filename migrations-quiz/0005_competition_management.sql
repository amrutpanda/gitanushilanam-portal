CREATE TABLE competition_rounds (
    id TEXT PRIMARY KEY,competition TEXT NOT NULL,title TEXT NOT NULL,
    mode TEXT NOT NULL CHECK(mode IN ('online','manual','vendor','interview')),
    previous_round TEXT, published INTEGER NOT NULL DEFAULT 0, instructions TEXT NOT NULL DEFAULT ''
) STRICT;
INSERT INTO competition_rounds VALUES
('main-quiz-r1','bhagavad_gita_quiz','Quiz · Round 1','online',NULL,0,''),
('quiz-r2','bhagavad_gita_quiz','Quiz · Round 2','vendor','main-quiz-r1',0,''),
('quiz-final','bhagavad_gita_quiz','Quiz · Final interview','interview','quiz-r2',0,''),
('shloka-r1','shloka_recitation','Shloka · Round 1','manual',NULL,0,''),
('shloka-r2','shloka_recitation','Shloka · Round 2','manual','shloka-r1',0,''),
('shloka-final','shloka_recitation','Shloka · Final','manual','shloka-r2',0,''),
('reel-final','animated_bg_video','Gita Reel · Final','manual',NULL,0,''),
('treasure-hunt','treasure_hunt','Treasure Hunt','online',NULL,0,'');
CREATE TABLE competition_state(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,token TEXT);
INSERT INTO competition_state VALUES(1,0,NULL);
CREATE TABLE official_exam_settings(exam TEXT PRIMARY KEY REFERENCES official_exams(id),settings TEXT NOT NULL CHECK(json_valid(settings))) STRICT;
CREATE TABLE competition_offline_people (
    participant TEXT PRIMARY KEY,name TEXT NOT NULL,category TEXT NOT NULL,institution TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT '',city TEXT NOT NULL DEFAULT '',email TEXT NOT NULL DEFAULT '',phone TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE TABLE competition_scores (
    round TEXT NOT NULL REFERENCES competition_rounds(id),participant TEXT NOT NULL,category TEXT NOT NULL,
    attended INTEGER NOT NULL CHECK(attended IN (0,1)),score REAL,maximum REAL,
    method TEXT NOT NULL CHECK(method IN ('offline','manual','vendor','interview')),
    submission_revision INTEGER,link TEXT,notes TEXT NOT NULL DEFAULT '',version INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL,admin_id INTEGER NOT NULL,
    PRIMARY KEY(round,participant),
    CHECK((score IS NULL AND maximum IS NULL) OR (score>=0 AND maximum>0 AND score<=maximum AND attended=1))
) STRICT;
CREATE INDEX competition_score_distribution ON competition_scores(round,category,score);
CREATE TABLE competition_decisions (
    round TEXT NOT NULL,participant TEXT NOT NULL,category TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('manual','offline')),approved INTEGER NOT NULL CHECK(approved IN (0,1)),
    PRIMARY KEY(round,participant,kind)
) STRICT;
CREATE TABLE competition_resolutions(round TEXT NOT NULL,participant TEXT NOT NULL,source TEXT NOT NULL CHECK(source IN ('online','offline')),PRIMARY KEY(round,participant)) STRICT;
CREATE TABLE competition_cutoffs (
    round TEXT NOT NULL,category TEXT NOT NULL,threshold REAL NOT NULL,maximum REAL NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('draft','confirmed','published')),
    population_hash TEXT NOT NULL,selection TEXT NOT NULL CHECK(json_valid(selection)),
    updated_at INTEGER NOT NULL,PRIMARY KEY(round,category)
) STRICT;
CREATE TABLE competition_publications (
    id TEXT PRIMARY KEY,round TEXT NOT NULL,category TEXT NOT NULL,published_at INTEGER NOT NULL,
    threshold REAL NOT NULL,maximum REAL NOT NULL,population_hash TEXT NOT NULL,selection TEXT NOT NULL CHECK(json_valid(selection))
) STRICT;
CREATE INDEX competition_publication_scope ON competition_publications(round,category,published_at DESC);
CREATE TABLE competition_audit (
    id TEXT PRIMARY KEY,request_hash TEXT NOT NULL,admin_id INTEGER NOT NULL,action TEXT NOT NULL,
    round TEXT NOT NULL,participant TEXT,reason TEXT NOT NULL,before_json TEXT NOT NULL,after_json TEXT NOT NULL,created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX competition_audit_scope ON competition_audit(round,created_at DESC);
-- A participant submission invalidates any outstanding administrator impact preview.
CREATE TRIGGER competition_result_added AFTER INSERT ON official_results BEGIN UPDATE competition_state SET revision=revision+1 WHERE id=1; END;
CREATE TRIGGER competition_result_changed AFTER UPDATE ON official_results BEGIN UPDATE competition_state SET revision=revision+1 WHERE id=1; END;
CREATE TRIGGER competition_allowance_changed AFTER UPDATE ON official_allowances BEGIN UPDATE competition_state SET revision=revision+1 WHERE id=1; END;
