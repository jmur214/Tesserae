/** The stores, wrapped once and passed around together. */
import { SPACE_SOFTWARE, SPACE_SOFTWARE_AS_OF } from '@tesserae/sources';
import { COUNTRIES_AS_OF, countries } from './countries';
import type { Stores } from './db';
import { FusedStore } from './fused';
import { IntelStore } from './store';
import { UserStore } from './user';

export interface Repos {
  intel: IntelStore;
  fused: FusedStore;
  user: UserStore;
}

export function reposFor(stores: Stores): Repos {
  const repos = { intel: new IntelStore(stores.intel), fused: new FusedStore(stores.intel), user: new UserStore(stores.user) };
  // Countries come with the app, from the basemap: the reference list of country IDs.
  repos.fused.seedEntities(
    countries().map((c) => ({ id: `country:${c.iso2}`, kind: 'country', label: c.name, terms: [c.iso2, c.iso3] })),
    COUNTRIES_AS_OF,
  );
  // Watched space software comes with the app too: OSV links vulnerabilities to these IDs.
  repos.fused.seedEntities(
    SPACE_SOFTWARE.map((p) => ({ id: `product:${p.id}`, kind: 'product', label: p.name, terms: [p.owner, ...p.repos, ...p.keywords] })),
    SPACE_SOFTWARE_AS_OF,
  );
  return repos;
}
