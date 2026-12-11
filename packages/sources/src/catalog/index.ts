import type { DefinedSource } from '../framework/define';
import { celestrakGp, celestrakSatcat } from './celestrak';
import { cisaCsaf } from './cisa-csaf';
import { cisaKev } from './cisa-kev';
import { cloudflareRadar } from './cloudflare-radar';
import { cveList } from './cve-list';
import { epss } from './epss';
import { feeds } from './feeds';
import { gdacs } from './gdacs';
import { gdeltEvents } from './gdelt';
import { ioda } from './ioda';
import { launchLibrary } from './launch-library';
import { swpc } from './swpc';
import { usgsEarthquakes } from './usgs';

/** Every registered source, in the order the Sources page lists them. */
export const SOURCES: DefinedSource[] = [
  cisaKev,
  cveList,
  epss,
  cisaCsaf,
  ...feeds,
  ioda,
  cloudflareRadar,
  celestrakGp,
  celestrakSatcat,
  swpc,
  launchLibrary,
  usgsEarthquakes,
  gdacs,
  gdeltEvents,
] as DefinedSource[];

const byId = new Map(SOURCES.map((s) => [s.manifest.id, s]));
if (byId.size !== SOURCES.length) throw new Error('Duplicate source IDs in the registry');

export function getSource(id: string): DefinedSource | undefined {
  return byId.get(id);
}

export {
  celestrakGp,
  celestrakSatcat,
  cisaCsaf,
  cisaKev,
  cloudflareRadar,
  cveList,
  epss,
  feeds,
  gdacs,
  gdeltEvents,
  ioda,
  launchLibrary,
  swpc,
  usgsEarthquakes,
};

export type { KevRecord } from './cisa-kev';
export type { CveRecord, CvssScore, SsvcAssessment } from './cve-list';
export type { EpssRecord } from './epss';
export type { CsafAdvisory, CsafChange } from './cisa-csaf';
export type { FeedItem } from './feeds';
export type { OutageEvent } from './ioda';
export type { OmmRecord, TleRecord, SatcatRecord } from './celestrak';
export type { ScaleDay, KpPoint, Alert as SwpcAlert, SwpcRecord } from './swpc';
export type { LaunchRecord } from './launch-library';
export type { QuakeRecord } from './usgs';
export type { GdacsRecord } from './gdacs';
export { GDACS_TYPES } from './gdacs';
export type { GdeltEvent, GdeltFile, GdeltRecord } from './gdelt';
export { CAMEO_ROOT } from './gdelt';
export { IODA_SIGNALS } from './ioda';
