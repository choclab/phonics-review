"""Write compact copies of the three JSON datasets to a new directory."""
import json
from pathlib import Path
import sys

if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('Usage: python3 tools/export_utf8.py NEW_DIRECTORY')
    target = Path(sys.argv[1])
    source = Path(__file__).resolve().parents[1] / 'data'
    target.mkdir(exist_ok=False)
    for name in ('graphemes.json', 'words.json', 'sentences.json'):
        raw = (source / name).read_bytes()
        records = json.loads(raw)
        compact = json.dumps(records, ensure_ascii=False, separators=(',', ':')).encode()
        if json.loads(compact) != records:
            raise ValueError(f'Conversion failed for {name}')
        (target / name).write_bytes(compact)
        print(f'{name} {len(raw):,} → {len(compact):,} bytes')
