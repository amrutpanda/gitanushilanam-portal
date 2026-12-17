"""Prepare four normal email/phone test registrations in local D1 only."""
import json
import os
from pathlib import Path
import secrets
import subprocess
from seed_exam_preview import ROOT, CONFIG, STATE, execute, wrangler

PRIVATE=ROOT/'review_accounts'
OUTPUT=ROOT/'.wrangler/exam-test-accounts'

def private_write(path,text):
    with os.fdopen(os.open(path,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600),'w') as file:
        file.write(text)
    path.chmod(0o600)

def main():
    PRIVATE.mkdir(exist_ok=True,mode=0o700);OUTPUT.mkdir(parents=True,exist_ok=True)
    manifest_path=PRIVATE/'test-registrations.json'
    if manifest_path.exists(): manifest=json.loads(manifest_path.read_text())
    else:
        manifest={'local_admin_token':secrets.token_hex(32),'accounts':[
            {'email':'exam-'+key+'@example.test','phone':'+91900000010'+str(i), 'category':group,'label':label}
            for i,(key,group,label) in enumerate([
                ('junior','junior','Junior'),('senior','senior','Senior'),('adult','youth_adult','Youth / Adult'),
                ('subjunior','sub_junior','Sub Junior (postponed)')],1)]}
    wrangler('d1','migrations','apply','QUIZ_DB')
    for i,account in enumerate(manifest['accounts'],1):
        # The existing localhost preview has no real registrations. Fixed IDs are local-only.
        account['local_registration_id']=900000+i
        account['phone']='+91900000010'+str(i)
    sql='\n'.join("INSERT OR IGNORE INTO registrations(id,name,email,phone,participant_group,registration_type,bhagavad_gita_quiz,shloka_recitation,animated_bg_video,treasure_hunt) VALUES (%d,'%s Test','%s','%s','%s','individual',1,0,0,1);" % (a['local_registration_id'],a['label'],a['email'],a['phone'],a['category']) for a in manifest['accounts'])
    sql+='\n'+'\n'.join("UPDATE registrations SET phone='%s' WHERE id=%d AND email='%s';" % (a['phone'],a['local_registration_id'],a['email']) for a in manifest['accounts'])
    path=OUTPUT/'local-registrations.sql';path.write_text(sql);execute('gitanushilanam_db',path)
    sql='\n'.join("INSERT OR IGNORE INTO official_test_participants VALUES('registration:%d','%s'); INSERT OR IGNORE INTO official_allowances(exam,participant,remaining_submissions) VALUES('main-quiz-r1','registration:%d',10);" % (a['local_registration_id'],a['label'],a['local_registration_id']) for a in manifest['accounts'])
    path=OUTPUT/'local-allowances.sql';path.write_text(sql);execute('QUIZ_DB',path)
    private_write(manifest_path,json.dumps(manifest,indent=2)+'\n')
    # Preserve unrelated local variables. Remove the retired reviewer administrator token.
    variables=ROOT/'dev/.dev.vars'
    lines=variables.read_text().splitlines() if variables.exists() else []
    lines=[line for line in lines if not line.startswith(('EXAM_REVIEW_LOCAL_ADMIN_TOKEN=','EXAM_LOCAL_ADMIN_TOKEN='))]
    lines.append('EXAM_LOCAL_ADMIN_TOKEN="'+manifest['local_admin_token']+'"')
    private_write(variables,'\n'.join(lines)+'\n')
    lines=['GITANUSHILANAM 2026 — TEST LOGIN DETAILS','',
        'Use the normal Main Quiz page. There is no separate reviewer page.',
        'Local link: http://127.0.0.1:5500/main-quiz.html',
        'Production link: not deployed yet. Local addresses work only on the organizer’s computer.','',
        'Choose +91 India in the country-code dropdown.',
        'These are synthetic test identities for exam login only. Do not use these phone numbers for calls, SMS or WhatsApp.','']
    for a in manifest['accounts']:
        lines.extend([a['label'],'Email: '+a['email'],'Phone: '+a['phone'][3:],'Country code: +91',''])
    lines.extend(['Each test account starts with 10 submissions; the remaining allowance is shown before Start.',
        'After a successful submission, log out and log in again to start another exam if allowance remains.',
        'Refresh resumes an active exam. A second tab cannot take ownership.',
        'Expired, unsubmitted attempts need organizer approval to reopen.',
        'Sub Junior remains postponed. Treasure Hunt displays Ready soon.',
        'Normal candidates default to one submission. Only the latest successful result counts;',
        'earlier submissions remain in private history. Test accounts are excluded from official summaries.',
        'Please send feedback with category, language, device/browser and a description or screenshot.',''])
    # A later local refresh must not overwrite the separately issued production handout.
    handout='Local_Test_Access.txt' if any(a.get('production_registration_id') for a in manifest['accounts']) else 'Reviewer_Access.txt'
    private_write(PRIVATE/handout,'\n'.join(lines))
    private_write(PRIVATE/'Organizer_Only.txt','LOCAL COMPETITION MANAGEMENT — ORGANIZER ONLY\n\nhttp://127.0.0.1:5500/admin-competitions.html\nLocal administrator token: '+manifest['local_admin_token']+'\n\nProduction uses the existing Super Admin login, never this token.\nLocal test registration IDs must not be used for a production import. Resolve newly inserted production IDs before marking them as tests and assigning allowances.\n')
    print('Four normal local test registrations prepared. Private handout updated; no production changes.')

if __name__=='__main__': main()
