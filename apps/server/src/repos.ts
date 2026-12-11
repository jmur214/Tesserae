/** The stores, wrapped once and passed around together. */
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
  return repos;
}
