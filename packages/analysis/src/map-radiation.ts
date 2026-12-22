/**
 * Radiation on the map: every BfS station in Germany by its newest hourly
 * reading against its own usual level, with whether rain was near, judged
 * as the rule "Raised radiation" judges it. A station's own level is what
 * matters: natural levels differ from place to place, from 0.05 to 0.25
 * µSv/h, with the rock beneath and the height.
 */
import type { ApiMapPoint } from '@tesserae/core';
import type { OdlStation } from '@tesserae/sources';
import { RADIATION, RadiationHistory, hourIso, type HourVerdict, type OdlDayRecord, type RainDayRecord, type RainNear } from './fusion/radiation';
import type { BuiltLayer } from './map-built';
import { basisOf, type IntelReader } from './reader';
import { date, plural } from './text';

type Built = BuiltLayer;

const n = (v: number) => v.toLocaleString('en-GB');
const usv = (v: number) => `${v.toFixed(3)} µSv/h`;
const deg = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`;
const HOUR = 3_600_000;

/** BfS's status codes, in English. */
const STATUS: Record<number, string> = { 1: 'In operation', 2: 'Defective', 3: 'In test' };

const RAIN_WORDS: Record<RainNear, string> = {
  dry: `No rain within ${RADIATION.rainKm} km in the hour or the ${RADIATION.rainHoursBefore} before`,
  wet: `Rain within ${RADIATION.rainKm} km in the hour or the ${RADIATION.rainHoursBefore} before: rain raises readings for a few hours`,
  unknown: `Not known: some of the rain round it in the hour or the ${RADIATION.rainHoursBefore} before is not held`,
};

const VERDICT_WORDS: Record<HourVerdict, string> = {
  'no-usual': `Not judged: fewer than ${RADIATION.minUsualHours} hours with no rain near in the ${RADIATION.usualDays} days before`,
  normal: `Within its usual range (raised starts at ${RADIATION.factor} times usual and ${RADIATION.aboveUsv} µSv/h above it)`,
  raised: 'Raised, with no rain near',
  'raised-rain': 'Raised, with rain near: what rain does',
  'raised-unknown': 'Raised, with rain round it not known',
  'beyond-rain': `At least ${RADIATION.beyondRain} times usual: beyond what rain does`,
};

export function radiationNow(r: IntelReader): Built {
  const src = r.source('bfs-odl');
  const rows = (r.days?.('bfs-odl', 'day') ?? []) as OdlDayRecord[];
  const stations = (r.endpoint<OdlStation>('bfs-odl', 'stations')?.records ?? []).filter((x): x is OdlStation => !!x && typeof x === 'object' && 'kenn' in x);
  if (!src || !rows.length) {
    return {
      id: 'radiation',
      state: 'not-held',
      bases: [],
      summary: 'No radiation readings from Germany are held.',
      points: [],
      countries: [],
      steps: null,
      notes: ['Collect them with “pnpm capture bfs-odl day” and “pnpm capture bfs-odl stations”: one request each to BfS’s open data service. Rain comes with “pnpm capture dwd-rain day”.'],
    };
  }
  const rainRows = (r.days?.('dwd-rain', 'day') ?? []) as RainDayRecord[];
  const h = new RadiationHistory(stations, rows, rainRows);
  const latest = h.latest();
  const newestH = Math.max(...latest.map((x) => Date.parse(`${x.day}T00:00:00Z`) / HOUR + x.h));
  const newestEnd = hourIso(newestH + 1);
  const rainSrc = r.source('dwd-rain');
  const newestRow = rows.find((x) => x.day === h.days.at(-1))!;
  const bases = [basisOf(src, { dataTime: newestEnd, obtainedAt: newestRow.obtainedAt }), ...(rainSrc ? [basisOf(rainSrc)] : [])];
  const scan = h.scan();
  const inRule = new Set(scan.groups.flatMap((g) => g.stations.map((s) => s.id)));
  const points: ApiMapPoint[] = [];
  let unplaced = 0;
  let old = 0;
  const counts: Record<HourVerdict, number> = { 'no-usual': 0, normal: 0, raised: 0, 'raised-rain': 0, 'raised-unknown': 0, 'beyond-rain': 0 };
  for (const x of latest) {
    const st = x.station;
    if (!st) {
      unplaced++;
      continue;
    }
    const H = Date.parse(`${x.day}T00:00:00Z`) / HOUR + x.h;
    if (newestH - H >= 6) {
      old++;
      continue;
    }
    const j = h.judge(st.id, x.day, x.h, x.value);
    counts[j.verdict]++;
    const rain = j.rain ?? h.rainNear(st.id, H);
    const u = j.usual;
    const ratio = u ? x.value / u.value : null;
    const from = hourIso(H).slice(11, 16);
    const to = hourIso(H + 1).slice(11, 16);
    const facts = [
      { label: 'Reading', value: `${usv(x.value)}, ${from} to ${to} UTC on ${date(`${x.day}T00:00:00Z`)}` },
      { label: 'Usual level', value: u ? `${usv(u.value)}: the median of ${n(u.hours)} hours with no rain near, ${date(`${u.from}T00:00:00Z`)} to ${date(`${u.to}T00:00:00Z`)}` : `Not known: fewer than ${RADIATION.minUsualHours} hours with no rain near in the ${RADIATION.usualDays} days before` },
      ...(ratio !== null ? [{ label: 'Against usual', value: `${ratio.toFixed(2)} times` }] : []),
      { label: 'Rain round it', value: RAIN_WORDS[rain] },
      { label: 'Judged', value: inRule.has(st.id) ? 'Raised for 2 hours running: it starts the rule “Raised radiation”' : VERDICT_WORDS[j.verdict] },
      { label: 'Station', value: `${st.name}, BfS ${st.id}, key ${st.kenn}${st.heightM !== null ? `, ${n(st.heightM)} m above sea level` : ''}. ${STATUS[st.status] ?? st.statusText}. ODL-Info (odlinfo.bfs.de) shows BfS’s own graph of it` },
      { label: 'Place', value: `${deg(st.lat, 'N', 'S')}, ${deg(st.lon, 'E', 'W')}, rounded by BfS to about 1 km` },
    ];
    const raised = j.verdict !== 'normal' && j.verdict !== 'no-usual';
    points.push({
      id: `odl-${st.id}`,
      lat: st.lat,
      lon: st.lon,
      label: `${st.name} · ${usv(x.value)}`,
      detail: ratio === null ? 'usual level not known' : `${ratio.toFixed(2)} times usual${raised ? `, ${rain === 'wet' ? 'rain near' : rain === 'dry' ? 'no rain near' : 'rain not known'}` : ''}`,
      time: hourIso(H + 1),
      // Larger the further above its usual level: from 1 to 2 times. At or below usual, the smallest.
      size: ratio === null ? 0 : Math.max(0, Math.min(1, ratio - 1)),
      // The trefoil only where a reading is raised: over 1,500 stations at their usual level, it would alarm for nothing.
      symbol: raised ? 'radiation' : null,
      placed: 'point',
      severity: null,
      open: null,
      members: [],
      facts,
    });
  }
  const at = `${newestEnd.slice(11, 16)} UTC, ${date(newestEnd)}`;
  const raisedAll = counts.raised + counts['raised-rain'] + counts['raised-unknown'] + counts['beyond-rain'];
  const sample = newestRow.mode === 'sample';
  const notes = [
    'The Federal Office for Radiation Protection’s (BfS) network: about 1,700 probes a metre above ground across Germany, each giving the gamma dose rate every hour, about 35 minutes after the hour ends, partly unchecked. Only BfS’s own stations are read; the European exchange (EURDEP) served beside them may not be used without each provider’s agreement.',
    `A station’s usual level is the median of its readings over the ${RADIATION.usualDays} days before, in hours with no rain near. Natural levels differ from place to place (0.05 to 0.25 µSv/h), so each station is judged against its own.`,
    rainRows.length
      ? `Rain is the German weather service’s radar, adjusted to rain gauges (RADOLAN RW), held for ${plural(h.rainDays.length, 'day')} and kept as 5 km squares. Rain and snow wash radon’s decay products to the ground and raise readings for a few hours, up to about three times: “rain near” is ${RADIATION.rainTenths / 10} mm or more in an hour, within ${RADIATION.rainKm} km, in the hour of the reading or the ${RADIATION.rainHoursBefore} before.`
      : 'No rain from the German weather service’s radar is held, so no reading can be told apart from what rain does.',
    `Drawn: each station’s newest reading in the 6 hours to ${at}. ${old ? `${plural(old, 'station')} with no reading in those hours ${old === 1 ? 'is' : 'are'} not drawn. ` : ''}${unplaced ? `${plural(unplaced, 'station')} not in the list of stations held ${unplaced === 1 ? 'is' : 'are'} not drawn. ` : ''}Places are rounded by BfS to about 1 km.`,
    ...(sample ? ['These are the bundled samples: the readings of 9 to 18 December 2026, as BfS served them, and the rain of the same days.'] : []),
    'A station raised for 2 hours running with no rain near, or at 3 times its usual level, starts the fusion rule “Raised radiation”. Not raised in the brief.',
  ];
  const summary = `Hour ending ${at}: ${plural(points.length, 'station')}; ${raisedAll ? `${n(raisedAll)} at ${RADIATION.factor} times their usual level or more (${n(counts['raised-rain'])} with rain near${counts['raised-unknown'] ? `, ${n(counts['raised-unknown'])} with rain not known` : ''})` : `none at ${RADIATION.factor} times their usual level or more`}; ${inRule.size ? `${plural(inRule.size, 'station')} raised as the rule judges it` : 'none raised as the rule judges it'}.`;
  return {
    id: 'radiation',
    state: points.length ? 'shown' : 'empty',
    bases,
    summary,
    points: points.sort((a, b) => b.size - a.size || a.label.localeCompare(b.label)),
    countries: [],
    steps: null,
    notes,
  };
}
