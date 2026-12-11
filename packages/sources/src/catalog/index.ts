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
