/**
 * The map's time window: the last 24 hours, 7 days or 30 days, or
 * everything held. It ends now, or, when every source shows a stored
 * sample, at the newest data held, and says which.
 *
 * Each layer takes the window in its own terms (ApiMapLayerWindow): marks
 * by their own time, things that last by the time they lasted, and a layer
 * that is one day, hour, scan or list kept or left out whole by its data
 * time. A day fetched only on request (the aircraft archive, 3 to 4 GB) is
 * drawn a while longer, with its date, or the map would lose its fullest
 * picture a week after each fetch. A layer the window empties says so, and
 * how old its newest data is, rather than drawing nothing.
 */
import type { ApiMapLayer, ApiMapLayerWindow, ApiMapWindow, ApiMapWindowId } from '@tesserae/core';
import type { IntelReader } from './reader';

export const MAP_WINDOWS: { id: ApiMapWindowId; label: string; seconds: number | null }[] = [
  { id: '24h', label: '24 hours', seconds: 24 * 3600 },
  { id: '7d', label: '7 days', seconds: 7 * 24 * 3600 },
  { id: '30d', label: '30 days', seconds: 30 * 24 * 3600 },
  { id: 'all', label: 'all held', seconds: null },
];

export const DEFAULT_MAP_WINDOW: ApiMapWindowId = '7d';

/** How old the newest day of a layer fetched on request may be and still be drawn, dated, in a 7-day window. */
export const LATEST_KEEP_DAYS = 30;
/** The same for UCDP's monthly release: it comes some three weeks after its month ends, and the next a month later. */
export const VIOLENCE_KEEP_DAYS = 75;

/** How long a layer's newest data is still drawn, dated, and why it is behind. */
const latestOf = (id: ApiMapLayer['id']) =>
  id === 'violence'
    ? { days: VIOLENCE_KEEP_DAYS, what: 'newest month held, to', why: 'UCDP’s researchers publish a month at a time, some weeks behind' }
    : { days: LATEST_KEEP_DAYS, what: 'newest day held,', why: 'It is fetched only on request' };

export function isMapWindow(x: unknown): x is ApiMapWindowId {
  return MAP_WINDOWS.some((w) => w.id === x);
}

/**
 * The window for now. With every source showing a stored sample, it ends at
 * the newest data held, so a sample is not shown as weeks old; otherwise it
 * ends now, and old data falls out of it as it should.
 */
export function mapWindow(r: IntelReader, id: ApiMapWindowId, now: Date): ApiMapWindow {
  const w = MAP_WINDOWS.find((x) => x.id === id)!;
  const nowIso = now.toISOString();
  const held = r.sources().filter((s) => s.obtainedAt && s.mode !== 'none');
  const allSamples = held.length > 0 && held.every((s) => s.mode === 'sample');
  const newest = allSamples
    ? held
        .map((s) => s.dataTime)
        .filter((t): t is string => !!t && t <= nowIso)
        .sort()
        .at(-1)
    : undefined;
  const to = newest ?? nowIso;
  const from = w.seconds === null ? null : new Date(Date.parse(to) - w.seconds * 1000).toISOString();
  return { id, label: w.label, from, to, anchored: newest ? 'newest-held' : 'now' };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (iso: string) => {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
const counted = (n: number) => n.toLocaleString('en-GB');

/** The time a whole layer stands for: the newest data time among its sources, or when it was fetched where it states none. */
export function layerAsOf(l: Pick<ApiMapLayer, 'bases'>): string | null {
  return (
    l.bases
      .map((b) => b.dataTime ?? b.obtainedAt)
      .filter((t): t is string => !!t)
      .sort()
      .at(-1) ?? null
  );
}

const after = (t: string | null | undefined, from: string) => !!t && Date.parse(t) >= Date.parse(from);

/** A layer as the window shows it. With no start (everything held) only the count is added. */
export function windowLayer(l: ApiMapLayer, by: ApiMapLayerWindow['by'], w: ApiMapWindow): ApiMapLayer {
  // A country with a mark of its own adds up points already counted.
  const lands = l.countries.filter((c) => !c.mark).length;
  const held = l.points.length + l.areas.length + l.cells.length + lands;
  const newest =
    by === 'whole' || by === 'latest'
      ? layerAsOf(l)
      : ([...l.points.map((p) => p.until ?? p.time), ...l.areas.map((a) => a.until ?? a.time)]
          .filter((t): t is string => !!t)
          .sort()
          .at(-1) ?? null);
  const same = (note: string | null = null): ApiMapLayer => ({ ...l, window: { by, held, older: 0, newest, note } });
  if (l.state !== 'shown' || w.from === null || by === 'upcoming') return same();
  const from = w.from;
  const within = `the last ${w.label}`;

  if (by === 'whole' || by === 'latest') {
    const asOf = newest;
    if (!asOf || after(asOf, from)) return same();
    // Asked for the last 24 hours, only the last 24 hours will do.
    const keep = latestOf(l.id);
    if (by === 'latest' && w.id !== '24h' && Date.parse(w.to) - Date.parse(asOf) <= keep.days * 86_400_000) {
      const kept = same(`Its ${keep.what} ${day(asOf)}, is older than ${within}. ${keep.why}, so it is drawn all the same, with its date.`);
      return { ...kept, window: { ...kept.window!, dated: true } };
    }
    return {
      ...l,
      state: 'empty',
      points: [],
      areas: [],
      cells: [],
      countries: [],
      coverage: null,
      coverageLabel: null,
      image: null,
      window: { by, held, older: held, newest, note: `Its data, from ${day(asOf)}, is older than ${within}, so nothing is drawn. Choose a longer window to see it.` },
    };
  }

  // By item: a mark's own time. By period: a mark is kept while what it stands for lasted into the window.
  // What the brief raises is always kept: its pin stands on it, whatever its age.
  const keepPoint = (p: ApiMapLayer['points'][number]) => {
    if (!p.time || p.severity) return true;
    if (by === 'period' && p.until !== undefined) return p.until === null || after(p.until, from);
    return after(p.time, from);
  };
  const keepArea = (a: ApiMapLayer['areas'][number]) => {
    if (a.severity) return true;
    if (by === 'period') return a.until === null ? true : after(a.until, from);
    return !a.time || after(a.time, from);
  };
  const points = l.points.filter(keepPoint);
  const areas = l.areas.filter(keepArea);
  const older = held - points.length - areas.length - l.cells.length - lands;
  if (!older) return same();
  const shown = held - older;
  const note = shown
    ? `In ${within}: ${counted(shown)} of the ${counted(held)} held; ${counted(older)} ${older === 1 ? 'is' : 'are'} older and not drawn.`
    : `None of the ${counted(held)} held is from ${within}${newest ? `; the newest is from ${day(newest)}` : ''}. Choose a longer window to see them.`;
  return { ...l, state: shown ? 'shown' : 'empty', points, areas, window: { by, held, older, newest, note } };
}
