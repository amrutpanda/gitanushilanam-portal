"""Validate prepared bilingual banks and build private, immutable official-exam SQL.

No network, database writes, or deployment. Output is under .wrangler by default.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sqlite3

ROOT = Path(__file__).resolve().parents[1]
GROUPS = {'Junior': 'junior', 'Senior': 'senior', 'Youth_Adult': 'youth_adult'}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def items(text, labels='12345678'):
    # Labels must start a line or follow whitespace, never a verse's decimal point.
    found = list(re.finditer(r'(?:^|\s)([' + labels + r'])\.\s+', text))
    result = [text[m.end():found[i + 1].start() if i + 1 < len(found) else len(text)].strip()
              for i, m in enumerate(found)]
    require(result and all(result), 'Missing tile labels: ' + text)
    require([m[1] for m in found] == list(labels[:len(result)]), 'Non-sequential tile labels')
    return result


def convert(question, key):
    languages = {}
    answers = []
    for lang, source in question['languages'].items():
        options = source['options']
        letters = key['correctOptionIds']
        require(all(letter in [o['id'] for o in options] for letter in letters), 'Missing answer option')
        chosen = [o['text'] for o in options if o['id'] in letters]
        stem = source['question']
        kind = question['type']
        if kind in ('Match', 'Arrange'):
            require(len(chosen) == 1, 'Tile conversion requires one source key')
            if kind == 'Arrange':
                tiles = items(stem[stem.index('\n') + 1:])
                answer = [int(n) for n in re.findall(r'\d+', chosen[0])]
                require(sorted(answer) == list(range(1, len(tiles) + 1)), 'Invalid sequence key')
                content = {'text': stem.split('\n')[0], 'kind': 'sequence', 'tiles': tiles}
            elif question['id'].startswith('YA-'):
                lines = stem.split('\n')
                require(len(lines) == 3, 'Unexpected matching columns')
                terms, tiles = items(lines[1], 'PQRS'), items(lines[2], '1234')
                pairs = re.findall(r'([PQRS])\s*-\s*([1-4])', chosen[0])
                require([p[0] for p in pairs] == list('PQRS'), 'Invalid matching key')
                answer = [int(p[1]) for p in pairs]
                content = {'text': lines[0], 'kind': 'match', 'terms': terms, 'tiles': tiles}
            else:
                terms = items(stem[stem.index('\n') + 1:], '1234')
                pairs = re.split(r'(?:^|,\s*)[1-4]\s*-\s*', chosen[0])[1:]
                require(len(pairs) == len(terms) == 4 and all(pairs), 'Invalid meanings')
                # Meanings are private canonical positions; API shuffles them and omits this mapping.
                content = {'text': stem.split('\n')[0], 'kind': 'match', 'terms': terms, 'tiles': pairs}
                answer = [1, 2, 3, 4]
            require(2 <= len(content['tiles']) <= 15, 'Unsupported tile count')
            require(len(set(content['tiles'])) == len(content['tiles']), 'Duplicate tile text')
            require(sorted(answer) == list(range(1, len(content['tiles']) + 1)), 'Invalid tile mapping')
        else:
            require(2 <= len(options) <= 8, 'Unsupported choice count')
            require(kind == 'MCQ-M' or len(letters) == 1, 'Single answer has multiple keys')
            content = {'text': stem, 'options': [o['text'] for o in options], 'multiple': kind == 'MCQ-M'}
            answer = sum(1 << next(i for i, o in enumerate(options) if o['id'] == letter) for letter in letters)
        languages[lang] = content
        answers.append(answer)
    require(set(languages) == {'en', 'hi'} and answers[0] == answers[1], 'Bilingual key mismatch')
    require(len(languages['en'].get('tiles', languages['en'].get('options'))) ==
            len(languages['hi'].get('tiles', languages['hi'].get('options'))), 'Bilingual option mismatch')
    return languages, answers[0]


def banks():
    result = []
    for filename, category in GROUPS.items():
        prefix = ROOT / 'exam_questions/prepared' / ('Gitanushilanam_2026_' + filename)
        bank = json.loads(Path(str(prefix) + '_Bilingual_Questions.json').read_text())
        keys = json.loads(Path(str(prefix) + '_Answer_Keys.json').read_text())
        require(bank['bankVersion'] == keys['bankVersion'] and bank['sourceHashes'] == keys['sourceHashes'], 'Source version mismatch')
        keymap = {a['questionId']: a for a in keys['answers']}
        require(len(keymap) == len(bank['questions']) == len(keys['answers']) == bank['questionCount'], 'Missing/duplicate keys')
        require(len({q['id'] for q in bank['questions']}) == bank['questionCount'], 'Duplicate question ID')
        rows = []
        for number, q in enumerate(bank['questions'], 1):
            content, answer = convert(q, keymap[q['id']])
            rows.append({'id': number, 'source_id': q['id'], 'type': q['type'], 'difficulty': q['selectionDifficulty'],
                         'lesson': q['lesson'], 'case_study': int(q['caseStudy']), 'parent_id': q['caseStudyParentId'],
                         'content': content, 'answer': answer})
        for row in rows:
            require(not row['parent_id'] or row['parent_id'] in keymap, 'Orphan case study')
        version = 'tiles-v1-' + hashlib.sha256(json.dumps(rows, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:24]
        result.append({'category': category, 'version': version, 'source_version': bank['bankVersion'], 'questions': rows})
    return result


def build(output):
    prepared = banks()
    db = sqlite3.connect(':memory:')
    db.executescript((ROOT / 'migrations-quiz/0003_official_exams.sql').read_text())
    for bank in prepared:
        db.execute('INSERT INTO official_banks VALUES (?,?,?,?)',
                   (bank['version'], bank['category'], len(bank['questions']), bank['source_version']))
        for row in bank['questions']:
            db.execute('INSERT INTO official_questions VALUES (?,?,?,?,?,?,?,?,?)',
                       (bank['version'], *[row[k] for k in ('id', 'source_id', 'type', 'difficulty', 'lesson', 'case_study', 'parent_id')],
                        json.dumps(row['content'], ensure_ascii=False)))
            db.execute('INSERT INTO official_answer_keys VALUES (?,?,?)',
                       (bank['version'], row['id'], json.dumps(row['answer'])))
    output.mkdir(parents=True, exist_ok=True)
    sql = '\n'.join(line.replace('INSERT INTO', 'INSERT OR IGNORE INTO', 1)
                    for line in db.iterdump() if line.startswith('INSERT INTO'))
    # Foreign keys require banks, then questions, then keys (iterdump is alphabetic).
    lines = sql.splitlines()
    sql = '\n'.join(line for table in ('official_banks', 'official_questions', 'official_answer_keys')
                    for line in lines if line.startswith('INSERT OR IGNORE INTO "' + table + '"'))
    (output / 'banks.sql').write_text(sql)
    (output / 'banks.json').write_text(json.dumps(prepared, ensure_ascii=False))
    print('Validated bilingual interactive banks: ' + ', '.join(f"{b['category']}={len(b['questions'])}" for b in prepared))
    return prepared


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / '.wrangler/exam-preview-seed')
    build(parser.parse_args().output)
