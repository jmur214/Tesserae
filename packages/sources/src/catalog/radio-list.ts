/**
 * What an RTL-SDR can hear from orbit: the pass planner's satellites and
 * downlinks, identified by catalogue number.
 *
 * Each downlink carries what the operator itself says about it, quoted with
 * the operator's own date and the day it was checked here. The crowd-edited
 * SatNOGS database and recent SatNOGS receptions are joined at run time and
 * ranked below the operator: the database still lists ISS packet on
 * 145.825 MHz as active (edited 2019) while ARISS's dated status says it
 * moved to 437.825 MHz.
 *
 * Antenna suggestions are Tesserae's own, labelled as suggestions.
 */

export interface OperatorStatement {
  by: string;
  url: string;
  /** Quoted or closely paraphrased from the page. */
  said: string;
  /** The date the operator put on it, if any. */
  statedOn: string | null;
  /** When this was read and checked for Tesserae. */
  checkedOn: string;
  /** Does this statement say the downlink is in use now? */
  inUse: boolean | null;
}

export interface Downlink {
  /** Centre frequency in Hz, or the low edge of a transponder passband. */
  hz: number;
  /** High edge, for a transponder passband. */
  highHz?: number;
  mode: string;
  use: string;
  operator: OperatorStatement[];
}

export interface RadioTarget {
  noradId: number;
  name: string;
  /** A geostationary satellite does not pass: it sits at one place in the sky. */
  geostationary: boolean;
  antenna: string;
  downlinks: Downlink[];
}

const CHECKED = '2026-12-11';
const ARISS_STATUS = 'https://www.ariss.org/current-status-of-iss-stations.html';
const ARISS_CONTACT = 'https://www.ariss.org/contact-the-iss.html';
const NOAA_HRIT = 'https://www.noaasis.noaa.gov/GOES/HRIT/broadcast.html';

const hrit = (): Downlink => ({
  hz: 1_694_100_000,
  mode: 'HRIT/EMWIN, BPSK, 400 kbit/s',
  use: 'Full-disc imagery and weather products',
  operator: [
    {
      by: 'NOAA NESDIS',
      url: NOAA_HRIT,
      said: 'The HRIT/EMWIN broadcast is in the L-band range at 1694.1 center frequency … on the operational East and West GOES-R series satellites.',
      statedOn: null,
      checkedOn: CHECKED,
      inUse: true,
    },
  ],
});

export const RADIO_TARGETS: RadioTarget[] = [
  {
    noradId: 25544,
    name: 'ISS',
    geostationary: false,
    antenna: 'A quarter-wave or dipole works for 145.800 MHz; a small handheld Yagi helps on 437 MHz.',
    downlinks: [
      {
        hz: 437_825_000,
        mode: 'APRS packet, 1200 baud AFSK',
        use: 'Packet digipeater',
        operator: [
          { by: 'ARISS', url: ARISS_STATUS, said: 'APRS is currently active on 437.825 MHz.', statedOn: '2026-11-24', checkedOn: CHECKED, inUse: true },
          { by: 'ARISS', url: ARISS_CONTACT, said: 'UHF Packet Uplink and Downlink: 437.825', statedOn: null, checkedOn: CHECKED, inUse: null },
        ],
      },
      {
        hz: 437_800_000,
        mode: 'FM voice',
        use: 'Cross-band repeater downlink (uplink 145.990 MHz, 67 Hz tone)',
        operator: [
          {
            by: 'ARISS',
            url: ARISS_STATUS,
            said: 'Currently in voice repeater mode at the following frequencies: 145.990 MHz up {PL 67} and 437.800 MHz down.',
            statedOn: '2026-11-24',
            checkedOn: CHECKED,
            inUse: true,
          },
        ],
      },
      {
        hz: 145_800_000,
        mode: 'FM voice',
        use: 'Crew voice contacts, when the crew is on the air',
        operator: [{ by: 'ARISS', url: ARISS_CONTACT, said: 'Voice Downlink: 145.80 (Worldwide)', statedOn: null, checkedOn: CHECKED, inUse: null }],
      },
      {
        hz: 437_550_000,
        mode: 'SSTV, Robot36',
        use: 'Image events only, announced in advance',
        operator: [
          { by: 'ARISS', url: ARISS_CONTACT, said: 'SSTV Downlink 437.550 MHz with Robot36 mode and two minutes in between each image.', statedOn: null, checkedOn: CHECKED, inUse: null },
        ],
      },
      {
        hz: 145_825_000,
        mode: 'APRS packet, 1200 baud AFSK',
        use: 'Former packet downlink',
        operator: [
          { by: 'ARISS', url: ARISS_CONTACT, said: 'VHF Packet Uplink and Downlink: 145.825 (Worldwide)', statedOn: null, checkedOn: CHECKED, inUse: null },
          { by: 'ARISS', url: ARISS_STATUS, said: 'APRS is currently active on 437.825 MHz.', statedOn: '2026-11-24', checkedOn: CHECKED, inUse: false },
        ],
      },
    ],
  },
  {
    noradId: 27607,
    name: 'SO-50',
    geostationary: false,
    antenna: 'A handheld dual-band Yagi; the signal is weak on a whip.',
    downlinks: [{ hz: 436_795_000, mode: 'FM voice', use: 'FM repeater', operator: [] }],
  },
  {
    noradId: 44909,
    name: 'RS-44',
    geostationary: false,
    antenna: 'A handheld or fixed Yagi, and an SSB-capable receiver chain.',
    downlinks: [{ hz: 435_610_000, highHz: 435_670_000, mode: 'SSB and CW', use: 'Linear transponder passband', operator: [] }],
  },
  {
    noradId: 39444,
    name: 'AO-73 (FUNcube-1)',
    geostationary: false,
    antenna: 'A dipole or turnstile for 145.9 MHz.',
    downlinks: [{ hz: 145_935_000, mode: 'BPSK telemetry, 1200 baud', use: 'Telemetry beacon', operator: [] }],
  },
  {
    noradId: 43017,
    name: 'AO-91 (Fox-1B)',
    geostationary: false,
    antenna: 'A dipole or turnstile for 145.9 MHz.',
    downlinks: [{ hz: 145_960_000, mode: 'FM voice', use: 'FM repeater downlink', operator: [] }],
  },
  {
    noradId: 57166,
    name: 'Meteor-M N2-3',
    geostationary: false,
    antenna: 'A V-dipole or quadrifilar helix for 137 MHz.',
    downlinks: [
      { hz: 137_900_000, mode: 'LRPT, QPSK, 72 ksym/s', use: 'Weather imagery', operator: [] },
      { hz: 137_100_000, mode: 'LRPT, QPSK, 72 ksym/s', use: 'Weather imagery', operator: [] },
    ],
  },
  {
    noradId: 59051,
    name: 'Meteor-M N2-4',
    geostationary: false,
    antenna: 'A V-dipole or quadrifilar helix for 137 MHz.',
    downlinks: [
      { hz: 137_900_000, mode: 'LRPT, QPSK, 72 ksym/s', use: 'Weather imagery', operator: [] },
      { hz: 137_100_000, mode: 'LRPT, QPSK, 72 ksym/s', use: 'Weather imagery', operator: [] },
    ],
  },
  {
    noradId: 60133,
    name: 'GOES-19 (GOES East, 75.2°W)',
    geostationary: true,
    antenna: 'About a 1 m dish with a filtered L-band amplifier; Americas and the Atlantic only.',
    downlinks: [hrit()],
  },
  {
    noradId: 51850,
    name: 'GOES-18 (GOES West, 137.0°W)',
    geostationary: true,
    antenna: 'About a 1 m dish with a filtered L-band amplifier; Americas and the Pacific only.',
    downlinks: [hrit()],
  },
];

export const RADIO_IDS = RADIO_TARGETS.map((t) => t.noradId);

/** Crewed stations, by catalogue number: the primaries for close-approach screening. */
export const CREWED_STATIONS = [
  { noradId: 25544, name: 'International Space Station' },
  { noradId: 48274, name: 'Tiangong (Tianhe core module)' },
];

/** Range an RTL-SDR (R820T2 tuner) can tune, Hz. */
export const RTL_SDR_RANGE = { lowHz: 24_000_000, highHz: 1_766_000_000 };
