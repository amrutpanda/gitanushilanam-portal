"""Add synthetic Competition Management fixtures to the isolated localhost database only."""
import sqlite3
from pathlib import Path
from seed_exam_preview import ROOT, STATE, OUTPUT, execute, wrangler


def seed():
    OUTPUT.mkdir(parents=True,exist_ok=True)
    wrangler('d1','migrations','apply','QUIZ_DB')
    columns=set()
    for file in STATE.rglob('*.sqlite'):
        with sqlite3.connect(f'file:{file}?mode=ro',uri=True) as db:
            found=db.execute('PRAGMA table_info(registrations)').fetchall()
            if found: columns={row[1] for row in found};break
    if not columns: raise RuntimeError('Run seed_exam_preview.py first.')
    sql='\n'.join(f"ALTER TABLE registrations ADD COLUMN {name} TEXT DEFAULT '';" for name in ['institution_organization','state','city'] if name not in columns)
    # Reuse the production video table and history triggers, leaving the existing local login fixture alone.
    migration=(ROOT/'migrations/0011_competition_submissions.sql').read_text()
    with sqlite3.connect(f'file:{file}?mode=ro',uri=True) as db:
        has_videos=db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='competition_submissions'").fetchone()
    if not has_videos: sql+='\n'+migration[migration.index('-- A NULL link'):]
    for i,name in enumerate(['Shloka Preview','Reel Preview'],900101):
        sql+=f"\nINSERT OR IGNORE INTO registrations(id,name,email,phone,participant_group,registration_type,bhagavad_gita_quiz,shloka_recitation,animated_bg_video,treasure_hunt,institution_organization,state,city) VALUES({i},'{name}','video{i}@example.test','+91900000{i-900000:04d}','junior','individual',0,1,1,0,'Local Preview School','Odisha','Bhubaneswar');"
        for comp in ['shloka_recitation','animated_bg_video']:
            # Placeholder viewing link; no message is sent and no remote resource is accessed.
            sql+=f"\nINSERT OR IGNORE INTO competition_submissions VALUES({i},'{comp}','https://drive.google.com/file/d/local-preview-{i}-{comp}/view',1,'2026-12-18T00:00:00Z','2026-12-18T00:00:00Z','local-{i}-{comp}','local-fixture');"
    path=OUTPUT/'management-fixtures.sql';path.write_text(sql);execute('gitanushilanam_db',path)
    print('Local management fixtures ready. Video links are placeholders; production was not accessed.')

if __name__=='__main__':seed()
