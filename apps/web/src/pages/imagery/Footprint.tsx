/**
 * Where a pass saw: the ground of each unbroken stretch, on a small globe
 * turned to face it, with the country outlines of the bundled basemap.
 */
import { geoArea, geoCircle, geoGraticule10, geoOrthographic, geoPath } from 'd3-geo';
import type { GeoPermissibleObjects } from 'd3-geo';
import { useMemo } from 'react';
import type { GeoJson } from '../../orbit/globe';
import s from './Receiver.module.css';

const W = 300;
const H = 220;

export function Footprint({ rings, basemap, label }: { rings: [number, number][][]; basemap: GeoJson | undefined; label: string }) {
  const drawn = useMemo(() => {
    if (!rings.length) return null;
    // Turned to face the middle of the ground seen.
    let sx = 0;
    let sy = 0;
    let sLat = 0;
    let n = 0;
    for (const r of rings)
      for (const [lon, lat] of r) {
        sx += Math.cos((lon * Math.PI) / 180);
        sy += Math.sin((lon * Math.PI) / 180);
        sLat += lat;
        n++;
      }
    const lon0 = (Math.atan2(sy, sx) * 180) / Math.PI;
    const lat0 = sLat / n;
    const proj = geoOrthographic().rotate([-lon0, -lat0]).clipAngle(90);
    proj.fitExtent(
      [
        [6, 6],
        [W - 6, H - 6],
      ],
      geoCircle().center([lon0, lat0]).radius(30)() as GeoPermissibleObjects,
    );
    const path = geoPath(proj);
    const polys = rings.map((r) => {
      const f = { type: 'Polygon' as const, coordinates: [r] };
      // d3 reads a ring wound the other way as all the globe but it: turn it round.
      return geoArea(f) > 2 * Math.PI ? { type: 'Polygon' as const, coordinates: [[...r].reverse()] } : f;
    });
    return {
      sphere: path({ type: 'Sphere' }) ?? '',
      graticule: path(geoGraticule10()) ?? '',
      land: basemap ? (path({ type: 'FeatureCollection', features: basemap.features.map((f) => ({ type: 'Feature', properties: {}, geometry: f.geometry })) } as GeoPermissibleObjects) ?? '') : '',
      seen: polys.map((p) => path(p) ?? ''),
    };
  }, [rings, basemap]);
  if (!drawn) return null;
  return (
    <figure className={s.footprint}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        <path d={drawn.sphere} className={s.fpSphere} />
        <path d={drawn.graticule} className={s.fpGraticule} />
        <path d={drawn.land} className={s.fpLand} />
        {drawn.seen.map((d, i) => (
          <path key={i} d={d} className={s.fpSeen} />
        ))}
      </svg>
      <figcaption>{label}</figcaption>
    </figure>
  );
}
