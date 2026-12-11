/** Small formatters shared by the Orbit and Space screens. */

export const TYPE_LABEL: Record<string, string> = { PAY: 'Payload', 'R/B': 'Rocket body', DEB: 'Debris', UNK: 'Unknown object' };

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "15 Dec 15:30:51" from an ISO time, UTC, to the second or finer as given. */
export const dayTime = (iso: string, digits = 0) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]} ${iso.slice(11, digits ? 20 + digits : 19)}`;

/** One decimal under 10 km, whole kilometres above: no more precision than public elements support. */
export const km = (v: number) => (v < 10 ? v.toFixed(1) : String(Math.round(v)));
