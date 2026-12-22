/**
 * The map's time window, on made-up layers: where it ends, and what each
 * kind of layer keeps. The real samples are checked in the server's map
 * test.
 */
import { describe, expect, it } from 'vitest';
import type { ApiMapArea, ApiMapLayer, ApiMapPoint, ApiMapWindow } from '@tesserae/core';
import { mapWindow, windowLayer } from '../src/map-window';
import type { IntelReader, SourceInfo } from '../src/reader';

const source = (id: string, mode: SourceInfo['mode'], dataTime: string | null): SourceInfo => ({
  id,
  name: id,
  provider: id,
  domains: ['geo'],
  evidenceKind: 'signals',
  licence: 'x',
  mode,
  dataTime,
  obtainedAt: dataTime ?? '2026-12-18T00:00:00Z',
  stale: false,
});
const reader = (sources: SourceInfo[]) => ({ sources: () => sources }) as unknown as IntelReader;
const now = new Date('2026-12-21T12:00:00Z');

describe('where the window ends', () => {
  it('ends at the newest data held when every source shows a stored sample, and never in the future', () => {
    const w = mapWindow(reader([source('a', 'sample', '2026-12-18T17:25:00Z'), source('b', 'sample', '2026-12-11T20:00:00Z'), source('c', 'sample', '2027-01-01T00:00:00Z')]), '7d', now);
    expect(w).toEqual({ id: '7d', label: '7 days', from: '2026-12-11T17:25:00.000Z', to: '2026-12-18T17:25:00Z', anchored: 'newest-held' });
  });

  it('ends now when any source is live, so old data falls out of it', () => {
    const w = mapWindow(reader([source('a', 'sample', '2026-12-18T17:25:00Z'), source('b', 'live', '2026-12-21T11:58:00Z')]), '24h', now);
    expect(w).toEqual({ id: '24h', label: '24 hours', from: '2026-12-20T12:00:00.000Z', to: '2026-12-21T12:00:00.000Z', anchored: 'now' });
  });

  it('has no start for everything held, and sources with nothing held do not count', () => {
    const none = { ...source('n', 'none', null), obtainedAt: null };
    expect(mapWindow(reader([source('a', 'sample', '2026-12-18T17:25:00Z'), none]), 'all', now)).toMatchObject({ from: null, to: '2026-12-18T17:25:00Z', anchored: 'newest-held' });
  });
});

const w7: ApiMapWindow = { id: '7d', label: '7 days', from: '2026-12-11T17:25:00Z', to: '2026-12-18T17:25:00Z', anchored: 'newest-held' };
const all: ApiMapWindow = { ...w7, id: 'all', label: 'all held', from: null };

const point = (id: string, time: string | null, extra: Partial<ApiMapPoint> = {}): ApiMapPoint => ({
  id,
  lat: 0,
  lon: 0,
  label: id,
  detail: null,
  time,
  size: 0.5,
  placed: 'point',
  severity: null,
  open: null,
  members: [],
  facts: [],
  ...extra,
});
const area = (id: string, time: string | null, until: string | null): ApiMapArea => ({
  id,
  sourceId: 's',
  label: id,
  detail: null,
  time,
  from: time,
  until,
  when: null,
  shape: 'area',
  geometry: { type: 'Polygon', coordinates: [] },
  drawn: 'published',
  words: '',
  facts: [],
  severity: null,
  open: null,
  url: null,
});
const layer = (l: Partial<ApiMapLayer>): ApiMapLayer => ({
  id: 'quakes',
  state: 'shown',
  bases: [],
  summary: '',
  points: [],
  areas: [],
  countries: [],
  cells: [],
  coverage: null,
  coverageLabel: null,
  steps: null,
  image: null,
  notes: [],
  ...l,
});

describe('what a layer keeps', () => {
  it('by item: each mark by its own time; what the brief raises is kept whatever its age', () => {
    const l = windowLayer(layer({ points: [point('new', '2026-12-15T00:00:00Z'), point('old', '2026-11-20T00:00:00Z'), point('raised', '2026-11-01T00:00:00Z', { severity: 'elevated' })] }), 'item', w7);
    expect(l.points.map((p) => p.id)).toEqual(['new', 'raised']);
    expect(l.window).toEqual({ by: 'item', held: 3, older: 1, newest: '2026-12-15T00:00:00Z', note: 'In the last 7 days: 2 of the 3 held; 1 is older and not drawn.' });
  });

  it('by item: a layer the window empties says so, with its newest time, rather than drawing nothing silently', () => {
    const l = windowLayer(layer({ points: [point('a', '2026-11-20T00:00:00Z'), point('b', '2026-12-11T19:02:00Z')] }), 'item', { ...w7, from: '2026-12-17T17:25:00Z', label: '24 hours' });
    expect(l.state).toBe('empty');
    expect(l.points).toEqual([]);
    expect(l.window!.note).toBe('None of the 2 held is from the last 24 hours; the newest is from 11 Dec 2026. Choose a longer window to see them.');
  });

  it('by period: something still going on is kept, and something that ended before the window is not', () => {
    const l = windowLayer(
      layer({
        points: [point('drought', '2022-09-21T00:00:00Z', { until: null }), point('flood', '2026-11-01T00:00:00Z', { until: '2026-12-12T00:00:00Z' }), point('storm', '2026-11-01T00:00:00Z', { until: '2026-11-10T00:00:00Z' })],
        areas: [area('tfr', '2015-10-08T00:00:00Z', null), area('launch', '2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z'), area('due', '2026-12-16T00:00:00Z', '2026-12-21T00:00:00Z')],
      }),
      'period',
      w7,
    );
    expect(l.points.map((p) => p.id)).toEqual(['drought', 'flood']);
    expect(l.areas.map((a) => a.id)).toEqual(['tfr', 'due']);
    expect(l.window).toMatchObject({ held: 6, older: 2 });
  });

  it('as a whole: one day or list is kept or left out by its data time, and says how old it is', () => {
    const cells = [{ id: 'c', boundary: [], lat: 0, lon: 0, step: 1, label: '', detail: null, facts: [], compare: null }];
    const basis = (dataTime: string) => [{ sourceId: 's', sourceName: 's', mode: 'sample' as const, dataTime, obtainedAt: dataTime, stale: false }];
    const kept = windowLayer(layer({ cells, bases: basis('2026-12-15T00:00:00Z') }), 'whole', w7);
    expect(kept.cells).toHaveLength(1);
    expect(kept.window).toEqual({ by: 'whole', held: 1, older: 0, newest: '2026-12-15T00:00:00Z', note: null });
    const out = windowLayer(layer({ cells, bases: basis('2026-10-31T00:00:00Z'), coverage: { type: 'Polygon', coordinates: [] } }), 'whole', w7);
    expect(out.state).toBe('empty');
    expect(out.cells).toEqual([]);
    expect(out.coverage).toBeNull();
    expect(out.window!.note).toBe('Its data, from 31 Oct 2026, is older than the last 7 days, so nothing is drawn. Choose a longer window to see it.');
  });

  it('newest day fetched on request: drawn with its date up to 30 days past the window, never when only 24 hours were asked for', () => {
    const cells = [{ id: 'c', boundary: [], lat: 0, lon: 0, step: 1, label: '', detail: null, facts: [], compare: null }];
    const of = (dataTime: string) => layer({ cells, bases: [{ sourceId: 's', sourceName: 's', mode: 'live', dataTime, obtainedAt: dataTime, stale: false }] });
    const live: ApiMapWindow = { id: '7d', label: '7 days', from: '2026-12-15T16:00:00Z', to: '2026-12-22T16:00:00Z', anchored: 'now' };
    // Inside the window: as any other whole day.
    expect(windowLayer(of('2026-12-20T00:00:00Z'), 'latest', live).window).toEqual({ by: 'latest', held: 1, older: 0, newest: '2026-12-20T00:00:00Z', note: null });
    // The day of 15 December, seven days and 16 hours old: kept, and its date said.
    const kept = windowLayer(of('2026-12-15T00:00:00Z'), 'latest', live);
    expect(kept.cells).toHaveLength(1);
    expect(kept.window).toMatchObject({ older: 0, dated: true, note: 'Its newest day held, 15 Dec 2026, is older than the last 7 days. It is fetched only on request, so it is drawn all the same, with its date.' });
    expect(windowLayer(of('2026-12-15T00:00:00Z'), 'latest', { ...live, id: '24h', label: '24 hours', from: '2026-12-21T16:00:00Z' })).toMatchObject({ state: 'empty', cells: [] });
    // More than 30 days old: left out, as before.
    const old = windowLayer(of('2026-11-20T00:00:00Z'), 'latest', live);
    expect(old.state).toBe('empty');
    expect(old.window!.dated).toBeUndefined();
  });

  it('upcoming launches, everything held, and a layer that is not shown are left as they are', () => {
    const due = layer({ points: [point('launch', null)] });
    expect(windowLayer(due, 'upcoming', w7).points).toHaveLength(1);
    expect(windowLayer(layer({ points: [point('old', '2020-01-01T00:00:00Z')] }), 'item', all).points).toHaveLength(1);
    expect(windowLayer(layer({ state: 'not-held' }), 'item', w7).window).toMatchObject({ held: 0, older: 0, note: null });
  });
});
