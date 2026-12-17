import { wrapLon } from '@tesserae/core';

/** A latitude and longitude in words, to two decimals (about 1 km). */
export const place = (lat: number, lon: number) => {
  const w = wrapLon(lon);
  return `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(w).toFixed(2)}° ${w >= 0 ? 'E' : 'W'}`;
};

/** To four decimals (about 10 m), for a point read on a 10 m picture. */
export const placeFine = (lat: number, lon: number) => {
  const w = wrapLon(lon);
  return `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(w).toFixed(4)}° ${w >= 0 ? 'E' : 'W'}`;
};
