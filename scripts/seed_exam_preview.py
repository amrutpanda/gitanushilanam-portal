"""Create an isolated local exam preview. Never accesses remote D1 or sends email."""
import argparse
import hashlib
import hmac
import json
import os
from pathlib import Path
import sqlite3
import subprocess
from prepare_official_exams import ROOT, build

OUTPUT=ROOT / '.wrangler/exam-preview-seed'
CONFIG=ROOT / 'dev/wrangler.exam.jsonc'
STATE=ROOT / '.wrangler/exam-preview'


def wrangler(*args):
    command=[str(ROOT/'node_modules/.bin/wrangler'),*args,'--config',str(CONFIG),'--local','--persist-to',str(STATE)]
    result=subprocess.run(command,cwd=ROOT,text=True,capture_output=True,
                          env={**os.environ,'WRANGLER_SEND_METRICS':'false','WRANGLER_LOG_PATH':str(OUTPUT/'wrangler.log')})
    if result.returncode:
        raise RuntimeError(result.stdout+'\n'+result.stderr)
    print('Local D1: '+' '.join(args[:4]))


def execute(binding,path):
    wrangler('d1','execute',binding,'--file',str(path))


def seed(reset=False):
    banks=build(OUTPUT)
    wrangler('d1','migrations','apply','QUIZ_DB')
    wrangler('d1','migrations','apply','SCHOOL_STUDENTS_DB')
    execute('QUIZ_DB',OUTPUT/'banks.sql')
    sql="""
CREATE TABLE IF NOT EXISTS registrations (id INTEGER PRIMARY KEY,name,email,phone,participant_group,
registration_type,bhagavad_gita_quiz,shloka_recitation,animated_bg_video,treasure_hunt);
CREATE TABLE IF NOT EXISTS participant_submission_sessions (session_hash TEXT PRIMARY KEY,registration_id,email,phone,expires_at);
"""
    for i,(name,group) in enumerate([('junior','junior'),('senior','senior'),('adult','youth_adult'),('subjunior','sub_junior')],1):
        sql+=f"INSERT OR IGNORE INTO registrations(id,name,email,phone,participant_group,registration_type,bhagavad_gita_quiz,shloka_recitation,animated_bg_video,treasure_hunt) VALUES ({i},'Preview {name.title()}','{name}@example.test','+919876543210','{group}','individual',1,0,0,1);\n"
    path=OUTPUT/'participants.sql';path.write_text(sql);execute('gitanushilanam_db',path)
    digest=hmac.new(bytes.fromhex('ab'*32),b'school-login-v1:1000000000000001',hashlib.sha256).hexdigest()
    path=OUTPUT/'schools.sql'
    path.write_text(f"""
INSERT OR IGNORE INTO schools VALUES (10001,'Preview School','Odisha','Khordha','Bhubaneswar');
INSERT OR IGNORE INTO school_imports (school_id,roster_hash,row_count) VALUES (10001,'{'f'*64}',1);
INSERT OR IGNORE INTO school_students(school_id,student_no,registration_no,name,email,participant_group,source_row,roster_hash,login_digest)
VALUES(10001,1,'1000100001','Preview School Student','school@example.test','senior',1,'{'f'*64}','{digest}');
""")
    execute('SCHOOL_STUDENTS_DB',path)
    # Deliberately long local window. Public dates are configured separately after review.
    sql="""
INSERT OR IGNORE INTO official_exams VALUES ('main-quiz-r1','bhagavad_gita_quiz','Main Quiz · Round 1',0,4102444800000,1200000,60000,5000,1,0);
UPDATE official_exams SET duration_ms=1200000,step_ms=60000 WHERE id='main-quiz-r1';
INSERT OR IGNORE INTO official_exams VALUES ('treasure-hunt','treasure_hunt','Treasure Hunt',0,4102444800000,600000,60000,5000,0,0);
"""
    db=sqlite3.connect(':memory:')
    db.execute('CREATE TABLE official_exam_banks(exam,category,bank_version)')
    db.executemany('INSERT INTO official_exam_banks VALUES (?,?,?)',[('main-quiz-r1',b['category'],b['version']) for b in banks])
    sql+='\n'.join(s.replace('INSERT INTO','INSERT OR IGNORE INTO',1) for s in db.iterdump() if s.startswith('INSERT INTO'))
    if reset:
        sql+='\nDELETE FROM official_results; DELETE FROM official_attempt_history; DELETE FROM official_attempts; DELETE FROM official_allowances;'
    path=OUTPUT/'configuration.sql';path.write_text(sql);execute('QUIZ_DB',path)
    print('Local preview ready. No production database or secrets were used.')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--reset-attempts',action='store_true',help='Erase only attempts/results in the isolated local preview database.')
    seed(parser.parse_args().reset_attempts)
