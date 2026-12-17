/**
 * Every endpoint of every source is parsed from a real capture and held to
 * the same checks a live fetch must pass. Local-only sources, whose samples
 * cannot be committed, are tested in CI from shape fixtures instead.
 */
import { describe, expect, it } from 'vitest';
import { SOURCES } from '../src/catalog';
import { checkResult } from '../src/framework/checks';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BUNDLED_SAMPLES_DIR, listSamples, loadSample, loadSampleHistory, loadShapeFixture } from '../src/framework/samples';

for (const source of SOURCES) {
  const m = source.manifest;
  describe(m.id, () => {
    for (const endpoint of source.endpoints) {
      const sample = loadSample(m.id, endpoint.name);
      const shape = sample ? null : loadShapeFixture(m.id, endpoint.name);

      if (sample) {
        it(`${endpoint.name}: parses its ${sample.scope} sample and passes every check`, () => {
          const obtainedAt = new Date(sample.meta.capturedAt);
          const result = source.parse(endpoint.name, sample.body, {
            obtainedAt,
            lastModified: sample.meta.lastModified ? new Date(sample.meta.lastModified) : null,
          });
          expect(checkResult(endpoint, result, { obtainedAt, pastDay: sample.meta.pastDay })).toEqual([]);
          // The parser is deterministic: it reads the same data time as at capture.
          expect(result.dataTime).toBe(sample.meta.dataTime);
        });

        // Earlier captures, kept so a start from samples records real change between two of them.
        const history = loadSampleHistory(m.id, endpoint.name);
        if (history.length) {
          it(`${endpoint.name}: its ${history.length} earlier ${history.length === 1 ? 'capture parses' : 'captures parse'}, pass every check and differ from the sample`, () => {
            for (const h of history) {
              const obtainedAt = new Date(h.meta.capturedAt);
              const result = source.parse(endpoint.name, h.body, { obtainedAt, lastModified: h.meta.lastModified ? new Date(h.meta.lastModified) : null });
              expect(checkResult(endpoint, result, { obtainedAt, pastDay: h.meta.pastDay })).toEqual([]);
              expect(result.dataTime).toBe(h.meta.dataTime);
              expect(h.meta.capturedAt < sample.meta.capturedAt, 'older than the current sample').toBe(true);
              expect(h.meta.sha256, 'an unchanged copy records nothing').not.toBe(sample.meta.sha256);
              if (h.scope === 'bundled') expect(h.meta.route).not.toBe('intermediary');
            }
          });
        }
      } else if (shape) {
        it(`${endpoint.name}: parses its shape fixture (local-only sample not present)`, () => {
          const result = source.parse(endpoint.name, shape, { obtainedAt: new Date(), lastModified: null });
          expect(checkResult(endpoint, result, { obtainedAt: new Date(), shapeOnly: true })).toEqual([]);
        });
      } else if (m.status === 'unverified') {
        it.skip(`${endpoint.name}: not captured yet (${m.auth.kind === 'none' ? 'unverified' : `needs ${m.auth.env.join(', ')}`})`, () => {});
      } else {
        it(`${endpoint.name}: has a sample or a shape fixture`, () => {
          expect.fail(`No sample or shape fixture for ${m.id}/${endpoint.name}. Capture one: pnpm capture ${m.id} ${endpoint.name}`);
        });
      }
    }

    if (m.licence.redistribution === 'bundled' && m.status !== 'unverified') {
      it('has at least one bundled sample, so the offline app shows it', () => {
        expect(listSamples(m.id).some((s) => s.scope === 'bundled')).toBe(true);
      });
    }

    if (m.licence.redistribution !== 'bundled') {
      it('never has a bundled sample', () => {
        expect(listSamples(m.id).filter((s) => s.scope === 'bundled')).toEqual([]);
      });
    }
  });
}

describe('sample records', () => {
  it('account for every file in the bundled samples folder', () => {
    if (!existsSync(BUNDLED_SAMPLES_DIR)) return;
    for (const dir of readdirSync(BUNDLED_SAMPLES_DIR)) {
      const files = readdirSync(join(BUNDLED_SAMPLES_DIR, dir));
      const referenced = new Set(listSamples(dir).flatMap((x) => [x.meta.file, `${x.path.split('/').pop()}`]));
      const records = files.filter((f) => f.endsWith('.capture.json'));
      // A licence a source's terms require to travel with its copies (MITRE's for ATT&CK) is not a sample.
      const orphans = files.filter((f) => !f.endsWith('.capture.json') && !referenced.has(f) && f !== 'README.md' && f !== 'LICENSE.txt' && f !== 'history');
      expect(orphans, `${dir}: files no capture record describes`).toEqual([]);
      expect(records.length, `${dir}: capture records`).toBeGreaterThan(0);

      const hist = join(BUNDLED_SAMPLES_DIR, dir, 'history');
      if (!existsSync(hist)) continue;
      const histFiles = readdirSync(hist);
      const described = new Set(
        histFiles.filter((f) => f.endsWith('.capture.json')).map((f) => (JSON.parse(readFileSync(join(hist, f), 'utf8')) as { file: string }).file),
      );
      const histOrphans = histFiles.filter((f) => !f.endsWith('.capture.json') && !described.has(f));
      expect(histOrphans, `${dir}/history: files no capture record describes`).toEqual([]);
      expect([...described].filter((f) => !histFiles.includes(f)), `${dir}/history: records whose file is missing`).toEqual([]);
    }
  });

  it('never come through an intermediary when bundled', () => {
    for (const s of SOURCES) {
      for (const x of listSamples(s.manifest.id)) {
        if (x.scope === 'bundled') expect(x.meta.route, `${s.manifest.id}/${x.meta.endpoint}`).not.toBe('intermediary');
      }
    }
  });

  it('say what was removed whenever a subset was kept', () => {
    for (const s of SOURCES) {
      for (const x of listSamples(s.manifest.id)) {
        const endpoint = s.endpoints.find((e) => e.name === x.meta.endpoint);
        if (endpoint?.bundleSubset && x.scope === 'bundled' && x.meta.truncation) {
          expect(x.meta.truncation.kept.length).toBeGreaterThan(20);
          expect(x.meta.truncation.original.length).toBeGreaterThan(5);
        }
      }
    }
  });
});
