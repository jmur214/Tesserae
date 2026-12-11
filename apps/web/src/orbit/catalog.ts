/** The server's compact catalogue, unpacked into element sets the orbit package reads. */
import type { ApiOrbitCatalog } from '@tesserae/core';
import type { MeanElements } from '@tesserae/orbit';

export interface CatalogObject {
  id: number;
  name: string;
  /** PAY, R/B, DEB, UNK, or null when the catalogue does not list it. */
  type: string | null;
  owner: string | null;
  group: string;
  elements: MeanElements;
}

export function decode(cat: ApiOrbitCatalog): CatalogObject[] {
  const at = (k: string) => cat.fields.indexOf(k);
  const i = {
    id: at('noradId'),
    name: at('name'),
    epoch: at('epoch'),
    n: at('meanMotion'),
    e: at('eccentricity'),
    inc: at('inclination'),
    raan: at('raan'),
    w: at('argPericenter'),
    m: at('meanAnomaly'),
    bstar: at('bstar'),
    ndot: at('meanMotionDot'),
    nddot: at('meanMotionDdot'),
    type: at('type'),
    owner: at('owner'),
    group: at('group'),
  };
  return cat.rows.map((r) => {
    const epochText = String(r[i.epoch]);
    return {
      id: Number(r[i.id]),
      name: String(r[i.name]),
      type: (r[i.type] as string | null) ?? null,
      owner: (r[i.owner] as string | null) ?? null,
      group: String(r[i.group]),
      elements: {
        noradId: Number(r[i.id]),
        name: String(r[i.name]),
        intlDes: null,
        epoch: `${epochText.slice(0, 23)}Z`,
        epochText,
        meanMotion: Number(r[i.n]),
        eccentricity: Number(r[i.e]),
        inclination: Number(r[i.inc]),
        raan: Number(r[i.raan]),
        argPericenter: Number(r[i.w]),
        meanAnomaly: Number(r[i.m]),
        bstar: Number(r[i.bstar]),
        meanMotionDot: Number(r[i.ndot]),
        meanMotionDdot: Number(r[i.nddot]),
        elementSetNo: null,
        revAtEpoch: null,
      },
    };
  });
}
