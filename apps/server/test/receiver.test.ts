/**
 * Your own receiver's folder: what is read and what is not, and a real pass
 * (the bundled sample) placed and drawn through the routes.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiReceiver, ApiReceiverPass } from '@tesserae/core';
import { decodePng, readPngHeader } from '@tesserae/sources';
import { readConfig } from '../src/config';
import { RECEIVER_SAMPLE_DIR, ReceiverService, receiverRoutes, satelliteName } from '../src/receiver';

const SAMPLE_ID = 'sample:2023-11-16_04-04_meteor_m2-x_lrpt_137Mhz';
const SAMPLE_PASS = join(RECEIVER_SAMPLE_DIR, '2023-11-16_04-04_meteor_m2-x_lrpt_137Mhz');

async function appWith(dir: string | null): Promise<FastifyInstance> {
  const app = Fastify();
  receiverRoutes(app, { service: new ReceiverService(dir) });
  await app.ready();
  return app;
}

describe('the receiver setting', () => {
  it('is off unless named, and trimmed', () => {
    expect(readConfig({}).receiverDir).toBeNull();
    expect(readConfig({ TESSERAE_RECEIVER_DIR: '  ' }).receiverDir).toBeNull();
    expect(readConfig({ TESSERAE_RECEIVER_DIR: ' /data/satdump ' }).receiverDir).toBe('/data/satdump');
  });
  it('names satellites as people write them', () => {
    expect(satelliteName('METEOR-M2-3')).toBe('Meteor-M N2-3');
    expect(satelliteName('METEOR-M2-4')).toBe('Meteor-M N2-4');
    expect(satelliteName('NOAA-19')).toBe('NOAA-19');
  });
});

describe('with no folder set', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await appWith(null);
  });
  afterAll(() => app.close());

  it('lists the sample alone, marked as one', async () => {
    const r = (await app.inject('/api/imagery/receiver')).json<ApiReceiver>();
    expect(r.folder.state).toBe('unset');
    expect(r.folder.message).toMatch(/TESSERAE_RECEIVER_DIR/);
    expect(r.passes).toHaveLength(1);
    const p = r.passes[0]!;
    expect(p).toMatchObject({ id: SAMPLE_ID, origin: 'sample', satellite: 'Meteor-M N2-3', satelliteCode: 'METEOR-M2-3', instrument: 'MSU-MR', channels: ['1', '2', '3'], placeable: true, problem: null });
    // From the first line kept to the last, as SatDump times them.
    expect(p.start).toBe('2023-11-16T04:06:10.984Z');
    expect(p.end).toBe('2023-11-16T04:11:21.401Z');
    expect(r.notes.join(' ')).toMatch(/not calibrated/);
    expect(r.notes.join(' ')).toMatch(/never transmits/);
  });

  it('places the sample pass, checked against the coastlines', async () => {
    const res = await app.inject(`/api/imagery/receiver/pass?id=${encodeURIComponent(SAMPLE_ID)}`);
    expect(res.statusCode).toBe(200);
    const p = res.json<ApiReceiverPass>();
    expect(p.placed.method).toBe('checked');
    expect(p.placed.offsetKm!.north).toBeGreaterThan(6);
    expect(p.placed.offsetKm!.north).toBeLessThan(8);
    expect(p.placed.offsetKm!.east).toBeGreaterThan(1);
    expect(p.placed.offsetKm!.east).toBeLessThan(3);
    expect(p.placed.halvesKm).toHaveLength(2);
    expect(p.placed.words).toMatch(/moved back/);
    expect(p.blocks).toEqual({ timed: 141, total: 254, gaps: 5 });
    expect(p.shows.map((x) => x.key)).toEqual(['221', '321', 'ch1', 'ch2', 'ch3']);
    expect(p.elements).toEqual({ epoch: '2023-11-15T02:05:52.003Z', ageDays: 1.1, norad: 57166 });
    expect(p.credit).toMatch(/^Sample: .*carbform.*GPL 3\.0.*Not from your receiver\./);
    expect(p.credit).toMatch(/Natural Earth/);
    // The view: north-up cells over India, with the pointer's line lookup and country lines.
    const v = p.view!;
    expect(v.cellKm).toBe(1.5);
    expect(v.width).toBeGreaterThan(1500);
    expect(v.height).toBeGreaterThan(1000);
    expect(v.latMax).toBeGreaterThan(20);
    expect(v.latMax).toBeLessThan(35);
    const lines = new Uint16Array(Buffer.from(v.lines.data, 'base64').buffer.slice(0));
    expect(lines.length).toBe(v.lines.width * v.lines.height);
    expect(lines.some((x) => x !== 65_535)).toBe(true);
    expect(Math.max(...lines.filter((x) => x !== 65_535))).toBeLessThan(141 * 8);
    expect(v.outlines.startsWith('M')).toBe(true);
    // Five stretches of ground between the gaps.
    expect(p.footprint).toHaveLength(5);
    expect(p.timing.blockS).toHaveLength(141);
    expect(p.timing.blockS[0]).toBeNull();
    expect(p.timing.blockS[1]).toBeCloseTo(0, 2);
    expect(p.timing.lineS).toBe(0.2);
  });

  it('draws the pass placed and as received', async () => {
    const pass = (await app.inject(`/api/imagery/receiver/pass?id=${encodeURIComponent(SAMPLE_ID)}`)).json<ApiReceiverPass>();
    const view = await app.inject(`/api/imagery/receiver/picture?id=${encodeURIComponent(SAMPLE_ID)}&kind=view&show=221`);
    expect(view.statusCode).toBe(200);
    expect(view.headers['content-type']).toBe('image/png');
    const vp = decodePng(new Uint8Array(view.rawPayload));
    expect([vp.width, vp.height, vp.channels]).toEqual([pass.view!.width, pass.view!.height, 4]);
    // Some cells seen, many not (the gaps and the corners of the grid).
    let seen = 0;
    for (let i = 3; i < vp.pixels.length; i += 4) if (vp.pixels[i]) seen++;
    expect(seen / (vp.width * vp.height)).toBeGreaterThan(0.25);
    expect(seen / (vp.width * vp.height)).toBeLessThan(0.75);
    const raw = await app.inject(`/api/imagery/receiver/picture?id=${encodeURIComponent(SAMPLE_ID)}&kind=raw&show=ch2`);
    const rh = readPngHeader(new Uint8Array(raw.rawPayload));
    expect([rh.width, rh.height, rh.channels]).toEqual([pass.raw.width, pass.raw.height, 2]);
  });

  it('refuses what is not there', async () => {
    expect((await app.inject('/api/imagery/receiver/pass?id=own:../etc')).statusCode).toBe(404);
    expect((await app.inject('/api/imagery/receiver/pass?id=sample:../../package.json')).statusCode).toBe(404);
    expect((await app.inject('/api/imagery/receiver/pass')).statusCode).toBe(404);
    const bad = await app.inject(`/api/imagery/receiver/picture?id=${encodeURIComponent(SAMPLE_ID)}&show=ch9`);
    expect(bad.statusCode).toBe(400);
    expect(bad.json<{ message: string }>().message).toMatch(/no picture/);
  });
});

describe('with a folder set', () => {
  let root: string;
  let outside: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'tesserae-receiver-'));
    outside = mkdtempSync(join(tmpdir(), 'tesserae-outside-'));
    // Up to two levels down: found. Three: not looked for.
    cpSync(SAMPLE_PASS, join(root, '2023-11', 'pass-a'), { recursive: true });
    cpSync(SAMPLE_PASS, join(root, 'pass-b'), { recursive: true });
    cpSync(SAMPLE_PASS, join(root, 'a', 'b', 'too-deep'), { recursive: true });
    // Hidden folders and links are not followed.
    cpSync(SAMPLE_PASS, join(root, '.hidden', 'pass'), { recursive: true });
    cpSync(SAMPLE_PASS, join(outside, 'elsewhere'), { recursive: true });
    symlinkSync(join(outside, 'elsewhere'), join(root, 'linked'));
    // A pass whose description cannot be read.
    mkdirSync(join(root, 'broken'));
    writeFileSync(join(root, 'broken', 'dataset.json'), '{not json');
    // A pass whose instrument folder is a link.
    mkdirSync(join(root, 'linked-product'));
    cpSync(join(SAMPLE_PASS, 'dataset.json'), join(root, 'linked-product', 'dataset.json'));
    symlinkSync(join(outside, 'elsewhere', 'MSU-MR'), join(root, 'linked-product', 'MSU-MR'));
    // A pass whose product names a file through a link.
    cpSync(SAMPLE_PASS, join(root, 'linked-file'), { recursive: true });
    rmSync(join(root, 'linked-file', 'MSU-MR', 'MSU-MR-2.png'));
    symlinkSync(join(outside, 'elsewhere', 'MSU-MR', 'MSU-MR-2.png'), join(root, 'linked-file', 'MSU-MR', 'MSU-MR-2.png'));
  });
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it('lists your passes two levels deep, not the sample, without following links', async () => {
    const app = await appWith(root);
    const r = (await app.inject('/api/imagery/receiver')).json<ApiReceiver>();
    expect(r.folder.state).toBe('ok');
    expect(r.folder.name).toBe(root.split('/').pop());
    // Only the folder's own name is shown, never its full path.
    expect(JSON.stringify(r)).not.toContain(tmpdir());
    const ids = r.passes.map((p) => p.id).sort();
    expect(ids).toEqual(['own:2023-11/pass-a', 'own:broken', 'own:linked-file', 'own:linked-product', 'own:pass-b']);
    expect(r.passes.every((p) => p.origin === 'own')).toBe(true);
    expect(r.passes.find((p) => p.id === 'own:broken')!.problem).toMatch(/dataset\.json could not be read/);
    expect(r.passes.find((p) => p.id === 'own:linked-product')!.problem).toMatch(/MSU-MR: not a folder/);
    expect((await app.inject('/api/imagery/receiver/pass?id=own:linked')).statusCode).toBe(404);
    await app.close();
  });

  it('reads a pass of yours, credited to your station, and leaves out a channel reached through a link', async () => {
    const app = await appWith(root);
    const p = (await app.inject('/api/imagery/receiver/pass?id=own:pass-b')).json<ApiReceiverPass>();
    expect(p.origin).toBe('own');
    expect(p.credit).toMatch(/^Received by your own station/);
    expect(p.placed.method).toBe('checked');
    const l = (await app.inject('/api/imagery/receiver/pass?id=own:linked-file')).json<ApiReceiverPass>();
    expect(l.channels).toEqual(['1', '3']);
    expect(l.notes.join(' ')).toMatch(/Not read: channel 2/);
    expect(l.shows.map((x) => x.key)).toEqual(['ch1', 'ch3']);
    await app.close();
  });

  it('says plainly when the folder is not there', async () => {
    const app = await appWith(join(root, 'nope'));
    const r = (await app.inject('/api/imagery/receiver')).json<ApiReceiver>();
    expect(r.folder.state).toBe('missing');
    expect(r.folder.message).toMatch(/“nope” is not there/);
    expect(r.passes.map((p) => p.origin)).toEqual(['sample']);
    await app.close();
  });
});
