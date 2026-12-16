/**
 * CelesTrak's SATCAT owner codes ("sources") and their descriptions, from
 * https://celestrak.org/satcat/sources.php, read on 2026-12-11. These are
 * CelesTrak's own codes, not ISO country codes: "PRC" is China, "CIS" the
 * former Soviet Union and Russia, "ISS" the station's partners.
 */
export const OWNER_CODES_SOURCE = { url: 'https://celestrak.org/satcat/sources.php', readOn: '2026-12-11' };

export const OWNER_NAMES: Readonly<Record<string, string>> = {
  "AB": "Arab Satellite Communications Organization",
  "ABS": "Asia Broadcast Satellite",
  "AC": "Asia Satellite Telecommunications Company (ASIASAT)",
  "ALG": "Algeria",
  "ANG": "Angola",
  "ARGN": "Argentina",
  "ARM": "Republic of Armenia",
  "ASRA": "Austria",
  "AUS": "Australia",
  "AZER": "Azerbaijan",
  "BEL": "Belgium",
  "BELA": "Belarus",
  "BERM": "Bermuda",
  "BGD": "Peoples Republic of Bangladesh",
  "BHR": "The Kingdom of Bahrain",
  "BHUT": "The Kingdom of Bhutan",
  "BOL": "Bolivia",
  "BRAZ": "Brazil",
  "BUL": "Bulgaria",
  "BWA": "Republic of Botswana",
  "CA": "Canada",
  "CHBZ": "China/Brazil",
  "CHTU": "China/Türkiye",
  "CHLE": "Chile",
  "CIS": "Commonwealth of Independent States (former USSR)",
  "COL": "Colombia",
  "CRI": "Republic of Costa Rica",
  "CZCH": "Czech Republic (former Czechoslovakia)",
  "DEN": "Denmark",
  "DJI": "Republic of Djibouti",
  "ECU": "Ecuador",
  "EGYP": "Egypt",
  "ESA": "European Space Agency",
  "ESRO": "European Space Research Organization",
  "EST": "Estonia",
  "ETH": "Ethiopia",
  "EUME": "European Organization for the Exploitation of Meteorological Satellites (EUMETSAT)",
  "EUTE": "European Telecommunications Satellite Organization (EUTELSAT)",
  "FGER": "France/Germany",
  "FIN": "Finland",
  "FR": "France",
  "FRIT": "France/Italy",
  "GER": "Germany",
  "GHA": "Republic of Ghana",
  "GLOB": "Globalstar",
  "GREC": "Greece",
  "GRSA": "Greece/Saudi Arabia",
  "GUAT": "Guatemala",
  "HRV": "Republic of Croatia",
  "HUN": "Hungary",
  "IM": "International Mobile Satellite Organization (INMARSAT)",
  "IND": "India",
  "INDO": "Indonesia",
  "IRAN": "Iran",
  "IRAQ": "Iraq",
  "IRID": "Iridium",
  "IRL": "Ireland",
  "ISRA": "Israel",
  "ISRO": "Indian Space Research Organisation",
  "ISS": "International Space Station",
  "IT": "Italy",
  "ITSO": "International Telecommunications Satellite Organization (INTELSAT)",
  "JPN": "Japan",
  "KAZ": "Kazakhstan",
  "KEN": "Republic of Kenya",
  "LAOS": "Laos",
  "LKA": "Democratic Socialist Republic of Sri Lanka",
  "LTU": "Lithuania",
  "LUXE": "Luxembourg",
  "MA": "Morroco",
  "MALA": "Malaysia",
  "MCO": "Principality of Monaco",
  "MDA": "Republic of Moldova",
  "MEX": "Mexico",
  "MMR": "Republic of the Union of Myanmar",
  "MNE": "Montenegro",
  "MNG": "Mongolia",
  "MUS": "Mauritius",
  "NATO": "North Atlantic Treaty Organization",
  "NETH": "Netherlands",
  "NICO": "New ICO",
  "NIG": "Nigeria",
  "NKOR": "Democratic People's Republic of Korea",
  "NOR": "Norway",
  "NPL": "Federal Democratic Republic of Nepal",
  "NZ": "New Zealand",
  "O3B": "O3b Networks",
  "ORB": "ORBCOMM",
  "PAKI": "Pakistan",
  "PERU": "Peru",
  "POL": "Poland",
  "POR": "Portugal",
  "PRC": "People's Republic of China",
  "PRY": "Republic of Paraguay",
  "PRES": "People's Republic of China/European Space Agency",
  "QAT": "State of Qatar",
  "RASC": "RascomStar-QAF",
  "ROC": "Taiwan (Republic of China)",
  "ROM": "Romania",
  "RP": "Philippines (Republic of the Philippines)",
  "RWA": "Republic of Rwanda",
  "SAFR": "South Africa",
  "SAUD": "Saudi Arabia",
  "SDN": "Republic of Sudan",
  "SEAL": "Sea Launch",
  "SEN": "Republic of Senegal",
  "SES": "SES",
  "SGJP": "Singapore/Japan",
  "SING": "Singapore",
  "SKOR": "Republic of Korea",
  "SLB": "Solomon Islands",
  "SPN": "Spain",
  "STCT": "Singapore/Taiwan",
  "SVN": "Slovenia",
  "SWED": "Sweden",
  "SWTZ": "Switzerland",
  "TBD": "To Be Determined",
  "THAI": "Thailand",
  "TMMC": "Turkmenistan/Monaco",
  "TUN": "Republic of Tunisia",
  "TURK": "Türkiye",
  "UAE": "United Arab Emirates",
  "UK": "United Kingdom",
  "UKR": "Ukraine",
  "UNK": "Unknown",
  "URY": "Uruguay",
  "US": "United States",
  "USBZ": "United States/Brazil",
  "VAT": "Vatican City State",
  "VENZ": "Venezuela",
  "VTNM": "Vietnam",
  "ZWE": "Republic of Zimbabwe",
};

/**
 * The countries behind each owner code, ISO 3166-1 alpha-2, read by eye
 * from CelesTrak's descriptions above. Ownership is shared where the
 * description names two owners ("China/Brazil", and "People's Republic of
 * China/European Space Agency", whose second owner is no country): see
 * sharedOwner. Organisations (ESA, EUMETSAT, INTELSAT, the station's
 * partners) and companies have none. "CIS" stands for the former Soviet
 * Union and Russia together, and "CZCH" for the Czech Republic and the
 * former Czechoslovakia: both are given to today's state, and the country
 * page says so. ISRO is India's own agency.
 */
export const OWNER_COUNTRIES: Readonly<Record<string, readonly string[]>> = {
  ALG: ['DZ'], ANG: ['AO'], ARGN: ['AR'], ARM: ['AM'], ASRA: ['AT'], AUS: ['AU'], AZER: ['AZ'], BEL: ['BE'], BELA: ['BY'], BERM: ['BM'], BGD: ['BD'],
  BHR: ['BH'], BHUT: ['BT'], BOL: ['BO'], BRAZ: ['BR'], BUL: ['BG'], BWA: ['BW'], CA: ['CA'], CHBZ: ['CN', 'BR'], CHTU: ['CN', 'TR'], CHLE: ['CL'],
  CIS: ['RU'], COL: ['CO'], CRI: ['CR'], CZCH: ['CZ'], DEN: ['DK'], DJI: ['DJ'], ECU: ['EC'], EGYP: ['EG'], EST: ['EE'], ETH: ['ET'], FGER: ['FR', 'DE'],
  FIN: ['FI'], FR: ['FR'], FRIT: ['FR', 'IT'], GER: ['DE'], GHA: ['GH'], GREC: ['GR'], GRSA: ['GR', 'SA'], GUAT: ['GT'], HRV: ['HR'], HUN: ['HU'],
  IND: ['IN'], INDO: ['ID'], IRAN: ['IR'], IRAQ: ['IQ'], IRL: ['IE'], ISRA: ['IL'], ISRO: ['IN'], IT: ['IT'], JPN: ['JP'], KAZ: ['KZ'], KEN: ['KE'],
  LAOS: ['LA'], LKA: ['LK'], LTU: ['LT'], LUXE: ['LU'], MA: ['MA'], MALA: ['MY'], MCO: ['MC'], MDA: ['MD'], MEX: ['MX'], MMR: ['MM'], MNE: ['ME'],
  MNG: ['MN'], MUS: ['MU'], NETH: ['NL'], NIG: ['NG'], NKOR: ['KP'], NOR: ['NO'], NPL: ['NP'], NZ: ['NZ'], PAKI: ['PK'], PERU: ['PE'], POL: ['PL'],
  POR: ['PT'], PRC: ['CN'], PRY: ['PY'], PRES: ['CN'], QAT: ['QA'], ROC: ['TW'], ROM: ['RO'], RP: ['PH'], RWA: ['RW'], SAFR: ['ZA'], SAUD: ['SA'],
  SDN: ['SD'], SEN: ['SN'], SGJP: ['SG', 'JP'], SING: ['SG'], SKOR: ['KR'], SLB: ['SB'], SPN: ['ES'], STCT: ['SG', 'TW'], SVN: ['SI'], SWED: ['SE'],
  SWTZ: ['CH'], THAI: ['TH'], TMMC: ['TM', 'MC'], TUN: ['TN'], TURK: ['TR'], UAE: ['AE'], UK: ['GB'], UKR: ['UA'], URY: ['UY'], US: ['US'],
  USBZ: ['US', 'BR'], VAT: ['VA'], VENZ: ['VE'], VTNM: ['VN'], ZWE: ['ZW'],
  JOR: ['JO'], KWT: ['KW'], SVK: ['SK'], UGA: ['UG'],
};

/**
 * Codes the catalogue uses that CelesTrak's list of owners does not define
 * (checked again on 2026-12-16). Each is the ISO 3166-1 alpha-3 code of the
 * country whose satellites carry it, read as such: JY1SAT is Jordan's,
 * KUWAITSAT-1 Kuwait's, SKCUBE and GRBALPHA Slovakia's, PEARLAFRICASAT-1
 * Uganda's.
 */
export const OWNER_UNDEFINED: ReadonlySet<string> = new Set(['JOR', 'KWT', 'SVK', 'UGA']);

/** True where CelesTrak's description of the owner names two owners. */
export const sharedOwner = (code: string): boolean => (OWNER_NAMES[code] ?? '').includes('/');

