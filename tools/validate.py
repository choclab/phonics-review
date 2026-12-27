"""Check FileMaker exports. Run with Python 3 from any directory."""
import json
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / 'data'


def load(name):
    rows = json.loads((DATA / (name + '.json')).read_bytes())
    if name == 'words' and isinstance(rows, dict):
        rows = rows['Words']
    if not isinstance(rows, list) or not rows:
        raise ValueError(f'{name} must contain a non-empty list')
    print(f'{len(rows)} {name}')
    return rows


def check():
    for name, required, key in [
        ('graphemes', 'grapheme word level sound_url label_url', None),
        ('sentences', 'Sentence SentenceID Level Difficulty', 'SentenceID'),
        ('words', 'Word WordID Level GraphemeCount Graphemes ImageURL WordAudioURL', 'WordID')
    ]:
        ids = set()
        for n, row in enumerate(load(name), 1):
            ref = row.get(key) or f'{name} row {n}'
            missing = [field for field in required.split() if not row.get(field)]
            if missing:
                yield f'{ref} missing {missing}'
                continue
            if key and ref in ids:
                yield f'{ref} duplicate ID'
            ids.add(ref)
            if name != 'words':
                continue
            boxes = sorted(row['Graphemes'], key=lambda g: int(g.get('Position', 0)))
            if len(boxes) != int(row['GraphemeCount']):
                yield f'{ref} inconsistent box count'
            parts = []
            for i, box in enumerate(boxes, 1):
                if int(box.get('Position', 0)) != i or not all(
                    box.get(field) for field in ('Grapheme', 'SoundURL', 'LabelURL')
                ):
                    yield f'{ref} check box {i}'
                parts.append(box.get('Grapheme') or '')
            for i, part in enumerate(parts):
                if part.lower().endswith('_e') and i + 1 < len(parts):
                    parts[i] = part[:-2]
                    parts[i+1] += 'e'
            spelling = ''.join(parts)
            if spelling.casefold() != row['Word'].casefold():
                yield f"{ref} {row['Word']} displays as {spelling}"


if __name__ == '__main__':
    issues = list(check())
    for issue in issues:
        print(issue)
    print(f'{len(issues)} findings for review')
    raise SystemExit(bool(issues))
