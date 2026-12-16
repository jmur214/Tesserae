/**
 * Gleditsch and Ward state numbers, as UCDP codes the country of each event,
 * to ISO 3166-1 alpha-2. Current states only, microstates included; Kosovo
 * is XK, the user-assigned code Natural Earth also gives it.
 *
 * Two numbers differ from the Correlates of War list that many tables use:
 * 260 is Germany (the Federal Republic, continued after 1990) and 678 is
 * Yemen (North Yemen, continued after unification), as UCDP writes
 * "Yemen (North Yemen)". Serbia is 340 in Gleditsch and Ward's list after
 * 2006 and 345 in UCDP's, "Serbia (Yugoslavia)": both are kept. Vietnam is
 * 816, as UCDP writes "Vietnam (North Vietnam)". Palestine has no number:
 * UCDP codes events in Gaza and the West Bank to Israel (666), and the
 * country page says so.
 *
 * Checked against the countrycode crosswalk (Arel-Bundock and others) for
 * every state it maps, and against where UCDP placed its events: see
 * apps/server/test/country-codes.test.ts.
 */
export const GW_TO_ISO2: Readonly<Record<number, string>> = {
  2: 'US', 20: 'CA', 31: 'BS', 40: 'CU', 41: 'HT', 42: 'DO', 51: 'JM', 52: 'TT', 53: 'BB', 54: 'DM', 55: 'GD', 56: 'LC', 57: 'VC', 58: 'AG', 60: 'KN',
  70: 'MX', 80: 'BZ', 90: 'GT', 91: 'HN', 92: 'SV', 93: 'NI', 94: 'CR', 95: 'PA',
  100: 'CO', 101: 'VE', 110: 'GY', 115: 'SR', 130: 'EC', 135: 'PE', 140: 'BR', 145: 'BO', 150: 'PY', 155: 'CL', 160: 'AR', 165: 'UY',
  200: 'GB', 205: 'IE', 210: 'NL', 211: 'BE', 212: 'LU', 220: 'FR', 221: 'MC', 223: 'LI', 225: 'CH', 230: 'ES', 232: 'AD', 235: 'PT',
  260: 'DE', 290: 'PL', 305: 'AT', 310: 'HU', 316: 'CZ', 317: 'SK', 325: 'IT', 331: 'SM', 338: 'MT', 339: 'AL', 341: 'ME', 343: 'MK', 344: 'HR',
  340: 'RS', 345: 'RS', 346: 'BA', 347: 'XK', 349: 'SI', 350: 'GR', 352: 'CY', 355: 'BG', 359: 'MD', 360: 'RO', 365: 'RU', 366: 'EE', 367: 'LV', 368: 'LT',
  369: 'UA', 370: 'BY', 371: 'AM', 372: 'GE', 373: 'AZ', 375: 'FI', 380: 'SE', 385: 'NO', 390: 'DK', 395: 'IS',
  402: 'CV', 403: 'ST', 404: 'GW', 411: 'GQ', 420: 'GM', 432: 'ML', 433: 'SN', 434: 'BJ', 435: 'MR', 436: 'NE', 437: 'CI', 438: 'GN', 439: 'BF',
  450: 'LR', 451: 'SL', 452: 'GH', 461: 'TG', 471: 'CM', 475: 'NG', 481: 'GA', 482: 'CF', 483: 'TD', 484: 'CG', 490: 'CD',
  500: 'UG', 501: 'KE', 510: 'TZ', 516: 'BI', 517: 'RW', 520: 'SO', 522: 'DJ', 530: 'ET', 531: 'ER', 540: 'AO', 541: 'MZ', 551: 'ZM', 552: 'ZW',
  553: 'MW', 560: 'ZA', 565: 'NA', 570: 'LS', 571: 'BW', 572: 'SZ', 580: 'MG', 581: 'KM', 590: 'MU', 591: 'SC',
  600: 'MA', 615: 'DZ', 616: 'TN', 620: 'LY', 625: 'SD', 626: 'SS', 630: 'IR', 640: 'TR', 645: 'IQ', 651: 'EG', 652: 'SY', 660: 'LB', 663: 'JO',
  666: 'IL', 670: 'SA', 678: 'YE', 690: 'KW', 692: 'BH', 694: 'QA', 696: 'AE', 698: 'OM',
  700: 'AF', 701: 'TM', 702: 'TJ', 703: 'KG', 704: 'UZ', 705: 'KZ', 710: 'CN', 712: 'MN', 713: 'TW', 731: 'KP', 732: 'KR', 740: 'JP',
  750: 'IN', 760: 'BT', 770: 'PK', 771: 'BD', 775: 'MM', 780: 'LK', 781: 'MV', 790: 'NP', 800: 'TH', 811: 'KH', 812: 'LA', 816: 'VN',
  820: 'MY', 830: 'SG', 835: 'BN', 840: 'PH', 850: 'ID', 860: 'TL',
  900: 'AU', 910: 'PG', 920: 'NZ', 935: 'VU', 940: 'SB', 946: 'KI', 947: 'TV', 950: 'FJ', 955: 'TO', 970: 'NR', 983: 'MH', 986: 'PW', 987: 'FM', 990: 'WS',
};

/**
 * FIPS 10-4 codes GDELT writes that Natural Earth gives no feature: Israel,
 * Norway and South Sudan carry no FIPS code there, and Natural Earth's one
 * Palestine feature stands for both FIPS's Gaza Strip and West Bank.
 */
export const FIPS_ADDED: Readonly<Record<string, string>> = { IS: 'IL', NO: 'NO', OD: 'SS', GZ: 'PS', WE: 'PS' };

/**
 * The countries each of Natural Earth's breakaway and disputed areas names in
 * its note ("Admin. by Russia; Claimed by Ukraine"), or as sovereign where
 * the note is empty, by Natural Earth's own feature ID. Read by eye from
 * assets/basemap/disputed-50m.geojson; the page shows the note itself.
 */
export const DISPUTED_PARTIES: Readonly<Record<string, readonly string[]>> = {
  B35: ['GE'], B13: ['SD', 'SS'], B07: ['CN', 'IN'], B38: ['AZ'], B00: ['IN', 'CN'], B02: ['IN', 'CN'], B15: ['GY', 'SR'], B89: ['RU', 'UA'],
  B03: ['IN', 'CN'], C02: ['UA'], B08: ['PK', 'IN'], B16: ['IL', 'SY'], B17: ['KE', 'SS'], B05: ['IN', 'PK'], C01: ['IN', 'PK'], B29: ['RU', 'JP'],
  B14: ['FR', 'SR'], C03: ['UA'], B20: ['CY'], C04: ['MY'], B04: ['IN', 'CN'], B06: ['CN', 'PK', 'IN'], B45: ['PK', 'IN'], B30: ['SO'], B37: ['GE'],
  B01: ['IN', 'CN'], B36: ['MD'], B19: ['MA', 'EH'],
};
