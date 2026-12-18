/**
 * The one process: stores, sample loading, live collection and the API.
 *
 *   TESSERAE_OFFLINE=1 (or --offline)   never contact any source
 */
import { buildVulnIndex, companiesWanted, conjunctionObjectsWanted, postMomentsWanted, recordsWanted } from '@tesserae/analysis';
import { PINNED_IDS, SOURCES, useSecretKeeper } from '@tesserae/sources';
import { alertService } from './alerts';
import { buildApp } from './app';
import { ingestSamples } from './collector';
import { loadDotEnv, readConfig } from './config';
import { openStores } from './db';
import { createGateway } from './gateway';
import { settingsKeeper } from './keeper';
import { StoreReader } from './reader';
import { Scheduler } from './scheduler';
import { reposFor } from './repos';

loadDotEnv();
const config = readConfig({ ...process.env, ...(process.argv.includes('--offline') ? { TESSERAE_OFFLINE: '1' } : {}) });
const stores = openStores(config.dataDir);
const repos = reposFor(stores);
// A sign-in a source renews (EUMETSAT's) replaces its refresh token: the new one is kept in user.db.
useSecretKeeper(settingsKeeper(repos.user));

// Samples first: the app is complete before any network call is made.
const started = Date.now();
const report = ingestSamples(repos, SOURCES);
console.log(`Samples: ${report.ingested} loaded, ${report.skipped} already current, ${report.failed.length} failed (${((Date.now() - started) / 1000).toFixed(1)} s).`);
for (const f of report.failed) console.log(`  ${f.sourceId}/${f.endpoint}: ${f.error}`);

const gateway = config.offline ? null : createGateway();
// The standing rules begin at the newest change held: nothing the samples recorded ever alerts.
const alerts = alertService({ repos, sources: SOURCES, gateway, offline: config.offline, log: (m) => console.log(m) });
alerts.start();
// Per-record endpoints fetch what the urgency tiers and the close-approach list say is worth a request each;
// Bluesky is read round the strong earthquakes of the last 36 hours.
const interest = () => {
  const r = new StoreReader(repos, SOURCES, gateway, new Date(), config.offline);
  return {
    focus: recordsWanted(buildVulnIndex(r), PINNED_IDS),
    objects: conjunctionObjectsWanted(r, repos.user.watchedIds()),
    areas: repos.user.gnssAreas().areas,
    moments: postMomentsWanted(r, new Date()),
    companies: companiesWanted(r),
  };
};
const scheduler = gateway ? new Scheduler(gateway, repos, SOURCES, { log: (m) => console.log(m), interest, afterRun: () => alerts.check() }) : null;

const app = await buildApp({ config, stores, repos, sources: SOURCES, gateway, alerts });
await app.listen({ host: config.host, port: config.port });
console.log(`Tesserae on http://${config.host === '::1' ? '[::1]' : config.host}:${config.port} · ${config.offline ? 'offline: samples only' : 'collecting live'}`);
scheduler?.start();

const shutdown = async () => {
  scheduler?.stop();
  await app.close();
  stores.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
