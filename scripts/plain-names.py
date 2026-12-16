#!/usr/bin/env python3
"""
Decide which one-word threat names are rare enough in English to look for in headlines.

News headlines are matched against the names and other names of ATT&CK groups,
software and campaigns, MISP threat actors and RansomLook groups. A name such as
"Play", "Chaos" or "Castle" is also an everyday word, so a headline using it says
nothing about the group. This script reads the bundled samples, takes every name
that is one plain word (letters only, in any alphabet, no capital inside the word), and sorts each
into "rare" or "common" by how often the word appears in English, using the
wordfreq word lists. Only rare words are looked for. A one-word name in neither
list (for example from a later ATT&CK release) is not looked for until this script
is run again.

Names with a digit, a hyphen or a capital inside the word (APT28, UAT-10147,
LockBit) and names of two or more words are not decided here: they are distinctive
by form. No wordfreq data is bundled: only the names, which come from the samples.

Run from the repository root (wordfreq is needed only here, not by the app):

    python3 -m venv /tmp/wf && /tmp/wf/bin/pip install wordfreq
    /tmp/wf/bin/python scripts/plain-names.py
"""
import gzip
import json
import re
from datetime import date, timezone, datetime
from importlib.metadata import version

from wordfreq import zipf_frequency

# A Zipf frequency of 2.5 is about 3 uses per 10 million words. "Patchwork" (3.1) and
# "Havoc" (3.5) are common by this test and are left out; "Qilin" (1.4) and "Sandworm"
# (1.5) are rare and kept. Losing a true name is better than linking a headline wrongly.
THRESHOLD = 2.5
SAMPLES = 'packages/sources/samples'
OUT = 'packages/analysis/src/gazetteer/plain-names.json'
PLAIN = re.compile(r'[^\W\d_]{4,}')


def camel(n):
    """A capital straight after a small letter, as in LockBit: distinctive by form."""
    return any(a.islower() and b.isupper() for a, b in zip(n, n[1:]))


def names():
    out = set()
    attack = json.load(gzip.open(f'{SAMPLES}/mitre-attack/enterprise-attack.json.gz'))
    for o in attack['objects']:
        if o['type'] in ('intrusion-set', 'malware', 'tool', 'campaign') and not o.get('revoked'):
            out.add(o['name'])
            out.update(o.get('aliases') or [])
            out.update(o.get('x_mitre_aliases') or [])
    misp = json.load(gzip.open(f'{SAMPLES}/misp-galaxy/threat-actor.json.gz'))
    for v in misp['values']:
        out.add(v['value'])
        out.update((v.get('meta') or {}).get('synonyms') or [])
    # RansomLook keys its groups in lower case; headlines write them capitalised.
    for c in json.load(open(f'{SAMPLES}/ransomlook/last-7-days.json')):
        out.add(c['group_name'][:1].upper() + c['group_name'][1:])
    return out


def main():
    words = sorted({n.lower() for n in names() if PLAIN.fullmatch(n) and not camel(n)})
    rare = [w for w in words if zipf_frequency(w, 'en') < THRESHOLD]
    common = [w for w in words if zipf_frequency(w, 'en') >= THRESHOLD]
    doc = {
        'about': 'One-word threat names, lower-cased, sorted by how common the word is in English. Only "rare" words are looked for in headlines. Written by scripts/plain-names.py; do not edit by hand.',
        'method': f'wordfreq zipf_frequency(word, "en") below {THRESHOLD} is rare.',
        'wordfreq': version('wordfreq'),
        'threshold': THRESHOLD,
        'written': datetime.now(timezone.utc).strftime('%Y-%m-%d'),
        'rare': rare,
        'common': common,
    }
    with open(OUT, 'w') as f:
        json.dump(doc, f, indent=0, ensure_ascii=False)
        f.write('\n')
    print(f'{len(rare)} rare, {len(common)} common -> {OUT}')


if __name__ == '__main__':
    main()
