"""
Independent pass predictions for the orbit package's pass finder.

Uses Skyfield, whose SGP4 is the python-sgp4 port of Vallado's C++ code and
whose frames are its own, so nothing is shared with satellite.js. Reads the
bundled CelesTrak samples and writes passes.skyfield.json beside this file.

Run from the repository root:
  pip install skyfield
  python -I packages/orbit/test/independent/skyfield_passes.py
"""
import json
import pathlib
import sys

import skyfield
from skyfield.api import EarthSatellite, load, wgs84

ROOT = pathlib.Path(__file__).resolve().parents[4]
SAMPLES = ROOT / 'packages' / 'sources' / 'samples' / 'celestrak-gp'
OUT = pathlib.Path(__file__).with_name('passes.skyfield.json')

# The satellites the pass planner covers that orbit low enough to pass.
NORAD = [25544, 27607, 44909, 39444, 43017, 57166, 59051]
# A public reference site, not anyone's location: the Royal Observatory, Greenwich.
SITE = {'latDeg': 51.4779, 'lonDeg': -0.0015, 'heightKm': 0.046}
START = '2026-12-11T19:00:00Z'
HOURS = 24

ts = load.timescale(builtin=True)
records = {}
for group in ('amateur', 'weather'):
    for r in json.loads((SAMPLES / f'{group}.json').read_text()):
        records.setdefault(r['NORAD_CAT_ID'], r)

topos = wgs84.latlon(SITE['latDeg'], SITE['lonDeg'], elevation_m=SITE['heightKm'] * 1000)
t0 = ts.utc(2026, 12, 11, 19, 0, 0)
t1 = ts.utc(2026, 12, 11, 19 + HOURS, 0, 0)

passes = []
for norad in NORAD:
    fields = {k: str(v) for k, v in records[norad].items()}
    sat = EarthSatellite.from_omm(ts, fields)
    times, events = sat.find_events(topos, t0, t1, altitude_degrees=0.0)
    current = {}
    for t, e in zip(times, events):
        alt, az, dist = (sat - topos).at(t).altaz()
        point = {'t': t.utc_iso(places=3), 'azimuthDeg': az.degrees, 'elevationDeg': alt.degrees, 'rangeKm': dist.km}
        key = ('rise', 'peak', 'set')[e]
        if key == 'rise':
            current = {'rise': point}
        elif key == 'peak':
            current['peak'] = point
        else:
            current['set'] = point
            if 'rise' in current and 'peak' in current:
                passes.append({'noradId': norad, **current})
            current = {}

OUT.write_text(json.dumps({
    'tool': f'Skyfield {skyfield.__version__}, python-sgp4, builtin timescale',
    'python': sys.version.split()[0],
    'site': SITE,
    'start': START,
    'hours': HOURS,
    'horizonDeg': 0,
    'passes': passes,
}, indent=1) + '\n')
print(f'{len(passes)} passes written to {OUT.relative_to(ROOT)}')
