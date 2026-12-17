/**
 * Each list's own words for a country, to ISO 3166-1 alpha-2. OFAC and the
 * UK write names, never codes; the EU gives its own codes beside its names,
 * and those are used as given.
 *
 * Built from every country, nationality and flag in the full lists of
 * 16 December 2026 (OFAC 215 names, the UK 143), each matched with the
 * countrycode name patterns (Arel-Bundock and others) and read by eye.
 * Kosovo is XK, as Natural Earth gives it. A name that is not here is not
 * guessed: the record keeps it, with no code, and the country page counts it
 * as not placed.
 *
 * Left out on purpose:
 * - Regions OFAC names without a country, some of them disputed: Crimea,
 *   Kashmir, Jammu and Kashmir, Kafia Kingi, the Commonwealth of Independent
 *   States. Tesserae does not assign them.
 * - Flags OFAC calls false ("Botswana False", "Mozambique (False)"): a ship
 *   that falsely claims a flag is not that country's ship.
 * - "Unknown" and "None Identified".
 */
export const OFAC_COUNTRY: Readonly<Record<string, string>> = {
  'Afghanistan': 'AF', 'Albania': 'AL', 'Algeria': 'DZ', 'Angola': 'AO', 'Antigua & Barbuda': 'AG', 'Antigua and Barbuda': 'AG', 'Argentina': 'AR',
  'Armenia': 'AM', 'Aruba': 'AW', 'Australia': 'AU', 'Austria': 'AT', 'Azerbaijan': 'AZ', 'Bahamas': 'BS', 'Bahamas, The': 'BS', 'Bahrain': 'BH',
  'Bangladesh': 'BD', 'Barbados': 'BB', 'Belarus': 'BY', 'Belgium': 'BE', 'Belize': 'BZ', 'Benin': 'BJ', 'Bermuda': 'BM', 'Bolivia': 'BO',
  'Bosnia and Herzegovina': 'BA', 'Brazil': 'BR', 'British Virgin Islands': 'VG', 'Bulgaria': 'BG', 'Burkina Faso': 'BF', 'Burma': 'MM',
  'Cabo Verde': 'CV', 'Cambodia': 'KH', 'Cameroon': 'CM', 'Canada': 'CA', 'Cayman Islands': 'KY', 'Central African Republic': 'CF', 'Chad': 'TD',
  'Chile': 'CL', 'China': 'CN', 'Colombia': 'CO', 'Comoros': 'KM', 'Congo, Democratic Republic of the': 'CD', 'Congo, Republic of the': 'CG',
  'Cook Islands': 'CK', 'Costa Rica': 'CR', 'Cote d Ivoire': 'CI', 'Croatia': 'HR', 'Cuba': 'CU', 'Curacao': 'CW', 'Cyprus': 'CY',
  'Czech Republic': 'CZ', 'Democratic People\'s Republic of Korea': 'KP', 'Denmark': 'DK', 'Djibouti': 'DJ', 'Dominica': 'DM',
  'Dominican Republic': 'DO', 'Ecuador': 'EC', 'Egypt': 'EG', 'El Salvador': 'SV', 'Equatorial Guinea': 'GQ', 'Eritrea': 'ER', 'Estonia': 'EE',
  'Eswatini': 'SZ', 'Ethiopia': 'ET', 'Fiji': 'FJ', 'Finland': 'FI', 'France': 'FR', 'Gabon': 'GA', 'Gambia': 'GM', 'Georgia': 'GE', 'Germany': 'DE',
  'Ghana': 'GH', 'Gibraltar': 'GI', 'Greece': 'GR', 'Guatemala': 'GT', 'Guernsey': 'GG', 'Guinea': 'GN', 'Guinea-Bissau': 'GW', 'Guyana': 'GY',
  'Haiti': 'HT', 'Honduras': 'HN', 'Hong Kong': 'HK', 'Hungary': 'HU', 'Iceland': 'IS', 'India': 'IN', 'Indonesia': 'ID', 'Iran': 'IR', 'Iraq': 'IQ',
  'Ireland': 'IE', 'Israel': 'IL', 'Italy': 'IT', 'Jamaica': 'JM', 'Japan': 'JP', 'Jersey': 'JE', 'Jordan': 'JO', 'Kazakhstan': 'KZ', 'Kenya': 'KE',
  'Kiribati': 'KI', 'Korea, North': 'KP', 'Korea, South': 'KR', 'Kosovo': 'XK', 'Kuwait': 'KW', 'Kyrgyzstan': 'KG', 'Laos': 'LA', 'Latvia': 'LV',
  'Lebanon': 'LB', 'Liberia': 'LR', 'Libya': 'LY', 'Liechtenstein': 'LI', 'Lithuania': 'LT', 'Luxembourg': 'LU', 'Macau': 'MO', 'Madagascar': 'MG',
  'Malaysia': 'MY', 'Maldives': 'MV', 'Mali': 'ML', 'Malta': 'MT', 'Man, Isle of': 'IM', 'Marshall Islands': 'MH', 'Mauritania': 'MR',
  'Mauritius': 'MU', 'Mexico': 'MX', 'Moldova': 'MD', 'Monaco': 'MC', 'Mongolia': 'MN', 'Montenegro': 'ME', 'Morocco': 'MA', 'Mozambique': 'MZ',
  'Namibia': 'NA', 'Netherlands': 'NL', 'New Zealand': 'NZ', 'Nicaragua': 'NI', 'Niger': 'NE', 'Nigeria': 'NG',
  'North Macedonia, The Republic of': 'MK', 'Norway': 'NO', 'Oman': 'OM', 'PANAMA': 'PA', 'Pakistan': 'PK', 'Palau': 'PW', 'Palestinian': 'PS',
  'Panama': 'PA', 'Paraguay': 'PY', 'Peru': 'PE', 'Philippines': 'PH', 'Poland': 'PL', 'Portugal': 'PT', 'Qatar': 'QA', 'Region: Gaza': 'PS',
  'Region: Iran': 'IR', 'Region: North Gaza': 'PS', 'Region: Northern Gaza': 'PS', 'Region: Northern Mali': 'ML', 'Region: Russia': 'RU',
  'Region: West Bank': 'PS', 'Republic of Palau': 'PW', 'Romania': 'RO', 'Russia': 'RU', 'Rwanda': 'RW', 'Saint Kitts and Nevis': 'KN',
  'Saint Lucia': 'LC', 'Saint Vincent and the Grenadines': 'VC', 'Samoa': 'WS', 'San Marino': 'SM', 'Sao Tome & Principe': 'ST',
  'Sao Tome and Principe': 'ST', 'Saudi Arabia': 'SA', 'Senegal': 'SN', 'Serbia': 'RS', 'Seychelles': 'SC', 'Sierra Leone': 'SL', 'Singapore': 'SG',
  'Sint Maarten': 'SX', 'Slovakia': 'SK', 'Slovenia': 'SI', 'Somalia': 'SO', 'South Africa': 'ZA', 'South Sudan': 'SS', 'Spain': 'ES',
  'Sri Lanka': 'LK', 'St Kitts & Nevis': 'KN', 'St. Kitts & Nevis': 'KN', 'St. Kitts and Nevis': 'KN', 'St. Vincent and Grenadines': 'VC',
  'St. Vincent and the Grenadines': 'VC', 'Sudan': 'SD', 'Suriname': 'SR', 'Sweden': 'SE', 'Switzerland': 'CH', 'Syria': 'SY', 'Taiwan': 'TW',
  'Tajikistan': 'TJ', 'Tanzania': 'TZ', 'Thailand': 'TH', 'The Gambia': 'GM', 'Togo': 'TG', 'Trinidad and Tobago': 'TT', 'Tunisia': 'TN',
  'Turkey': 'TR', 'Turkmenistan': 'TM', 'Tuvalu': 'TV', 'Uganda': 'UG', 'Ukraine': 'UA', 'United Arab Emirates': 'AE', 'United Kingdom': 'GB',
  'United States': 'US', 'Uruguay': 'UY', 'Uzbekistan': 'UZ', 'Vanuatu': 'VU', 'Venezuela': 'VE', 'Vietnam': 'VN', 'Virgin Islands, British': 'VG',
  'West Bank': 'PS', 'Yemen': 'YE', 'Zambia': 'ZM', 'Zimbabwe': 'ZW',
};

export const UK_COUNTRY: Readonly<Record<string, string>> = {
  'Afghanistan': 'AF', 'Albania': 'AL', 'Algeria': 'DZ', 'Angola': 'AO', 'Antigua and Barbuda': 'AG', 'Armenia': 'AM', 'Australia': 'AU',
  'Austria': 'AT', 'Azerbaijan': 'AZ', 'Bangladesh': 'BD', 'Barbados': 'BB', 'Belarus': 'BY', 'Belgium': 'BE', 'Belize': 'BZ',
  'Bosnia and Herzegovina': 'BA', 'Brazil': 'BR', 'Bulgaria': 'BG', 'Cambodia': 'KH', 'Cameroon': 'CM', 'Canada': 'CA', 'Cape Verde': 'CV',
  'Central African Republic': 'CF', 'Chad': 'TD', 'China': 'CN', 'Colombia': 'CO', 'Comoros': 'KM', 'Congo': 'CG',
  'Congo (Democratic Republic)': 'CD', 'Cook Islands': 'CK', 'Croatia': 'HR', 'Cuba': 'CU', 'Cyprus': 'CY', 'DPRK': 'KP', 'Djibouti': 'DJ',
  'Dominica': 'DM', 'Egypt': 'EG', 'El Salvador': 'SV', 'Equatorial Guinea': 'GQ', 'Eritrea': 'ER', 'Estonia': 'EE', 'Ethiopia': 'ET',
  'Finland': 'FI', 'France': 'FR', 'Gabon': 'GA', 'Georgia': 'GE', 'Germany': 'DE', 'Greece': 'GR', 'Guatemala': 'GT', 'Guinea': 'GN',
  'Guinea-Bissau': 'GW', 'Haiti': 'HT', 'Honduras': 'HN', 'India': 'IN', 'Indonesia': 'ID', 'Iran': 'IR', 'Iraq': 'IQ', 'Ireland': 'IE',
  'Israel': 'IL', 'Italy': 'IT', 'Jordan': 'JO', 'Kazakhstan': 'KZ', 'Kenya': 'KE', 'Kosovo': 'XK', 'Kuwait': 'KW', 'Kyrgyzstan': 'KG', 'Laos': 'LA',
  'Latvia': 'LV', 'Lebanon': 'LB', 'Liberia': 'LR', 'Libya': 'LY', 'Liechtenstein': 'LI', 'Lithuania': 'LT', 'Luxembourg': 'LU', 'Malaysia': 'MY',
  'Mali': 'ML', 'Malta': 'MT', 'Marshall Islands': 'MH', 'Mauritania': 'MR', 'Mauritius': 'MU', 'Moldova': 'MD', 'Montenegro': 'ME', 'Morocco': 'MA',
  'Mozambique': 'MZ', 'Myanmar': 'MM', 'Netherlands': 'NL', 'New Zealand': 'NZ', 'Nicaragua': 'NI', 'Niger': 'NE', 'Nigeria': 'NG',
  'North Korea': 'KP', 'Norway': 'NO', 'Occupied Palestinian Territories': 'PS', 'Oman': 'OM', 'Pakistan': 'PK', 'Palau': 'PW', 'Palestinian': 'PS',
  'Panama': 'PA', 'Philippines': 'PH', 'Poland': 'PL', 'Portugal': 'PT', 'Qatar': 'QA', 'Romania': 'RO', 'Russia': 'RU', 'Rwanda': 'RW',
  'San Marino': 'SM', 'Saudi Arabia': 'SA', 'Senegal': 'SN', 'Serbia': 'RS', 'Sierra Leone': 'SL', 'Singapore': 'SG', 'Slovakia': 'SK',
  'Somalia': 'SO', 'South Africa': 'ZA', 'South Korea': 'KR', 'South Sudan': 'SS', 'Spain': 'ES', 'Sri Lanka': 'LK', 'St Kitts and Nevis': 'KN',
  'St Lucia': 'LC', 'St Vincent': 'VC', 'Sudan': 'SD', 'Sweden': 'SE', 'Switzerland': 'CH', 'Syria': 'SY', 'Tajikistan': 'TJ', 'Tanzania': 'TZ',
  'Thailand': 'TH', 'The Gambia': 'GM', 'Togo': 'TG', 'Trinidad and Tobago': 'TT', 'Tunisia': 'TN', 'Turkey': 'TR', 'Uganda': 'UG', 'Ukraine': 'UA',
  'United Arab Emirates': 'AE', 'United Kingdom': 'GB', 'United States': 'US', 'Uzbekistan': 'UZ', 'Vanuatu': 'VU', 'Venezuela': 'VE',
  'Vietnam': 'VN', 'Yemen': 'YE', 'Zimbabwe': 'ZW',
};

/**
 * The UN writes its own official short names (the M49 names: "Iran (Islamic
 * Republic of)", "Türkiye"). Every name in the list of 17 December 2026 is
 * here, with the UN's names for other states that its lists have named or
 * may name. "former Soviet Union" is left out on purpose: no state answers
 * to it today.
 */
export const UN_COUNTRY: Readonly<Record<string, string>> = {
  'Afghanistan': 'AF', 'Albania': 'AL', 'Algeria': 'DZ', 'Angola': 'AO', 'Armenia': 'AM', 'Australia': 'AU', 'Austria': 'AT', 'Azerbaijan': 'AZ',
  'Bahrain': 'BH', 'Bangladesh': 'BD', 'Belarus': 'BY', 'Belgium': 'BE', 'Benin': 'BJ', 'Bolivia (Plurinational State of)': 'BO',
  'Bosnia and Herzegovina': 'BA', 'British Virgin Islands': 'VG', 'Bulgaria': 'BG', 'Burkina Faso': 'BF', 'Burundi': 'BI', 'Cambodia': 'KH',
  'Cameroon': 'CM', 'Canada': 'CA', 'Central African Republic': 'CF', 'Chad': 'TD', 'China': 'CN',
  'China, Hong Kong Special Administrative Region': 'HK', 'China, Macao Special Administrative Region': 'MO', 'Colombia': 'CO', 'Comoros': 'KM',
  'Congo': 'CG', 'Côte d’Ivoire': 'CI', "Côte d'Ivoire": 'CI', 'Cuba': 'CU', 'Cyprus': 'CY', 'Czechia': 'CZ',
  "Democratic People's Republic of Korea": 'KP', 'Democratic Republic of the Congo': 'CD', 'Denmark': 'DK', 'Djibouti': 'DJ', 'Egypt': 'EG',
  'Eritrea': 'ER', 'Ethiopia': 'ET', 'France': 'FR', 'Gabon': 'GA', 'Gambia': 'GM', 'Georgia': 'GE', 'Germany': 'DE', 'Ghana': 'GH',
  'Greece': 'GR', 'Guinea': 'GN', 'Guinea-Bissau': 'GW', 'Haiti': 'HT', 'India': 'IN', 'Indonesia': 'ID', 'Iran (Islamic Republic of)': 'IR',
  'Iraq': 'IQ', 'Ireland': 'IE', 'Israel': 'IL', 'Italy': 'IT', 'Japan': 'JP', 'Jordan': 'JO', 'Kazakhstan': 'KZ', 'Kenya': 'KE', 'Kuwait': 'KW',
  'Kyrgyzstan': 'KG', "Lao People's Democratic Republic": 'LA', 'Lebanon': 'LB', 'Liberia': 'LR', 'Libya': 'LY', 'Liechtenstein': 'LI',
  'Malaysia': 'MY', 'Maldives': 'MV', 'Mali': 'ML', 'Malta': 'MT', 'Marshall Islands': 'MH', 'Mauritania': 'MR', 'Mongolia': 'MN', 'Morocco': 'MA',
  'Mozambique': 'MZ', 'Myanmar': 'MM', 'Netherlands': 'NL', 'Netherlands (Kingdom of the)': 'NL', 'Niger': 'NE', 'Nigeria': 'NG', 'Norway': 'NO',
  'Oman': 'OM', 'Pakistan': 'PK', 'Panama': 'PA', 'Philippines': 'PH', 'Qatar': 'QA', 'Republic of Korea': 'KR', 'Republic of Moldova': 'MD',
  'Russian Federation': 'RU', 'Rwanda': 'RW', 'Saudi Arabia': 'SA', 'Senegal': 'SN', 'Serbia': 'RS', 'Sierra Leone': 'SL', 'Singapore': 'SG',
  'Somalia': 'SO', 'South Africa': 'ZA', 'South Sudan': 'SS', 'Spain': 'ES', 'Sri Lanka': 'LK', 'State of Palestine': 'PS', 'Sudan': 'SD',
  'Sweden': 'SE', 'Switzerland': 'CH', 'Syrian Arab Republic': 'SY', 'Tajikistan': 'TJ', 'Thailand': 'TH', 'Togo': 'TG',
  'Trinidad and Tobago': 'TT', 'Tunisia': 'TN', 'Türkiye': 'TR', 'Turkey': 'TR', 'Turkmenistan': 'TM', 'Uganda': 'UG', 'Ukraine': 'UA',
  'United Arab Emirates': 'AE', 'United Kingdom of Great Britain and Northern Ireland': 'GB', 'United Republic of Tanzania': 'TZ',
  'United States of America': 'US', 'Uzbekistan': 'UZ', 'Venezuela (Bolivarian Republic of)': 'VE', 'Viet Nam': 'VN', 'Yemen': 'YE',
  'Zambia': 'ZM', 'Zimbabwe': 'ZW',
};
