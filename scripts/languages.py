#!/usr/bin/env python3
"""
Write the languages spoken in each country, for reading Bluesky's post counts.

A post on Bluesky carries the language its app declared. To ask whether people
near an earthquake posted about it, the rule needs the languages spoken there.
This script reads Unicode CLDR's territory information (the npm package
cldr-core) and keeps, for each country, the languages with an official status
(official or de facto official) spoken by at least 10% of its people, and the
most spoken language in any case. Codes are reduced to the base language as
apps declare it: zh_Hant is zh, and CLDR's fil is Bluesky's tl. Nothing else
from CLDR is bundled.

Run from the repository root, with the package unpacked somewhere outside it:

    npm pack cldr-core@49.0.0 && tar xzf cldr-core-49.0.0.tgz -C /tmp/cldr
    python3 scripts/languages.py /tmp/cldr/package
"""
import json
import sys

ALIAS = {'fil': 'tl'}
MIN_SHARE = 10.0

root = sys.argv[1]
pkg = json.load(open(f'{root}/package.json'))
info = json.load(open(f'{root}/supplemental/territoryInfo.json'))['supplemental']['territoryInfo']
out = {}
for country, t in sorted(info.items()):
    if len(country) != 2 or not country.isalpha():
        continue
    langs = t.get('languagePopulation', {})
    if not langs:
        continue
    ranked = sorted(langs.items(), key=lambda kv: -float(kv[1].get('_populationPercent', 0)))
    keep = []
    for i, (code, v) in enumerate(ranked):
        share = float(v.get('_populationPercent', 0))
        official = v.get('_officialStatus') in ('official', 'de_facto_official')
        if i == 0 or (official and share >= MIN_SHARE):
            base = ALIAS.get(code.split('_')[0], code.split('_')[0])
            if base not in keep:
                keep.append(base)
    out[country] = keep
doc = {
    '_source': f"Unicode CLDR {pkg['version']}, supplemental/territoryInfo.json (npm cldr-core {pkg['version']}). Copyright © 1991-2025 Unicode, Inc. Unicode License v3: https://www.unicode.org/license.txt",
    '_rule': f'Per country: the most spoken language, and languages with official or de facto official status spoken by at least {MIN_SHARE:g}% of the people; base codes, fil written tl.',
    'languages': out,
}
with open('packages/analysis/src/gazetteer/languages.json', 'w') as f:
    json.dump(doc, f, ensure_ascii=False, indent=0, sort_keys=False)
    f.write('\n')
print(len(out), 'countries')
