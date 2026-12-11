/**
 * NOAA's own statement of what each space weather scale level does, quoted
 * word for word from the NOAA Space Weather Scales page. US government work,
 * public domain.
 *
 * Read on 2026-12-11. www.swpc.noaa.gov is not reachable from the
 * environment Tesserae was built in (only services.swpc.noaa.gov is), so the
 * page was read through a web-fetch service. Where NOAA's own alerts repeat a
 * line ("Weak power grid fluctuations can occur.", "Minor impact on satellite
 * operations possible."), the words match. Re-read it when NOAA revises the
 * scales.
 */

export interface ScaleEffectArea {
  /** NOAA's heading for the effect, as printed: "Spacecraft operations", "HF Radio", "Navigation". */
  area: string;
  text: string;
}

export interface ScaleEffect {
  scale: 'G' | 'S' | 'R';
  level: 1 | 2 | 3 | 4 | 5;
  /** NOAA's word for the level. */
  description: 'Minor' | 'Moderate' | 'Strong' | 'Severe' | 'Extreme';
  effects: ScaleEffectArea[];
  /** The physical measure NOAA gives for the level. */
  measure: string;
  /** How often NOAA says it happens, per 11-year solar cycle. */
  frequency: string;
}

export const SCALE_EFFECTS_SOURCE = {
  name: 'NOAA Space Weather Scales',
  url: 'https://www.swpc.noaa.gov/noaa-scales-explanation',
  pdf: 'https://www.swpc.noaa.gov/sites/default/files/images/NOAAscales.pdf',
  readOn: '2026-12-11',
  licence: 'US government work (public domain)',
} as const;

export const SCALE_TITLES = { G: 'Geomagnetic storms', S: 'Solar radiation storms', R: 'Radio blackouts' } as const;

/** What each scale's physical measure is. */
export const SCALE_MEASURE = {
  G: 'Planetary K index (Kp)',
  S: 'Flux level of >= 10 MeV particles',
  R: 'GOES X-ray peak brightness by class',
} as const;

export const SCALE_EFFECTS: readonly ScaleEffect[] = [
  {
    scale: 'G',
    level: 5,
    description: 'Extreme',
    effects: [
      { area: 'Power systems', text: 'Widespread voltage control problems and protective system problems can occur, some grid systems may experience complete collapse or blackouts. Transformers may experience damage.' },
      { area: 'Spacecraft operations', text: 'May experience extensive surface charging, problems with orientation, uplink/downlink and tracking satellites.' },
      {
        area: 'Other systems',
        text: 'Pipeline currents can reach hundreds of amps, HF (high frequency) radio propagation may be impossible in many areas for one to two days, satellite navigation may be degraded for days, low-frequency radio navigation can be out for hours, and aurora has been seen as low as Florida and southern Texas (typically 40° geomagnetic lat.).',
      },
    ],
    measure: 'Kp = 9',
    frequency: '4 per cycle (4 days per cycle)',
  },
  {
    scale: 'G',
    level: 4,
    description: 'Severe',
    effects: [
      { area: 'Power systems', text: 'Possible widespread voltage control problems and some protective systems will mistakenly trip out key assets from the grid.' },
      { area: 'Spacecraft operations', text: 'May experience surface charging and tracking problems, corrections may be needed for orientation problems.' },
      {
        area: 'Other systems',
        text: 'Induced pipeline currents affect preventive measures, HF radio propagation sporadic, satellite navigation degraded for hours, low-frequency radio navigation disrupted, and aurora has been seen as low as Alabama and northern California (typically 45° geomagnetic lat.).',
      },
    ],
    measure: 'Kp = 8, including a 9-',
    frequency: '100 per cycle (60 days per cycle)',
  },
  {
    scale: 'G',
    level: 3,
    description: 'Strong',
    effects: [
      { area: 'Power systems', text: 'Voltage corrections may be required, false alarms triggered on some protection devices.' },
      { area: 'Spacecraft operations', text: 'Surface charging may occur on satellite components, drag may increase on low-Earth-orbit satellites, and corrections may be needed for orientation problems.' },
      {
        area: 'Other systems',
        text: 'Intermittent satellite navigation and low-frequency radio navigation problems may occur, HF radio may be intermittent, and aurora has been seen as low as Illinois and Oregon (typically 50° geomagnetic lat.).',
      },
    ],
    measure: 'Kp = 7',
    frequency: '200 per cycle (130 days per cycle)',
  },
  {
    scale: 'G',
    level: 2,
    description: 'Moderate',
    effects: [
      { area: 'Power systems', text: 'High-latitude power systems may experience voltage alarms, long-duration storms may cause transformer damage.' },
      { area: 'Spacecraft operations', text: 'Corrective actions to orientation may be required by ground control; possible changes in drag affect orbit predictions.' },
      { area: 'Other systems', text: 'HF radio propagation can fade at higher latitudes, and aurora has been seen as low as New York and Idaho (typically 55° geomagnetic lat.).' },
    ],
    measure: 'Kp = 6',
    frequency: '600 per cycle (360 days per cycle)',
  },
  {
    scale: 'G',
    level: 1,
    description: 'Minor',
    effects: [
      { area: 'Power systems', text: 'Weak power grid fluctuations can occur.' },
      { area: 'Spacecraft operations', text: 'Minor impact on satellite operations possible.' },
      { area: 'Other systems', text: 'Migratory animals are affected at this and higher levels; aurora is commonly visible at high latitudes (northern Michigan and Maine).' },
    ],
    measure: 'Kp = 5',
    frequency: '1700 per cycle (900 days per cycle)',
  },
  {
    scale: 'S',
    level: 5,
    description: 'Extreme',
    effects: [
      { area: 'Biological', text: 'Unavoidable high radiation hazard to astronauts on EVA (extra-vehicular activity); passengers and crew in high-flying aircraft at high latitudes may be exposed to radiation risk.' },
      {
        area: 'Satellite operations',
        text: 'Satellites may be rendered useless, memory impacts can cause loss of control, may cause serious noise in image data, star-trackers may be unable to locate sources; permanent damage to solar panels possible.',
      },
      { area: 'Other systems', text: 'Complete blackout of HF (high frequency) communications possible through the polar regions, and position errors make navigation operations extremely difficult.' },
    ],
    measure: '10⁵',
    frequency: 'Fewer than 1 per cycle',
  },
  {
    scale: 'S',
    level: 4,
    description: 'Severe',
    effects: [
      { area: 'Biological', text: 'Unavoidable radiation hazard to astronauts on EVA; passengers and crew in high-flying aircraft at high latitudes may be exposed to radiation risk.' },
      { area: 'Satellite operations', text: 'May experience memory device problems and noise on imaging systems; star-tracker problems may cause orientation problems, and solar panel efficiency can be degraded.' },
      { area: 'Other systems', text: 'Blackout of HF radio communications through the polar regions and increased navigation errors over several days are likely.' },
    ],
    measure: '10⁴',
    frequency: '3 per cycle',
  },
  {
    scale: 'S',
    level: 3,
    description: 'Strong',
    effects: [
      { area: 'Biological', text: 'Radiation hazard avoidance recommended for astronauts on EVA; passengers and crew in high-flying aircraft at high latitudes may be exposed to radiation risk.' },
      { area: 'Satellite operations', text: 'Single-event upsets, noise in imaging systems, and slight reduction of efficiency in solar panel are likely.' },
      { area: 'Other systems', text: 'Degraded HF radio propagation through the polar regions and navigation position errors likely.' },
    ],
    measure: '10³',
    frequency: '10 per cycle',
  },
  {
    scale: 'S',
    level: 2,
    description: 'Moderate',
    effects: [
      { area: 'Biological', text: 'Passengers and crew in high-flying aircraft at high latitudes may be exposed to elevated radiation risk.' },
      { area: 'Satellite operations', text: 'Infrequent single-event upsets possible.' },
      { area: 'Other systems', text: 'Small effects on HF propagation through the polar regions and navigation at polar cap locations possibly affected.' },
    ],
    measure: '10²',
    frequency: '25 per cycle',
  },
  {
    scale: 'S',
    level: 1,
    description: 'Minor',
    effects: [
      { area: 'Biological', text: 'None.' },
      { area: 'Satellite operations', text: 'None.' },
      { area: 'Other systems', text: 'Minor impacts on HF radio in the polar regions.' },
    ],
    measure: '10',
    frequency: '50 per cycle',
  },
  {
    scale: 'R',
    level: 5,
    description: 'Extreme',
    effects: [
      {
        area: 'HF Radio',
        text: 'Complete HF (high frequency) radio blackout on the entire sunlit side of the Earth lasting for a number of hours. This results in no HF radio contact with mariners and en route aviators in this sector.',
      },
      {
        area: 'Navigation',
        text: 'Low-frequency navigation signals used by maritime and general aviation systems experience outages on the sunlit side of the Earth for many hours, causing loss in positioning. Increased satellite navigation errors in positioning for several hours on the sunlit side of Earth, which may spread into the night side.',
      },
    ],
    measure: 'X20 (2 x 10⁻³)',
    frequency: 'Less than 1 per cycle',
  },
  {
    scale: 'R',
    level: 4,
    description: 'Severe',
    effects: [
      { area: 'HF Radio', text: 'HF radio communication blackout on most of the sunlit side of Earth for one to two hours. HF radio contact lost during this time.' },
      { area: 'Navigation', text: 'Outages of low-frequency navigation signals cause increased error in positioning for one to two hours. Minor disruptions of satellite navigation possible on the sunlit side of Earth.' },
    ],
    measure: 'X10 (10⁻³)',
    frequency: '8 per cycle (8 days per cycle)',
  },
  {
    scale: 'R',
    level: 3,
    description: 'Strong',
    effects: [
      { area: 'HF Radio', text: 'Wide area blackout of HF radio communication, loss of radio contact for about an hour on sunlit side of Earth.' },
      { area: 'Navigation', text: 'Low-frequency navigation signals degraded for about an hour.' },
    ],
    measure: 'X1 (10⁻⁴)',
    frequency: '175 per cycle (140 days per cycle)',
  },
  {
    scale: 'R',
    level: 2,
    description: 'Moderate',
    effects: [
      { area: 'HF Radio', text: 'Limited blackout of HF radio communication on sunlit side, loss of radio contact for tens of minutes.' },
      { area: 'Navigation', text: 'Degradation of low-frequency navigation signals for tens of minutes.' },
    ],
    measure: 'M5 (5 x 10⁻⁵)',
    frequency: '350 per cycle (300 days per cycle)',
  },
  {
    scale: 'R',
    level: 1,
    description: 'Minor',
    effects: [
      { area: 'HF Radio', text: 'Weak or minor degradation of HF radio communication on sunlit side, occasional loss of radio contact.' },
      { area: 'Navigation', text: 'Low-frequency navigation signals degraded for brief intervals.' },
    ],
    measure: 'M1 (10⁻⁵)',
    frequency: '2000 per cycle (950 days per cycle)',
  },
];

export function scaleEffect(scale: 'G' | 'S' | 'R', level: number | null | undefined): ScaleEffect | null {
  return SCALE_EFFECTS.find((e) => e.scale === scale && e.level === level) ?? null;
}
