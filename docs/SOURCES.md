# Tesserae — source register

*Checked 2026-12-11; M4's and M5's sources checked or re-checked 2026-12-16; DShield, Radware and the candidates from Bellingcat's toolkit checked 2026-12-21. Companion to [PLAN.md](PLAN.md).*

Every source considered for the platform: what it is for, how it is reached,
whether a real sample may be committed to this public repo, and what was found
when it was checked.

## How to read this

**Status**

| Value | Meaning |
|---|---|
| Live | Working as expected |
| Changed | Working, but access, format or terms changed recently. Naive code breaks. |
| Degraded | Reachable but thin, stale or restricted |
| Dead | Gone, frozen or not obtainable. Not used. |

**Evidence**, in brackets after the status

| Tag | Meaning |
|---|---|
| D | Fetched during this check. Dates are the data's own, not the fetch time. |
| S | From the provider's documentation or a search result. Not fetched. |
| U | Could not be verified. Treat as an assumption until M0 captures a sample. |

**Sample in repo**

| Value | Meaning |
|---|---|
| Yes | Terms allow redistribution. Attribution or share-alike is noted where required. |
| Local only | Terms forbid redistribution. Samples live in a git-ignored folder on your machine. |
| To settle | Terms not found or not read. Resolved in M0 before anything is committed. |

Most checks below went through web-fetch tools, which sometimes served copies
weeks old. That is why every entry is tagged. Later on 2026-12-11 the build
environment was given access to the M1 sources, and those were then fetched
directly; their entries say "re-checked directly". M0 re-captures everything
else as it is built.

## Keys worth registering

All are free. None is required: the app is complete without any of them.

**Register first.** Each unlocks a core panel that has no keyless equal.

| # | Key | Unlocks | Needed from |
|---|---|---|---|
| 1 | abuse.ch Auth-Key | ThreatFox, URLhaus, MalwareBazaar: the main attacker-infrastructure data. Mandatory since October 2026. | M4 |
| 2 | ransomware.live key | The supported API. The keyless one is frozen and delayed. | M4 |
| 3 | Space-Track account | Element history for manoeuvre detection, decay and re-entry messages, public conjunction messages | M3 |
| 4 | Cloudflare Radar token | Outage annotations, routing hijacks and leaks | M1 |
| 5 | GitHub token (read-only, public data) | Security advisories on space-software repositories, higher rate limits | M2 |

**Register when the milestone arrives.**

| Key | Unlocks | Needed from |
|---|---|---|
| NASA FIRMS key, Earthdata login | Hotspot area queries; measured night lights | M6, M8 |
| adsb.lol key | Doubles the live interference sampling allowance | M5 |
| AbuseIPDB, VirusTotal, OTX, urlscan.io | Deeper lookups in Investigate | M4 |
| Global Fishing Watch token | Vessels that go dark | M8 |
| BarentsWatch client | Live AIS in Norwegian waters | M8 |
| Copernicus Data Space account | Full Sentinel archive | M8 |
| EUMETSAT account (Data Store) | Meteosat infrared over Europe, Africa, the Middle East and the Indian Ocean. Accept the licences “Meteosat > 1 hr latency & Metop” and, for personal use, “Meteosat < 1 hr latency”; then save the username and password as `EUMETSAT_USERNAME` and `EUMETSAT_PASSWORD` (a password used nowhere else: it opens the whole account) | M8 |
| NVD API key | Only if calling the API instead of the mirror | M2 |
| UCDP token | Only if the API is preferred to the bulk files. Requested by email; allow a week. | M5 |
| Mastodon token | Social monitoring beyond Bluesky (not used) | M8 |
| VulnCheck community token | Broader exploited list, run time only | M2 |
| Companies House key | UK company records | M8 |

**Not worth it.** OpenSky (licence clause, no integrity data), ACLED (no API
for individuals), OpenSanctions API (paid; use bulk files), GreyNoise
community (10 lookups a day), PhishTank (registration closed), OpenCorporates
(paid), aprs.fi (terms forbid collecting), FAA NOTAM service, Cisco openVuln.

---

## Cyber

### Vulnerabilities

Two findings reshape this area:

- **NVD is no longer the backbone.** Since 2026-04-15 NIST enriches only
  vulnerabilities that are on the exploited list or in federal-use and critical
  software. In the mirror, 60% of 2026 records have no product identifiers.
  That is policy, not backlog. The CVE Program's own record list is the
  backbone, and it already contains CISA's exploitation assessments.
- **CVE identifiers now run to six digits.** `CVE-2026-149694` is real. About
  110,000 CVEs were published in 2026. Fixed-width patterns and text sorting
  break.

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| CVE List V5 (`CVEProject/cvelistV5`) | Backbone: every record, with CISA's assessment (exploitation, automatable, impact) in the same file | GitHub (reachable from the build environment) | Yes, reproducing the CVE copyright notice | Live (D) | Updated about every 7 minutes. Hourly delta archives are about 1 MB. The full baseline is 697 MB and its file name ends `.zip.zip`. A record published the previous day had no CISA assessment yet: allow for lag. |
| CISA KEV (mirror `cisagov/kev-data`) | Exploited-in-the-wild list | GitHub mirror reachable; primary at cisa.gov | Yes (CC0) | Changed (D) | 1,825 entries. A new `forensicTriage` field shifts the CSV columns. Ransomware use is the string "Known" or "Unknown". Due dates are now as short as 3 days. The mirror trails the primary by about 3 hours. |
| EPSS (`empiricalsec/epss_scores`; FIRST API) | Exploitation probability and its movement | GitHub archive reachable. API keyless, not for bulk. | To settle: no formal open licence. A small attributed extract at most. | Changed (D) | The download host moved. Line 1 of the file is a comment carrying the model version. **Model v5 arrived 2026-06-15 and shifted every score that day**, so trend charts must mark the break. The API returns numbers as strings. 425,600 rows. **M2:** Log4Shell went from 0.94358 on 14 June to 0.99999 on 15 June: the method, not the world. Movement is read from the file 30 days earlier, and a history is sampled every 14 days plus both sides of each model change. A score of 0.99999 is shown as 99.9%, never 100%. |
| NVD (API; `fkie-cad` mirror) | Enrichment where it exists: product identifiers, severity scores | Mirror on GitHub. API keyless or free key. | Yes, displaying the NVD notice | Degraded (D/S) | "Deferred" means never scheduled. Mass modification-date bumps (2026-04-28, 2026-06-17) defeat naive incremental sync. New `affected` and `ssvcV203` keys break strict parsers. The mirror wraps records differently from the API. **M2:** read one record at a time from the mirror (`CVE-<year>/CVE-<year>-<sequence less its last two digits>xx/`), only for the vulnerabilities worth a request each. `lastModified` carries no zone; it is UTC. |
| CISA Vulnrichment repository | Not ingested separately | | | Live, redundant (D) | The same data is inside the CVE records. |
| CISA advisories (`cisagov/CSAF`) | Government advisories, including industrial control systems | GitHub | Yes (US government work) | Live (D) | 4,036 industrial advisories. `changes.csv` is newest first. |
| Vendor advisories in CSAF | Microsoft, Red Hat, Cisco, Siemens, SUSE and others | Keyless | Per vendor: Red Hat and SUSE are CC BY 4.0, others unstated | Live (S) | One generic client covers them all. Fortinet, Ivanti, Citrix and Palo Alto publish no CSAF. |
| Metasploit module metadata | Exploit evidence: maintained framework | GitHub | Yes (BSD-3), metadata only | Live (D) | 3,234 CVEs across 7,290 modules. **M2:** only `exploit` modules count as weaponisation; `auxiliary` modules are scanners and harvesters. `mod_time` is `YYYY-MM-DD HH:MM:SS +0000`. `post_auth` marks modules that need a session. Bundled: 656 modules. |
| nuclei-templates index | Exploit evidence: maintained scanner templates | GitHub | Yes (MIT) | Live (D) | One JSON object per line. 4,962 entries. **M2:** the index carries no dates at all, so its data time is shown as "not stated" rather than invented. Bundled: 582 lines. |
| nomi-sec/PoC-in-GitHub | Exploit evidence: public proof-of-concept repositories | GitHub | Yes (CC0) | Live (D) | Noisy: includes scanners and fakes. Graded below framework evidence. **M2:** read from the README index (about 8 MB, undated, one heading per CVE). Never sets a tier on its own. Bundled: 1,013 sections. |
| ExploitDB | Historical exploit evidence only | GitLab | To settle | Degraded (D) | 235 entries dated 2026. The repository commits daily while its content barely moves. Not a freshness signal. |
| OSV (Google storage) | Maps vulnerabilities to source repositories; open-source package coverage | Keyless (reachable from the build environment) | Per source database | Live (D) | The full archive is 3.3 GB. Use the modification index and per-ecosystem files. **M2:** the `GIT` ecosystem archive (237 MB) is streamed one member at a time and only records naming a watched repository are kept: 147 records, 144 distinct CVEs on 2026-12-11. Three of them are PyPI records aliasing a CVE already held. |
| GitHub Advisory Database | Package advisories | GitHub | Yes (CC BY 4.0) | Live (D) | Advisories filed on C and C++ project repositories are absent, including NASA CryptoLib's. |
| ENISA EUVD | European view, merged exploited list | Keyless | To settle | Live (S) | Dates are prose strings. EPSS is on a 0–100 scale. |
| VulnCheck community | Broader exploited list | Free account | Local only: terms forbid free or open redistribution | Live (S) | Run time only, with your token. |

Exploit code itself is never stored or committed. Only the fact, source and
date of its existence.

### Actors and frameworks

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| MITRE ATT&CK v20.1 | Groups, software, techniques | GitHub | Yes, with the MITRE notice | Changed (D) | v18 removed per-technique detection text and data sources. v19 split Defense Evasion in two, so there are 15 tactics. Revoked techniques must be followed to their successors. 178 groups. No country field. |
| MISP galaxy `threat-actor` | Country, suspected sponsor, victims, sectors, aliases | GitHub | Yes (CC0) | Live (D) | 1,132 actors. Under half have a country. The link to ATT&CK groups is explicit for only some entries, so the rest stay separate entities. |
| Aerospace SPARTA v4.0.1 | Attack techniques against space systems | Keyless download; mirrored in MISP galaxy | Yes, with the Aerospace notice | Changed (S/D) | v4.0 (2026-08) added the ground segment and renumbered some items. The mirror does not record which version it holds. |
| ESA SPACE-SHIELD | Second space framework | Keyless download | To settle | Unverified (S) | |
| MITRE EMB3D | Threat model for embedded devices | GitHub | To settle | Live (D) | Candidate. Relevant to flight hardware. |

### Space-software vulnerabilities

The check found more than 150 real CVE IDs across the products below. Those
marked * were re-read from the CVE record list directly. The counts are the
distinct CVEs M2 matched on 2026-12-11 (144 in all); the earlier estimates
had counted the same CVE under several repositories and package records.

| Product | Repository | Count | Examples |
|---|---|---|---|
| NASA cFS (core and apps) | nasa/cfs, nasa/cfe | 12 | CVE-2025-25373* (memory-management app), CVE-2026-136693* (Limit Checker) |
| NASA CryptoLib | nasa/cryptolib | 28 | CVE-2026-79954* (telecommand authentication downgrade), CVE-2025-59534 (command injection) |
| NASA F Prime | nasa/fprime | 16 | CVE-2024-55028 (template injection) |
| Yamcs | yamcs/yamcs | 21 | CVE-2023-45277 (directory traversal), CVE-2026-42568 (LDAP injection) |
| OpenC3 COSMOS | openc3/cosmos | 22 | CVE-2025-68271* (unauthenticated code execution, CVSS 10) |
| NASA Open MCT | nasa/openmct | 6 | CVE-2023-45282* (prototype pollution) |
| NASA AIT (core, GUI, DSN) | nasa-ammos/ait-core | 11 | CVE-2024-35056 (SQL injection) |
| libcsp | libcsp/libcsp | 6 | CVE-2026-119750 (out-of-bounds write) |
| ION-DTN | nasa-jpl/ion-dtn | 10 | CVE-2026-149694* (out-of-bounds read) |
| Others | | 12 | ESA ASN1SCC (5), CFITSIO (3), ESA SLE API, NASA Trick, AMMOS BSL, AMMOS PlanDev |

How the watchlist finds them, most reliable first:

1. **Source repository address**, through OSV's records. 11 of 12 spot-checked
   CVEs resolved this way, whoever assigned them.
2. **Vendor and product named in the CVE record**, case-folded. Older records
   say "n/a".
3. **NVD product identifier**, third only. Recent records have none. Not
   used in M2: every one of the 144 matches found already resolves through a
   repository.
4. **Each watched repository's own security advisories** (needs a GitHub token;
   not built in M2).
5. **Keywords** only as a net for manual review, never as a match. "Satellite"
   collides with Red Hat Satellite, and "CryptoLib" with SAP's library.


### Ransomware

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| ransomware.live | Not used | Legacy API keyless but frozen: 1 request/min per endpoint, delayed. Supported API needs a free key (500k calls/month). | No: terms forbid publishing raw data | Changed (D) | Re-checked 2026-12-16: the free API is "personal use only" and raw data may not be republished, so it was dropped for RansomLook. |
| RansomLook | Leak-site claims and the groups that post them (M4) | Keyless API, `www.ransomlook.io/api/last/7` (the bare domain redirects) | Yes (CC BY 4.0, per its About page; credit shown with a link) | Live (D) | Captured 2026-12-16: 476 claims from 66 groups in 7 days. **Times carry no zone and are Luxembourg time**: the newest post read 17:15:16 when the server's own clock said 16:37 GMT, so read as UTC it would be in the future. Converted with the zone's own rules (UTC+1 in winter, +2 in summer). Groups are keyed by RansomLook's lower-case name, its only ID. Private posts are dropped; descriptions, screenshots and onion links are never kept. A claim is the group's word, unchecked. |
| ransomwatch archive | Candidate for a bundled historical sample | Static file | To settle | Dead since 2025-06 | Still serves a valid file with nothing new in it. A stale-but-valid trap. |
| MISP galaxy `ransomware` cluster | Group naming authority | GitHub | Yes (CC0) | Live (D) | |

### Malware and attacker infrastructure

abuse.ch changed its terms on 2026-10-21. Access is for authenticated users
only, anonymous bulk exports are off, and the public-domain dedication now
covers only Feodo Tracker, SSLBL and YARAify. Re-checked on 2026-12-16: the
URLhaus recent export answers 410 without an Auth-Key, Feodo Tracker's page
says its datasets are "currently empty" (the file has held the same 5 rows
since 30 June 2026), and SSLBL's address list was deprecated on 2025-01-03.
None of the three is used.

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| ThreatFox (abuse.ch) | Main command-and-control and indicator source | Free key | Local only | Changed (D/S) | Indicators older than 6 months are dropped. Recent queries cover at most 7 days. About 7,500 indicators per 14 days, about 2,000 of them C2 addresses. `data` is a list on success and a string otherwise. New C2 status fields since 2026-11-23. |
| URLhaus (abuse.ch) | Malicious URLs | Free key | Local only | Changed (D/S) | The key sits in the export URL path, so logs must redact it. Full exports are capped per account per day: fetch full once daily, recent in between. |
| MalwareBazaar (abuse.ch) | Malware sample metadata | Free key | Local only | Changed (D/S) | Recent (48 h) export every 5 minutes, full hourly. |
| Feodo Tracker (abuse.ch) | Not used as a live feed | Keyless | Yes (CC0) | Degraded (D) | Five stale rows, unchanged since March 2026. This is the near-empty tracker the prototype met. |
| SSLBL (abuse.ch) | Malicious TLS certificates, low priority | Keyless | Yes (CC0) | Degraded (D) | IP list deprecated 2025-01. A few certificate listings a month. |
| drb-ra/C2IntelFeeds | Keyless C2 list, and the bundled offline sample for this panel | GitHub | Yes (CC BY-NC-SA 4.0, attribution, share-alike) | Live, small (D) | About 100 current rows, 206 in 30 days. Mostly Cobalt Strike. |
| montysecurity/C2-Tracker | Not used | | | Dead (D) | Archived 2026-04, data files deleted. |
| Phishing.Database | Phishing URLs and domains | GitHub | Yes (MIT) | Live (D) | 789,000 active links. Use the small "new today" files, not the 66 MB full list. |
| OpenPhish community feed | Phishing URLs | GitHub-hosted text file | Local only: no redistribution or display to third parties | Live (D) | 300 URLs, refreshed every 12 hours. Personal non-commercial use. |
| PhishTank | Not used | | | Degraded (S) | Registration closed, so no key can be obtained. |
| Malpedia | Naming authority for malware families | Keyless API for family data | Yes (CC BY-NC-SA 3.0) | Live (S) | Mirrored as the `malpedia` cluster in MISP galaxy. |

### Blocklists and reputation

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| Spamhaus DROP and ASN-DROP | Ranges and networks run by spam or cyber-crime operations (M4) | Keyless: `drop_v4.json`, `asndrop.json` | Yes: free of charge with credit; the copyright line is kept and the name is never used to promote Tesserae | Changed (D) | One JSON object per line, not a JSON array, ending with a metadata line that holds the data time. EDROP is merged in. Captured 2026-12-16: 1,751 IPv4 ranges, 502 networks. Ranges nest (27.124.17.0/24 sits inside 27.124.0.0/18), so an address is matched to the narrowest. 687 of IPsum's level-3 addresses and 35 Tor exits fall inside DROP ranges. |
| FireHOL blocklist-ipsets | Aggregated lists | GitHub | Per list: licences vary | Live (D) | Still carries dead upstreams. Check each file's "Source File Date" header. |
| stamparm/ipsum | Multi-list consensus IPs | GitHub | To settle | Live (D) | 153,900 IPs daily with a hit count. Level 3 and above is 17,400. |
| Emerging Threats | Compromised IPs, open rules | Keyless | To settle | Live (D via mirror) | 1,750 compromised IPs, 1,500 block networks. |
| Tor exit list (`check.torproject.org/torbulkexitlist`) | Tor exits, as context (M4) | Keyless | Yes (CC0: the bulk list names no licence; Tor Metrics publishes the same data under CC0) | Live (D) | Captured 2026-12-16: 1,368 exits. Plain text with no date inside: the data time is the response's Last-Modified. An exit carries many people's traffic, so being one is context, never a finding. Onionoo (10,800 relays) not used yet. |
| blocklist.de, CINS Army | Attack-source IPs | Keyless | To settle | Live (D) | 25,500 and 15,000 (capped) IPs. |
| MISP warning lists | Suppressing false positives in Investigate | GitHub | Yes (CC0) | Live (D) | Added during this check. |
| SANS ISC DShield (`dshield`) | What the internet is scanning for: reports, sources and sensors per day; the 20 busiest destination ports; the 20 busiest /24 networks over three days; each day's attacking addresses with ports and sensor counts. **Used since 2026-12-21.** | Keyless. The API at `isc.sans.edu/api/` (`dailysummary`, `topports/records/20/<day>`, both `?json`) and the feeds at `isc.sans.edu/feeds/` (`block.txt`, `daily_sources`). `feeds.dshield.org` serves the same files and is not an allowed host | Yes: CC BY-NC-SA 4.0 (the API) and 2.5 (the feeds): “DShield data: SANS Technology Institute, Internet Storm Center, https://isc.sans.edu (CC BY-NC-SA).” Never resold. The daily sources sample keeps every row of each address that 20 or more sensors reported on some port, verbatim, with the header and licence footer | Changed (D) | Checked 2026-12-21. The data comes from about 770 to 1,600 volunteer sensors (firewall logs and honeypots), so counts follow the number reporting: compare days by share. **Days fill late**: the 20th held 3.4 million reports on the 21st against about 19 million for a full day; the last two days are marked as still filling, and top ports are read for the day before yesterday. **`daily_sources` is 43 MB**: 999,237 rows (one per address and port) for 96,124 addresses; Tesserae groups them by address. Its rows hold times only; the day is the one before the header's update date. Some octets are zero-padded (`061.`) and unpadded; 0.0.0.0 and protocol 0 appear. **The API's top-addresses call is broken** (a dated call gives ranks with `"source": null`; an undated one returned the same list on 17 and 21 December) and **its per-source summaries stopped on 12 December 2026**; neither is used. The static `topports.txt` was two days behind. The file calls itself “NOT A BLOCKLIST”: research scanners are among the busiest sources every day. The block list's contact addresses are not kept. The ISC asks for contact details in the User-Agent; the generic agent is sent instead and was accepted. The feeds ask for no more than one download an hour; a 429 from the API means stop for five minutes. |
| Radware Live Threat Map (`radware-threat-map`) | An animated stream of attacks seen by Radware's honeypots and its cloud DDoS and web-firewall service, by country: an optional, local-only layer | Keyless but unofficial: the map page's own JSON at `ltm-prod-api.radware.com` (`map/attacks?limit=N`, `top/ports?interval=day`, and others: attackers, attacked, DDoS, web violations, OWASP, by hour, day or week, optionally for one country). The page's `/api` redirects there; no CORS | Local only: the website terms allow informational, non-commercial, internal use and forbid copying. The test fixtures are written by hand and hold no Radware data | Degraded (D) | Checked 2026-12-16 to 12-21. `map/attacks?limit=N` returns N one-second batches of about 70 events each: time, source country, destination country, type (`scanners`, `webAttackers`, `dDosAttackers`, `intruders`, `anonymizers`, `botnets`, `ioTBotnets`) and weight. **Sampled and country-level only**: no address, port or network. About 80% are scanners; 16 to 21% have a blank destination (`"  "`). Times have no zone and seven decimals, on a 1/300 s grid; read as UTC, they fell within a minute of the server's clock. **Since 2026-12-21 every endpoint answers 204 with no body**, with or without the page's Referer and Origin: the source is built against the 16 and 17 December captures and an empty answer is flagged. Not a replacement for DShield: it says which countries, not which addresses. |

### Internet health

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| IODA (Georgia Tech) | Outages by country, region and network | Keyless | Local only: responses say "All Rights Reserved" | Live (D) | Times are Unix seconds. Alerts include "normal" recovery rows, which are not outages. Re-checked directly: with no entity type, a 7-day request holds thousands of network-level events and comes back oldest first, so a limit of 500 returned only events that began before the window. Fetched per entity type instead: about 330 country and 1,000 region events a week. A full page is flagged as cut off. |
| OONI | Censorship incidents and measurements | Keyless, rate-limited | To settle | Live (D) | Not for bulk pulls. |
| Cloudflare Radar | Outage annotations, routing hijacks and leaks | Free token | Yes (CC BY-NC 4.0, attribution) | Live (S) | The bundled offline sample for this panel. |
| RIPEstat | Routing and registry lookups in Investigate (M4) | Keyless | Local only: terms forbid redistribution | Live (D) | A lookup service: see below. RIS Live (the live routing stream) is not used yet. |
| GRIP (Georgia Tech) | Routing-hijack events | Keyless | Local only | Live, restrictive (D) | Academic and educational use only. Held back unless that fits. |
| Internet Society Pulse | Shutdown tracker | Free token | To settle | Changed (S) | |

### Breaches and news

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| Have I Been Pwned breach catalogue | Breach list (M4) | Keyless | Yes (CC BY 4.0: a visible credit with a link to haveibeenpwned.com is shown) | Live (D) | **Sorted alphabetically by name.** Sort on the added date. Descriptions are HTML: render as text. Captured 2026-12-16: 1,062 breaches, newest added 12 Dec. Counts are accounts in HIBP's copy, not people. The breach date is HIBP's estimate and often only a month; the added date can be years later. Flags (unverified, fabricated, spam list, malware, stealer log, sensitive) are shown in plain words. |
| News feeds | Headlines, links, short summaries, extracted entities | RSS/Atom | Headline and link only: bundled samples have the elements carrying article text removed, the rest verbatim; at most 200 items. NCSC (Open Government Licence) is bundled whole. | Live (D) | Publisher terms not individually read. Timestamps carry mixed time-zone offsets and RFC 2822 zone names (GMT): normalise to UTC before sorting. Microsoft's feed holds about 5,900 items. |

**Names in headlines (M4).** Headlines are matched against ATT&CK, MISP and
RansomLook names, conservatively: whole words in exact case, the longer of two
overlapping names wins, and a one-word name is looked for only if it is rare in
English (`scripts/plain-names.py`, which writes
`packages/analysis/src/gazetteer/plain-names.json`). On the 2026-12-11
captures, a naive match tied "Play" to "Universal Plug and Play" in Microsoft's
notices and "Chaos" to a Chaos ransomware story, while ATT&CK's Chaos is a
Linux backdoor. Of 96 headlines in the week to 11 December, 8 name something
held: five by vulnerability ID, three by name (ShinyHunters, Cobalt Strike,
BADNEWS). Microsoft's update guide is left out of the news panel, since each
item is one vulnerability notice.

**CISA's advisories feed refuses automated clients** (its bot protection
returned "Access Denied" on a direct fetch, while CISA's KEV file on the same
host downloaded normally). Advisories come from CISA's GitHub repository
instead, which is the better source anyway.

Re-checked directly on 2026-12-11, all parsing with items from the last few
days: NCSC UK, BleepingComputer, The Record, KrebsOnSecurity, The Hacker News,
Google Threat Intelligence, SANS ISC, MSRC update guide (5,946 items, 3.4 MB:
fetch conditionally), Unit 42, Talos.

Also confirmed parsing earlier through a fetch tool: CISA advisories and news, NCSC UK,
BleepingComputer, The Record, KrebsOnSecurity, SecurityWeek, The Hacker News,
SANS ISC, Google Threat Intelligence (now on FeedBurner; the old blog path is
gone), Microsoft Security Blog, MSRC update guide (the MSRC blog feed is gone),
Unit 42, Talos, Risky Bulletin, Dark Reading, Schneier, Securelist, CyberScoop,
SentinelLABS.

### Lookup services for Investigate

None of these touch the indicator. Submitting a URL for scanning and resolving
a suspect name live are both excluded.

| Service | Gives | Access | Status | Notes |
|---|---|---|---|---|
| RIPEstat (M4, built) | Who announces an address, range or network, since when, how widely it is seen, route objects, registry block | Keyless | Live (D) | Re-checked 2026-12-16. Asked only when a person presses the button, never while Local only is on, never about a domain or a private address; answers are shown and never stored. Two requests a lookup, one after the other (RIPEstat allows 8 at once). The `sourceapp` parameter is optional and only asked of regular heavy users, so none is sent: it would name the app to RIPE. Times have no zone and are UTC. An address is answered with its covering announced prefix, with a message saying so. Tested in CI from shape fixtures of a local capture. The first live answers showed 45.9.168.0/24 (on DROP) announced now by AS211619 but first seen from AS64487, so a change of origin is stated. |
| Shodan InternetDB | Open ports, hostnames, known vulnerabilities for an IP | Keyless | Live (D) | Non-commercial use. |
| RDAP via IANA bootstrap | Registration data | Keyless | Live (D) | Some registry endpoints are plain HTTP. |
| urlscan.io search | Past scans of a URL or domain | Keyless: 100/hour. Free key raises it. | Live (D) | Search only, never submit. |
| AlienVault OTX | Community indicator context | Keyless; free key raises limits | Live (D) | |
| Mnemonic passive DNS | Historic resolutions | Keyless: 10/min, 1,000/day | Live (S) | Default limit is 25 rows. |
| CIRCL hashlookup | Known-file hashes | Keyless | Live (D) | |
| CIRCL vulnerability-lookup | Second opinion on vulnerability records | Keyless | Live (D) | |
| VirusTotal | Multi-engine verdicts | Free key: 4/min, 500/day | Live (S) | Not for commercial workflows. |
| AbuseIPDB | Abuse reports for an IP | Free key: 1,000/day | Live (S) | |
| crt.sh | Certificate transparency | Keyless | Unverified (U) | Timed out twice. Best effort with a long timeout. |
| GreyNoise community | Not used | 10 lookups/day keyless | Degraded (S) | Too small to matter. |
| Team Cymru, CIRCL passive DNS | Not used | | | No HTTPS API; partners only. |

### Offline enrichment

| Dataset | Gives | Access | Sample in repo | Status | Notes |
|---|---|---|---|---|---|
| sapics/ip-location-db | IP to network (`origin-asn`) and IP to country (`server-country`) | GitHub releases; the raw repository paths still answer | Yes (PDDL) | Changed (D) | Rewritten 2026-06-18: old dataset names and paths return 404. 448,000 IPv4 rows, 27 MB. Avoid the GeoLite2 variants (restrictive licence). The registry-based `geo-whois-asn-country` is gone (404 on 2026-12-16); `server-country` (294,257 IPv4 ranges, 9 MB) estimates where a server is, not who registered it, so the `ip-country` source and the map label it an estimate. Its build time is the package version (3.0.202612161107 → 2026-12-16 11:07 UTC). |
| Public Suffix List | Registrable-domain parsing | GitHub | Yes (MPL-2.0) | Live (D) | |
| ipverse/asn-info | Network names | GitHub | To settle | Live (D) | Only needed if `origin-asn` names prove insufficient. |

---

## Geopolitics and movement

### Conflict and instability

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| UCDP Candidate (monthly) | Researched conflict events on the map, beside GDELT | Bulk CSV keyless, from the download page (`ucdp.uu.se`). API needs a free token requested by email (allow a week); not used. | Yes, the October 2026 release (CC BY 4.0, citing Hegre et al. 2020: the download page says "you are free to use and redistribute them provided you cite") | Live (D) | **The file name changes every month** (`GEDEvent_v26_0_10.csv`) and the page links it in mixed case beside an Excel copy and a cumulative file, so the newest monthly CSV is found on the page each time. Released about three weeks after the month ends (October's on 21 November). **Fields hold line breaks**: 3,037 lines are 2,418 events. 1,067 events are flagged as still being checked, with what is being checked in `code_status`. 12 are placed only at a country and 112 are totals over several incidents, among them 5,640 deaths across Ukraine for the whole month. 9 events have low, best and high estimates that do not nest; shown as published. Unidentified groups are written `XXX` plus a country number. Country names are historical ("Russia (Soviet Union)"). Dates are days, not moments. The API, if used, returns records in no meaningful order, oldest IDs first. |
| GDELT 2.0 event files | Machine-coded news events every 15 minutes | Keyless, from Google storage (reachable from the build environment) | Yes, with citation | Live (D) | Tab-separated, no header row. Links inside the index use a retired host and must be rewritten. The newest file can be missing for minutes. This is coded news, not verified events, and will be labelled so. |
| GDELT DOC API | News search | Keyless | | Degraded (S) | Rate-limits unpredictably. Errors arrive as HTTP 200 with an HTML body. Default sort is relevance, not date. Never a dependency. |
| GDELT GEO API | Not used | | | Dead (D) | Not found since November 2026. |
| ACLED | Not used | Paid for current data | Local only | Changed (D) | Personal accounts get no API. The research tier is delayed 12 months. Terms forbid serving the data through a dashboard. |

### GNSS interference

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| adsb.lol daily archive (`globe_history`) | The interference and spoofing layers, the military aircraft by day layer and the gathering rule: each UTC day, reduced by Tesserae to counts per H3 cell, spoofing places and military-flagged aircraft by address | The list of releases (`PREFERRED_RELEASES.txt`) from raw.githubusercontent.com; the parts as GitHub release downloads, which redirect to signed release-assets links. The GitHub API and releases page answered 403 until the repository was attached read-only to this environment. | Yes, but not the archive: Tesserae's reductions of 9 days, 7 to 15 December 2026 (3.2 MB; ODbL, with attribution, share-alike), each with counts per cell and spoofing places, and the aircraft the database flags as military: address, registration, type and the cells of about 120 km each was airborne in, with the seconds it entered and left. No other aircraft's address, registration or track is kept; aircraft in the LADD or PIA programmes are left out even when flagged (1 on 15 December). A few flagged aircraft carry civil registrations (a Cessna 172 over Florida, for one): kept because the database flags them, at the same coarse cells. Two replays hold the same reduction within 300 km of one place. Four airline aircraft's traces are test fixtures. No other track is bundled: a private aircraft's can show its owner's movements. | Live (D) | **3.42 GB a day in two parts** (`.tar.aa` exactly 2,000,000,000 bytes, `.tar.ab` the rest) that are one tar only when joined: streamed in order, hashed (the SHA-256 is kept) and never stored. 15 December took 2 min 44 s. **The list names one release per day, newest first**, from production or staging (14 December came from staging); `mlatonly` releases are skipped, and every part must come from the same release. Inside, `traces/xx/trace_full_<hex>.json` is gzip despite its name. A trace point is `[seconds after the file's timestamp, lat, lon, altitude or "ground", speed, track, flags, vertical rate, details or null, type, …]`. **Only about one point in four carries the details that hold `nac_p`** (23.7 million of 94.8 million on 15 December): only those are counted, never carried forward. **The point type matters:** `adsr_*` points are relayed by ground stations (254,682 reports) and `tisb_*` come from radar (137,817); their accuracy is the relay's or the radar's, not the aircraft's, so they are left out, as are 2.9 million reports on the ground and 225,589 stale ones (flag 1). **Some fleets report NACp 6 or 7 all day with no interference**, many Japanese-registered aircraft among them: counting anything under 8 shaded 306 cells over Japan that GPSJam shows clear. Requiring a good report (8 or more) before a poor one (6 or less) leaves 1. **The connection can drop part-way** (twice on 16 December, as "terminated" or a reset): the capture asks for the rest from the byte reached, and accepts it only as exactly that range of the same length. **readsb has already filtered the positions it could not believe**: in the whole day only 343 aircraft show a move faster than 650 m/s between two kept positions. |
| adsb.lol API (`/v2/point/{lat}/{lon}/{radius}`) | The sampled-areas layer: recent GNSS interference in up to four circles you choose (four hot spots until you do) | Keyless: 500 requests a day **per address**, stated in `x-ratelimit-*` headers and reset at 00:00 UTC; anything else on the same connection spends it too. Free key: 1,000. Tesserae samples every two hours (192 requests a day for four circles) and caps itself at 20 an hour. | Yes: one sampling run of 16 December 2026, 23:30 to 23:36 UTC, as counts per H3 cell and per area (6 KB; ODbL). No aircraft address is kept: addresses are held in memory during a run only. The test fixture is two areas' snapshots, airline flights only, addresses replaced by pseudonyms, other fields dropped. | Live (D) | **A run is four snapshots of each circle, two minutes apart**, and the daily layer's rule applied within it: good (NACp 8 or more) then poor (6 or less). An aircraft already poor when the run began is counted apart as not judged: the Gulf had 16 of 67 that way in the first run. **Requests are often dropped without an answer**: 6 of the first run's 16. A dropped request is asked once more after 5 seconds (at most 4 times a run); a snapshot still missing is recorded as missed and the run kept. **A burst is refused with 429** even with 465 of 500 left: requests are spaced 5 seconds apart, and an HTTP error ends the run. **Rows placed by multilateration (`mlat`) report NACp 0** and look exactly like jamming; rows relayed by ground stations (`adsr_*`) or from radar (`tisb_*`) carry accuracy that is not the aircraft's. All are left out, with rows on the ground (`alt_baro` can be "ground") and positions over a minute old (`seen_pos`). **`gpsOkBefore`, `gpsOkLat` and `gpsOkLon`** are readsb's own mark of GNSS lost or badly degraded, shown for 15 minutes; readsb calls them experimental and its test is coarser (NACp 2 or less after 4 or more, airborne, over 50 knots). Shown apart, as readsb's statement, with the last good place to 0.1°. Circles may not overlap, so an aircraft is counted once. |
| airplanes.live, adsb.fi | Optional fallbacks | Keyless, 1 request/second | Local only | Live, tightening (S) | Non-commercial terms. No redistribution right. |
| OpenSky Network | Not used | Account, OAuth | Local only | Changed (S) | State vectors carry no integrity fields. Automated use needs a written licence. Basic authentication ended 2026-03. |
| GPSJam | Independent comparison, and a link out from each cell to the same place and day | Web; a daily file per H3 cell (`/data/<day>-h3_4.csv`, gzip despite its name, with counts of good and bad aircraft) and a manifest. Re-checked directly 2026-12-16. | No: no licence is stated. Its files were used on this computer for the comparison only. | Live (D) | **Its FAQ states less than was recorded here on 2026-12-11**: one UTC day, H3 resolution 4, share = (bad − 1) / (good + bad), bands at 2% and 10%, aircraft judged by their reported accuracy (NACp) with an unpublished cut-off, from airplanes.live and ADS-B Exchange data. It does not state a "good first, then poor" rule; Tesserae's rule is its own (below). Its URL takes `lat`, `lon`, `z` and `date`. |

**Compared with GPSJam.** Tesserae's rule 1, applied to adsb.lol's archive:
an aircraft counts in a cell when it reports its accuracy there, and as
affected when it reports NACp 6 or lower there after reporting 8 or higher
earlier the same day. For 15 and 14 December 2026, 97.2% of the cells both
have (30,891 and 31,610) fall in the same band on each day. Simpler rules
agreed less on 15 December: any report under 8, 93.0%; good first, then under
8, 95.0%. PLAN.md (M5, part 5) gives the regions and the differences.

Jamming shows as a drop in reported integrity. Spoofing need not: an aircraft
can report a false position with good accuracy. So spoofing is detected from
movement, using the signs published work uses, each tested on 15 December
2026:

- **Several aircraft at one false position** (ZHAW and SkAI): kept, as the
  detector. Unrelated aircraft at 20,000 ft or higher, by barometric altitude,
  which does not come from GNSS, reported barely moving at the same point:
  nine within 50 m of one point in the Gulf between Qatar and the UAE, eight
  at Amman's airport,
  ten near Moscow's Sheremetyevo. Rule 2: stretches of five minutes or more
  slower than 40 m/s, joined within 10 km, shown where two or more aircraft
  are. 60 m/s took in two US Army King Airs flying slowly into a headwind
  together; a single aircraft took in high-altitude balloons.
- **Implied speed above 650 m/s** (Stanford): kept as evidence on each place
  (8 of the 9 in the Gulf jumped there), not drawn alone. Of the
  day's 964 such moves, many are a CPR position decoded about 6° (one
  latitude zone) out, which happens when an aircraft's own reported position
  moves more than about 5.6 km between its two alternating position frames:
  a sign that its navigation jumped, from spoofing or losing GNSS, but
  also of faults, test transponders and shared addresses.
- **GNSS and barometric altitude diverging**: dropped. Gaps over 2,000 ft
  were held by every aircraft in tropical and Alaskan cells, the weather's
  doing; sudden steps of 1,000 ft or more came from 440 aircraft, mostly
  ordinary flights over the United States and western Europe.

### Military and government aircraft

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| sdr-enthusiasts/plane-alert-db | Government, military and notable aircraft by transponder address | GitHub | Yes (ODbL) | Live (D) | 17,600 rows with a category column. |
| Mictronics aircraft database | Registry with flags | GitHub | Yes (ODC-By) | Live, moved (D) | New repository since 2026-06. The old location stopped. |
| adsb.lol `/v2/mil` | The military aircraft map layer's live points: aircraft heard now that adsb.lol's database flags as military | Keyless, sharing the 500 requests a day with the sampled areas: one list every half hour spends 48. | Yes: one list of 17 December 2026, 15:39 UTC (417 aircraft, 174 KB; ODbL). Every row is flagged military; none was also flagged as not to be tracked. | Live (D) | **One request returns every flagged aircraft heard**, about 420. **The flag is the database's** (`dbFlags` bit 1), kept by its maintainers: a flag, not a verdict. Some military aircraft are not flagged, and some aircraft flown for an air force by contractors are. **An owner can ask not to be tracked** (LADD, `dbFlags` 8; PIA, 4): any such row is left out even when flagged military; the API already left them out on 17 December. **About one row in four has no position heard in the last minute** (100 of 417), mostly transponders heard with none (`mode_s`, 85). The API moves an older position to `lastPosition` with its age (15 rows, from 1 to 41 minutes old): placed while under half an hour old and shown as last heard. **The callsign is whatever the crew set** (343 of 417 sent one): shown as broadcast, never used to identify. The ICAO address is the identity; the state of registry is read from the address's ICAO block (Annex 10, Volume III), not from the registration. The database's description of the type is absent from the live list; the archive has it. |

### Ships

No free, global, live AIS feed was found. Coverage will be regional and stated
as such, plus your own receiver.

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| aisstream.io | Not used | | | Dead (D) | Shuts down 2026-12-31. Sign-ups already closed. |
| Digitraffic, Finland | The "Ships now" map layer: merchant and state ships heard by Finland's coastal stations, joined to the sanctions lists by IMO number. **Used as `ais-finland` since M8 part 9.** | Keyless, `meri.digitraffic.fi/api/ais/v1/locations` and `/vessels`, every 10 minutes | Yes (CC BY 4.0, "Source: Fintraffic / digitraffic.fi, licence CC 4.0 BY."): one fetch of 18 December 2026, 02:52 UTC, cut to the 605 of 904 ships kept by a valid IMO number, each row unchanged (57 KB) | Live (D) | **One request returns every ship heard in the last 24 hours, with its latest position only**: a span (`from`, `to`) gives each ship's latest position in it, not a track. Positions are as old as a day: at 01:50 UTC on 18 December, half were under 3 minutes old and one in ten over 9 hours, so only positions under an hour old are drawn. Positions and ship details are two lists joined by MMSI; about one ship in ten heard sent no details that day. Times are milliseconds since 1970 in `timestampExternal`; `timestamp` is only the second within the minute. A speed of 102.3 knots and a heading of 511 mean "not available"; 102.2 knots means "102.2 or more", sent by a tanker at anchor on 18 December: all three are read as no value. Of 894 ships heard on 18 December, 621 broadcast a valid IMO number and 34 of those are on a sanctions list held. Send a `Digitraffic-User` header and accept gzip; the header names the software (`osint-collector/0.1`), never its user. The IMO number is what the ship broadcasts. |
| BarentsWatch, Norway | Live AIS, Norwegian waters | Free account | Yes (NLOD) | Live (D) | Excludes small fishing and leisure vessels. |
| Danish AIS archive (Danish Maritime Authority) | The "Ship stopped at sea" fusion rule and the "Ships stopped" map layer: where merchant ships stopped, judged against 7 days of stops. **Used as `ais-denmark` since M8 part 9.** | Keyless, `s3.eu-central-1.amazonaws.com/aisdata.ais.dk/`, read path-style; one day each day | Yes (DMA terms for AIS data, "Contains AIS data from the Danish Maritime Authority."): 9 days, 7 to 15 December 2026, each reduced by Tesserae to about 300 KB | Live (D) | **A day is 500 to 650 MB zipped** (498 MB on 2 January 2025, 623 MB on 8 December 2026) and 14 to 21 million reports: it is read as it arrives, never written to disk, and only the reduction is kept (15 December: 49 seconds). Day D is published at about 00:17 UTC on D+3. Days before 27 February 2025 are in a folder per year (`2024/aisdk-2024-11-19.zip`); older path layouts return "not found", which misled at least one public project into thinking the archive had ended. The zip is deflated; its one CSV has the header `# Timestamp,Type of mobile,MMSI,...`. Times are `dd/mm/yyyy hh:mm:ss` in UTC. Decimals are points; a field holding a comma (a name, a destination) is in double quotes, about one line in 300. IMO is "Unknown" or digits. Rows hold every kind of station: base stations, aids to navigation and search-and-rescue aircraft are counted and left out. Coverage ends about 16° E and in the North Sea: of 193 silences of three hours or more at sea on 13 to 15 December, with other ships heard nearby, nearly all were ships leaving coverage and coming back, so a silence is not read as a ship switching off. The terms forbid combining the data to identify people: fishing vessels, pleasure craft, sailing vessels and class B transponders are never kept by identity; their stops are kept without one, placed to 0.01°. The IMO number is what the ship broadcasts: Tavian (MMSI 613938500) broadcast 1095337, which fails the check digit. |
| NOAA MarineCadastre | Historical AIS, US waters | Keyless | Yes (US government work) | Live (S) | Quarterly additions. Compression format changed. |
| Global Fishing Watch | Vessels that go dark (AIS gap events), encounters, loitering, radar vessel detections | Free token | Yes (CC BY-NC 4.0, attribution) | Live (D) | Gap events are labelled a prototype by the provider. Radar detections are gridded and about five days behind. |
| Equasis, IMO GISIS | Ship identity and ownership, by hand | Free account | No | Manual only (D) | Automated lookups are forbidden and get accounts blocked. The app links out. |

### Natural hazards

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| USGS earthquakes | Earthquakes, and seismic events typed as explosions | Keyless | Yes (public domain) | Live (D) | Re-checked directly. Feed carries its own generation time. **The "earthquake" feeds also carry quarry blasts and explosions**: only each event's `type` tells them apart, and the titles do not. A separate FDSN query asks for explosion types over the last 30 days, for the fusion rule's base rate. Outside North America, USGS types almost nothing as an explosion: Beirut 2020 is a rare case. |
| GDACS | Multi-hazard alerts with alert levels | Keyless | Yes, with attribution | Live (D) | Maximum 100 per page. Re-checked directly: **the default list is unsorted and leads with droughts that began in 2022**, and it returns only orange and red alerts unless green is asked for. Sort and filter ourselves. |
| EMSC SeismicPortal | A second seismic catalogue, read by the fusion rule “New fire” | Keyless FDSN event service (`/fdsnws/event/1/query`), JSON | Yes (CC BY 4.0, credit EMSC) | Live (D) | Re-checked directly on 2026-12-17. **Mirroring the whole database is prohibited**: Tesserae asks only for the last 12 hours each time, and a replay only for a window round one place. **A query with no events returns 204 and no body.** The JSON's `evtype` is an ISF code, certainty then type: `ke` known earthquake, `se` suspected explosion, `km` known mining explosion, `kh` chemical explosion and so on. **The QuakeML can disagree with it**: events coded `kh` in Serbia read “earthquake, known” there. Times are UTC. Toropets on 18 September 2024 is three events coded `se`, located by GFZ. The real-time WebSocket stream is not used. |
| NASA FIRMS | Thermal hotspots: a map layer, the fusion rule “New fire”, and imagery for the explosion rule | Keyless global 24 h CSV per satellite (`J1_VIIRS_C2_Global_24h.csv`, `J2_…`), about 10 MB each; keyless yearly files per country for replays. A free MAP_KEY opens area queries; not needed. | Yes, two days reduced to places of 0.01° (NASA open data, with the ESDIS acknowledgement) | Changed (D) | Re-checked directly on 2026-12-17. **The “24h” files hold two UTC days**: the passes of the last 24 hours begin on the day before, so a day is whole only once a later file holds the next day. **Suomi NPP's file holds only a header** (it ended on 2026-11-02) and the MODIS file is Aqua alone (Terra stopped on 2026-12-01): neither is read, and there is no morning pass. Confidence is `low`, `nominal`, `high` in the live files and `l`, `n`, `h` in the yearly ones, which add `type` (0 vegetation, 1 volcano, 2 static land source, 3 offshore) and `instrument`. **NOAA-21's yearly files (`viirs-jpss2`) return 404**: replays use NOAA-20's (`viirs-jpss1`). A day of the world is about 110,000 hotspots of nominal or high confidence in 60,000 places of 0.01°, and about 10,000 clusters of three or more. **A hotspot is not a fire**: refinery flares 5 km from Bandar Abbas port show on 56 of 60 days. |
| NASA EONET v3 | Natural events (fires, storms, volcanoes) | Keyless | Yes | Live (D) | Returns open events only by default. Its two endpoints differ in shape. |
| NOAA weather alerts | US alerts | Keyless | Yes | Live (S) | Added during this check. |

### Sanctions

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| OFAC Sanctions List Service | US listings, including digital-currency addresses | Keyless | Yes (US government work), entities, ships and aircraft only | Live (D/S) | Parse the XML. In the CSV, currency addresses appear only inside free-text remarks. **Used as `ofac-sdn` since M5.** 19,618 entries on 2026-12-16 (7,595 people, 10,116 entities, 1,564 ships, 343 aircraft), 1,082 currency addresses. The file dates itself by day and gives no date per entry. The URL redirects to a signed S3 address that expires within the hour. Ten companies carry IMO numbers in the vessel field: IMO numbers owners and managers too, so those are never joined to a ship. |
| GLEIF (LEI register) | Companies the sanctions lists name by an identifier: the company as its home register records it, its parent or its reason for naming none, the companies it consolidates, and the changes it reported. Joins two lists' entries that reach the same company. **Used as `gleif` since M8 part 14.** | Keyless, `api.gleif.org/api/v1/lei-records` with comma-separated filters (`filter[lei]`, `filter[bic]`, `filter[entity.registeredAs]`), 200 records a page; per company, `direct-parent-relationship`, `ultimate-parent-relationship`, the matching `-reporting-exception` and `direct-child-relationships`. GLEIF asks programs to keep to about 60 requests a minute: Tesserae waits a second between requests, and reads once a week | Yes (CC0 1.0; credited "Source: Global Legal Entity Identifier Foundation (GLEIF), LEI data under CC0."): the companies the bundled lists reach, as GLEIF had them on 18 December 2026, 202 companies (154 reached, 48 of their parents and children), 249 KB | Live (D) | **Lists reach a company only by an identifier they state, never by name.** A register number joins only a company registered in the country the list gives for it, and only when exactly one company there has it: on OFAC's full list on 18 December 2026, 282 entries joined that way, 124 of the 125 that also state an LEI agree (the other is OFAC's mistyped LEI 253400MZGXN18GHCN57, GLEIF's 253400MZGXVN18GHCN57), and 114 numbers found only in other countries and 5 held by two companies are refused. Of OFAC's 188 LEIs, 8 are malformed; GLEIF found 179 of the 180 others, 80 of them lapsed (not renewed, so the record stands as last checked). The BIC filter matches 11-character codes only: ask for `ABCDRUMMXXX`, not `ABCDRUMM`. Tax numbers do not join: in Russia GLEIF records the OGRN, not the INN. A parent is the company whose accounts consolidate it, as reported: no share is stated, so it never shows 50% ownership. A company may decline to name a parent with a reason (`NATURAL_PERSONS`, `NO_KNOWN_PERSON`, `NON_CONSOLIDATING`, `NON_PUBLIC` and others); in the sample, 91 of the 102 companies found by an LEI did, and 8 named one. A batch by parent (`filter[owns]`) loses which parent each answer belongs to, so parents are read one company at a time. The EU's Russian register numbers seldom reach GLEIF: none of 60 tried on 18 December 2026 had an LEI. Street lines are never kept, and for a sole proprietor, a person, no name or city. |
| OpenSanctions bulk data | Cross-list entity resolution | Keyless bulk download | Yes, kept apart from the code licence (CC BY-NC 4.0) | Live (D) | The hosted API's free keys exclude hobby and OSINT projects. Use the bulk files. |
| EU consolidated list | EU listings | Keyless (fixed public token in the URL, published on data.europa.eu) | Yes (Commission reuse notice, Decision 2011/833/EU), entities only | Live (S) | **Used as `eu-sanctions` since M5.** 8,009 entries on 2026-12-16 (5,336 persons, 2,673 enterprises). Ships have no subject type: of 63 "IMO" identifiers, 57 fail the ship check digit and sit on shipping companies, so only the 6 that pass are treated as ships. Each entry carries its designation date and the Official Journal act. Only the Official Journal is authentic, and the file can lag it. **Since 17 December 2026 every download URL sends programs to an EU Login page (HTTP 401), and other projects report the same: the copy held is kept and shown as stale.** |
| EU list of banned ships (Annex XLII of Regulation 833/2014) | Ships the EU closes its ports and services to, by IMO number, each with its grounds and the date it applies from; joined to the ship layers and the "Ship stopped at sea" rule. **Used as `eu-ships` since M8 part 10.** | Keyless. The Publications Office's repository, CELLAR: `publications.europa.eu/webapi/rdf/sparql` to find the newest consolidated text and the acts since, then `publications.europa.eu/resource/celex/{CELEX}` with `Accept: application/xhtml+xml` and `Accept-Language: eng` | Yes (EUR-Lex reuse notice, Decision 2011/833/EU, "© European Union, https://eur-lex.europa.eu/, 1998–2026"): Annex XLII of the consolidated text of 27 November 2026 and of Regulation 2026/2846, each unchanged, with the two catalogue answers (24 KB zipped) | Live (D) | **`eur-lex.europa.eu` answers a program with an AWS challenge (HTTP 202, no body)**: it serves browsers only, and allowing the host does not help. CELLAR serves the same documents to programs. Its redirect points to a plain-http address; ask for the same one over https. The consolidated text is 10.4 MB, of which Annex XLII is 0.7 MB; it lags new listings by weeks: on 18 December 2026 the newest was of 27 November, while Regulation 2026/2846 of 17 December, in force the next day, deleted 11 entries and added 74 (693 to 766). So the acts since are read too, and applied by entry number: a deleted number is never reused, so reading an act again changes nothing. Acts write their changes as "entries … are deleted", "entry … is replaced by the following" and "the following entries are added", numbered (1) or 1.; anything else is reported, not applied. Entries' cells carry the act's quotation marks (‘693.’, 18.12.2026’;). Entry 648 is written "648" with no full stop. MIKHAIL ULYANOV (586, 616) and SANRAYZ (633, 686) are each listed twice. 737 entries, 735 ships on 18 December 2026; every IMO number passes its check digit. The grounds cite a point of Article 3s(2), (a) to (i); 591 of the consolidated text's entries cite (b), oil with irregular and high-risk shipping practices. The query service cuts off long queries at about a minute. |
| UK Sanctions List (FCDO) | UK listings | Keyless | Yes (Open Government Licence), entities and ships only: the licence does not cover personal data | Changed (D) | **The OFSI consolidated list closed 2026-01-28. Its old files still download and are silently frozen.** **Used as `uk-sanctions` since M5.** 6,479 designations on 2026-12-16 (4,083 people, 1,702 entities, 694 ships). Dates are dd/mm/yyyy. Some ships are listed under "IMO 9321304" as their name. Some UN references are written QDE.123 for the UN's QDe.123. Two entries open with an empty Primary Name. 305 of its ships' IMO numbers are on OFAC's list too. |
| UN Security Council list | UN listings | Keyless | No: the UN's terms allow personal, non-commercial use only. Local copies only; the test fixture is written by hand with invented entries | Live (D) | **Used as `un-sanctions` since M5, local-only.** 1,008 entries on 2026-12-17 (733 individuals, 275 entities). The stable URL redirects to a signed address on unsolprodfiles.blob.core.windows.net that expires within the hour; only the stable one is stored. 12 references carry a trailing space ("KPe.056 "). 9 dates carry a zone suffix ("2001-10-06-04:00"). The list type abbreviates the regime, and "GB" is Guinea-Bissau. Ships are entities: the two Libya listings give "IMO: nnnnnnn" and a flag state in their remarks, while 16 DPRK shipping companies give "IMO number:", which is a company number. All 272 UK and 23 EU entries in the bundled samples that state a UN reference resolve to a UN listing. Individuals' remarks, dates of birth, places of birth, documents and addresses are never read. |

### Navigational and airspace warnings

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| NGA maritime safety broadcasts | Navigational warnings, rocket-launch and space-debris hazard areas, firing and security warnings at sea | Keyless | Yes (US government work) | Degraded (D) | **Used as `nga-warnings` since M5.** The portal's API answered 503 (under maintenance) through December 2026; the daily in-force files on its apology page work: `msi.nga.mil/apology_objects/DailyMem{IV,XII,LAN,PAC,ARC}.txt`, last modified 15 Dec 2026 15:12 GMT. 420 warnings in force on 2026-12-15 (NAVAREA IV 114, NAVAREA XII 25, HYDROLANT 92, HYDROPAC 147, HYDROARC 42). The header says `IN FORCE AS OF 151445Z DEC` with no year: the year comes from the file's Last-Modified, rolled back across New Year. A message starts at its date-time group or a `MSGID/` line, and some numbers carry a suffix such as `(GEN)`. Geometry exists only in the words: three coordinate forms, numbered paragraphs and lettered parts each with its own times, radii in words, miles, metres or cables, and corridors written "within N miles of trackline". Positions that the words do not say bound an area stay positions. Warnings from 2022 are still listed (HYDROLANT 838/22), so a stored warning is kept while the file lists it, not by its age. Most of the file is routine: aids to navigation 106, obstructions 77, surveys 45, cables 35, radio services 36. Launch 10, space debris 7, hazardous operations 62, security incidents 7 (mines and drone attacks in the Black Sea, Hormuz). Every shape was checked against the coordinates written, warning by warning, by a separate script: 95 warnings, no unexplained difference. |
| FAA temporary flight restrictions | US airspace restrictions, including space operations (14 CFR 91.143) | Keyless | Yes (US government work) | Live (D) | **Used as `faa-tfr` since M5.** Three undocumented services: the map service (`tfr.faa.gov/geoserver/TFR/ows`, WFS GeoJSON, which dates itself), the list (`tfrapi/exportTfrList`) and one XML detail file per restriction (`download/detail_6_3494.xml`). On 2026-12-16 the list held 63 restrictions; the map service drew 57 shapes for 47 of them (space operations 9). 16 have no shape, 12 of them nationwide notices. Some restrictions are drawn as several shapes that the service does not name. The detail file's times are UTC whatever its time-zone field says; its `created` attribute is US Central local time and is not used. The words can say more than the shape: 4/9383 (Washington) writes a 60-mile speed-limit ring the map service does not draw. Long-standing restrictions stay listed (5/6914, from May 2025). Shapes and text were checked against each other by a separate script: 47 restrictions, the one difference explained. |
| FAA NOTAM service | Not in a first version | Access by email request | | Changed (S) | No free worldwide NOTAM source was found. |

### Country reference

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| Natural Earth | Borders, disputed areas, country codes | Keyless | Yes (public domain) | Live, static (D) | Shows de facto control, with about 100 disputed features as a separate layer. The plain two-letter code field is `-99` for some states: use the alternative field. The map bundles the 1:50m breakaway and disputed set: 28 areas, each with Natural Earth's own note, drawn hatched over the de facto borders. |
| geoBoundaries | Finer administrative boundaries if needed | Keyless | Yes (CC BY 4.0) | Live (D) | Each country file shows that state's own claim, so files overlap. |

**Country codes, per source.** A record counts under the country its source
codes it to, mapped through code tables, never by matching names: UCDP's
Gleditsch-Ward numbers, GDELT's FIPS 10-4 codes (through the basemap's
`FIPS_10`; GDELT still uses FIPS, not ISO), GDACS's ISO3, and IODA's, Launch
Library's and MISP's ISO2. Two traps: GDELT has codes for Gaza (`GZ`) and
the West Bank (`WE`) but codes many Gaza events to Israel (`IS`, with places
such as "Gaza, Israel (general)"), and UCDP codes its Gaza events to Israel
(GW 666). In the samples held, all 107 of UCDP's Gaza events and 13 of
GDELT's 21 Israel events are placed by their own coordinates in Palestine. The country pages count them where the source codes them and say
where they are placed. The sanctions lists name places in words (OFAC: "Iran";
UK: "Russia"; EU: its own codes): each list's words are mapped by a table,
and words that are not a country ("Region: Crimea", "Botswana False") are
listed, not placed.

---


## Space

Five-digit catalogue numbers ran out on **2026-07-11**. Numbering resumed at
100000. The classic two-line format cannot carry those numbers, and CelesTrak
returns "not found" for them in that format while group files in that format
silently omit them. The modern record format (OMM) is the only complete one.

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| CelesTrak GP | Orbital elements | Keyless | Yes, small and attributed (no licence text; underlying data is cleared for redistribution with citation) | Changed (D) | Re-checked directly: **6 of the 18 objects in the space-stations group are missing from the two-line format, including the crewed Soyuz MS-29, Crew Dragon 13 and Shenzhou-24.** Connections from this build environment drop intermittently at the network level. **Default format is CSV since 2026-05.** Ask for CSV or JSON explicitly. Data changes 2–3 times a day. One download per update is enforced: a repeat gets a 403, and repeated errors or more than 100 MB/day gets the address blocked. On any non-200, stop and raise a source alert. Epoch has microseconds and no time-zone suffix. |
| CelesTrak SATCAT | Owner, type, status, launch, decay, size, orbit | Keyless | Yes, as above | Live (D) | 6.8 MB CSV, updated once or twice a day. Owner and launch-site codes are CelesTrak's own tables, not ISO codes. Re-checked directly: 71,619 rows, highest number 101,643, nothing between 70000 and 99999. One debris name is shared by 3,532 objects. Radar cross-section is empty for 54% of rows. |
| CelesTrak SOCRATES | Catalog-wide close approaches; cross-check for our own screening | Keyless | Yes, small extract | Live (D) | 22 MB CSV. Seven days ahead, active payloads against everything, under 5 km. Fetch at most daily, compressed. It publishes a maximum probability figure, which we will not display as ours. Re-checked directly: 192,871 rows on 2026-12-11; the sample keeps 532 of them byte-identical (the 400 closest, and every row with a crewed station or a radio satellite). Each row carries the age of both element sets, which is how their epochs are shown. Many of its objects are debris and rocket bodies that the "active" elements file does not hold: Tesserae fetches up to 8 of those, one request each, to compute its own figure. |
| Space-Track | Element history, decay and re-entry messages, public conjunction messages | Free account | Elements, catalogue and decay data: yes, with citation. Conjunction messages: local only. | Live (S) | Strict per-class limits (elements hourly, history once ever, conjunction messages 3/day). Re-entry latitude and longitude mean the 10 km altitude point, not impact. Above 99999 use OMM. |
| TraCSS open data | Elements and operator ephemerides with planned manoeuvres | Keyless | To settle | Unverified (S) | Found during this check, not fetched. Worth a spike in M3. |
| SatNOGS DB | Transmitters and frequencies per satellite | Keyless | Yes (CC BY-SA 4.0, attribution, share-alike) | Live (D) | `alive` and `status` are crowd-edited and can be years stale. Never the only evidence that a satellite is transmitting. Re-checked directly: it still marks the ISS's 145.825 MHz packet downlink active, though ARISS moved packet to 437.825 MHz. One request per satellite. |
| SatNOGS Network | Recent good observations as evidence a satellite is being heard | Keyless: 60 requests/hour | Yes, as above | Live (D) | Filter is `norad_cat_id`. The database's parameter name is silently ignored here and returns unfiltered rows. Re-checked directly: an observation names its transmitter by the database's UUID, which is how a reception is tied to one frequency. Only "good" observations count as evidence. |
| Launch Library 2 (v2.3.0) | Launches | Keyless: 15 requests/hour | Yes, text only (images carry their own licences) | Live (D) | **The plain launch list starts at Sputnik in 1957.** Sort descending. "Upcoming" includes launches from the past day, so the same launch appears in both "previous" and "upcoming" (re-checked directly): de-duplicate by ID. The response shape depends on the `mode` parameter. The development mirror is weeks stale: schema tests only. These look like the prototype's "oldest records" and "mode" lessons. Re-checked directly: the upcoming list also kept three launches that had already flown and succeeded, so anything with a final status is dropped from "next". Times carry a precision (second, hour, day, month) that the app respects instead of showing a false minute. Launch sites, pads and maps are not used yet. |
| NOAA SWPC | Space-weather scales, alerts, K index, solar wind, X-ray and proton flux, aurora, forecasts; since M8 part 12, the week of X-ray flux that starts the "Shortwave fade" rule | Keyless | Yes (US government work) | Changed (D) | Re-checked directly: the old solar-wind files return 404; the replacement mixes SOLAR-1 (active), ACE and IMAP. On 2026-03-31 several files changed from header-row arrays to lists of objects, which looks like the prototype's "rows to labelled records" lesson. The old solar-wind files are gone; the replacements keep 24 hours, mix spacecraft, and must be filtered on `active`. Field is `Kp` in one file and `kp` in another. `xrays-7-day.json` is 4.6 MB (0.65 MB compressed), every minute of both channels for 7 days, from the primary satellite only: GOES-18 in December 2026, GOES-16 in 2024. A flare's class is its long-wave flux cut, not rounded, to one decimal (9.05 × 10⁻⁴ W/m² is X9.0). |
| GOES EXIS X-ray files (`EXIS-L1b-SFXR`) | The X-ray flux of an older flare, for a replay: NOAA's file keeps only 7 days. **Used as `goes-xrs` since M8 part 12, for replays only.** | Keyless, NOAA's open data on AWS: `noaa-goes16`, `noaa-goes18` and `noaa-goes19.s3.amazonaws.com`, folder `EXIS-L1b-SFXR/YYYY/DDD/HH/`, listed with `list-type=2` | Yes (US government work, public domain): one hour of GOES-18 (16:00 UTC on 18 December 2026, 121 files) reduced to 1-minute means with each file's size and SHA-256, and one file as received (22 KB zipped) | Live (D) | NetCDF-4 (HDF5), one file every 30 seconds (about 173 KB), a reading every second; read with h5wasm. `time` counts seconds from 2000-01-01 12:00 UTC with leap seconds left out. The long-wave channel has two sensors: `primary_xrsb` says which one each reading counts (0 the first, 1 the second); the first saturates at 6.36 × 10⁻⁴ W/m², so an X9 flare reads on the second. A reading flagged in `quality_flags` or `invalid_flags` is left out. The last file of an hour's folder starts at about :59:59.5 and runs into the next hour, so each hour also reads the last file of the hour before. The files carry boilerplate saying access is restricted; NOAA publishes them openly. Level 1b, as the instrument read it: NOAA's published class can differ by a tenth or so. |
| NASA DONKI | Flares, mass ejections, storms, notifications | Keyless at the CCMC host | Yes (US government work) | Changed (S/D) | Host moved on 2026-09-30; the old one no longer connects. An empty list is a valid "no events", so health checks must use a busy endpoint. |
| GFZ Kp | Definitive K index | Keyless | Yes (CC BY 4.0) | Live (S) | |
| Aerospace CORDS, ESA re-entry portal | Re-entry predictions | Web page; free account | No: link out | Live (D/S) | |
| ARISS status page, AMSAT status | Current ISS and amateur-satellite modes and frequencies | Web pages | No: cite and date | Live (S) | The authority for what is actually switched on. |

Space-weather effects on satellites, navigation and radio are quoted from
NOAA's published scale descriptions, all 15 levels, word for word, in
`packages/sources/src/catalog/noaa-scale-effects.ts`. www.swpc.noaa.gov is
not reachable from the build environment (services.swpc.noaa.gov is), so the
page was read through a web-fetch service on 2026-12-11; where NOAA's own
alert messages repeat a line, the words match. Nothing in those scales covers
VHF or UHF downlinks, so the pass planner claims no effect there.

Two reference tables are kept as code, each with the page and the day it was
read: CelesTrak's owner codes (`satcat-codes.ts`) and the operators' own
statements of what is switched on (`radio-list.ts`, from ARISS and AMSAT).
**CelesTrak's catalogue uses four owner codes its own list does not define:**
JOR, KWT, SVK and UGA (re-checked on sources.php on 2026-12-16). Their
objects are JY1SAT, KUWAITSAT-1, SKCUBE and GRBALPHA, and PEARLAFRICASAT-1,
so the country pages read them as ISO alpha-3 and say so.

### What the RTL-SDR can hear (checked late 2026)

| Satellite | Catalogue no. | Downlink | Mode | State | Needs |
|---|---|---|---|---|---|
| Meteor-M N2-3 | 57166 | 137.100 or 137.900 MHz | LRPT weather imagery, 72k symbols/s | Working; antenna partly deployed, so weaker | V-dipole or QFH |
| Meteor-M N2-4 | 59051 | 137.900 or 137.100 MHz | LRPT weather imagery | Working | V-dipole or QFH |
| ISS | 25544 | 145.800 MHz | Voice; image events | Working | Quarter-wave or dipole |
| ISS | 25544 | 437.800 MHz | Cross-band repeater downlink | On | Small Yagi helps |
| ISS | 25544 | **437.825 MHz** | Packet (APRS) | On. Was 145.825 MHz until 2026. | Small Yagi helps |
| SO-50 | 27607 | 436.795 MHz | FM repeater | Working | Yagi |
| RS-44 | 44909 | 435.610–435.670 MHz | Linear transponder | Working, busiest | Yagi |
| AO-73 | 39444 | 145.935 MHz | Telemetry | Working | Dipole |
| AO-91 | 43017 | 145.960 MHz | FM | Sunlit passes only | Dipole |
| GOES-19, GOES-18 | 60133, 51850 | 1694.1 MHz | HRIT full-disc imagery | Working | About a 1 m dish and a filtered amplifier. Americas and Pacific only. |

Corrections to the brief's list:

- **NOAA-15, NOAA-18 and NOAA-19 are gone.** All three were decommissioned
  between June and August 2025. There is no APT imagery on 137 MHz any more.
- **ISS packet has moved to 437.825 MHz** according to ARISS's status of
  2026-11-24. The SatNOGS database still lists 145.825 MHz as active, which is
  exactly why it cannot be the only source.
- Both Meteor satellites use both frequencies and switch between them. The
  planner will show the frequency last observed, with its date.
- The last ISS image event was on 437.550 MHz.

Marginal or out of reach with this radio alone: Meteor HRPT at 1700 MHz (needs
a tracked dish), MetOp at 1701.3 MHz (signal wider than the radio's bandwidth),
PO-101 and the Tevel2 series (unreliable). Not included: CAS-4, XW-2 and the
first Tevel series (ended or re-entered).

### Libraries

| Library | Role | Status | Notes |
|---|---|---|---|
| satellite.js 7.2.0 | SGP4 | Live (D) | MIT, no dependencies. Accepts OMM records directly and handles catalogue numbers above 99999. 7.2.0 fixed a microsecond epoch loss. |
| ootk 8.3.0 | Not used | | AGPL: incompatible with the intended licence. |
| Vallado SGP4 verification set | Reference vectors and expected output | Live (D) | On GitHub, reachable from the build environment. |

---

## All-source modules (M8)

### Imagery and geospatial

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| Sentinel-2 at a place (`sentinel2-look`) | The look at a place on the Imagery screen (M8): true colour before and after a finding's time, 5 to 20 km across at 10 to 40 m a pixel | **Keyless**: anonymous listing and byte-range GET on the `sentinel-cogs` bucket (`sentinel-cogs.s3.us-west-2.amazonaws.com`), Element 84's cloud-optimised copy of ESA's level-2A products. A lookup service: asked only at a person's request, never while local-only is on | Yes: a month's listing and one scene's tile information as samples; three replays carry a stored look (listings, tile information and classification blocks as captured, pictures as the 512-pixel crops made from them, with the SHA-256 of every range read). Credit: “Contains modified Copernicus Sentinel data [year], processed by ESA” | Live (D) | Checked 2026-12-17. Folders are `sentinel-s2-l2a-cogs/<zone>/<band>/<square>/<year>/<month>/<scene>/`, zones and months unpadded (`5/Q/KB`, `2025/4`). `TCI.tif` is 200 to 320 MB, tiled 1,024 at 10 m with Deflate and predictor 2, overviews tiled 512 at 20, 40, 80 and 160 m; a 5 km picture over a dense port reads 5 to 6 MB (two blocks), at 20 m about 1.7 MB. `SCL.tif` blocks are about 10 KB. **The tile information's `cloudyPixelPercentage` read 0.0 for every scene tried**; cloud is measured from `SCL` over the view. **`SCL` calls smoke cloud** (Shahid Rajaee the morning after: 99.9%), and marks defective pixels as class 1 where the picture is black (Toropets, 16 September 2024: an 11% stripe). Two products of one pass (`_0`, `_1`): a reprocessing or a split pass. Tile corners are not always round (40RDR starts 20 m north of its square). The STAC search service (`earth-search.aws.element84.com`) is not yet allowed and is not needed. |
| Thermal satellite passes (`viirs-passes`) | Cloud at a finding's place (M8): when NOAA-20 and NOAA-21 passed over a place, so a pass that saw no fire can be told from no pass at all | **Keyless**: NASA's Common Metadata Repository, `cmr.earthdata.nasa.gov/search/granules.json`, asked for the VIIRS 375 m active-fire granules (`VJ114IMG` version 002 for NOAA-20, `VJ214IMG` for NOAA-21; `…_NRT` for the last few days) whose footprint holds a point, in a time window. A lookup service. The host was allowed on 2026-12-18 | Yes: NOAA-20's passes over Shahid Rajaee port on 25 and 26 April 2025 (5 granules, 24 KB); the two fire replays carry the answer for their own day, kept as received with its SHA-256 (catalogue records, NASA open data) | Live (D) | Checked 2026-12-18. Ask with `short_name`, `version`, `point=lon,lat` (longitude first), `temporal=from,to` and `sort_key=start_date`; pages of up to 200 by `page_num`. Each entry has `producer_granule_id`, `time_start`, `time_end`, `day_night_flag` and `polygons` (one ring, “lat lon lat lon …”). No login is needed to search. **FIRMS lists hotspots, not passes**: a pass that saw nothing leaves no row there. **FIRMS's `acq_time` is when the hotspot's pixel was scanned**, to the minute, within its six-minute granule (0850 in the granule of 08:48 to 08:54), not the granule's start. Checked on both replays: every NOAA-20 hotspot within 3 km of the place in the day examined lies in a listed granule. Near the poles or across the date line a footprint comes as several rings or a box; only the first ring is kept, for drawing. |
| Element 84 Earth Search | Sentinel-2 search (STAC) | Keyless | No | Not used | The bucket is listed directly instead; its search service is not reachable from this environment. Landsat on this service is requester-pays. |
| Microsoft Planetary Computer | The only no-account route to Landsat | Keyless token signing | Yes | Changed (D) | Tokens expired about 15 minutes after issue, though the docs promise 24 hours. Read the expiry field. |
| Copernicus Data Space | Full Sentinel archive; single files inside a product | Free account | Yes, with credit | Live (S) | Access token lasts 10 minutes. Quotas may be lowered. |
| NASA FIRMS | Moved to Natural hazards: used from M6 | | | | |
| NASA GIBS | Daily global true-colour and night-time imagery | Keyless tiles | Yes | Live (D) | Use the NOAA-20 layers. Suomi NPP and Terra layers are frozen. |
| NASA Black Marble | Measured night lights | Free Earthdata login | Yes | Live (S) | The NOAA-20 product replaces the ended Suomi NPP one. |
| Sentinel-1 interference reports (`sentinel1-rfi`) | Radar interference: a map layer of where Sentinel-1 heard it over 30 days, and the fusion rule “New radar interference” (M8). Never says what transmitted. | **Keyless**: anonymous listing and GET on `sentinel-s1-l1c.s3.eu-central-1.amazonaws.com`, the open copy Sinergise keeps | Yes: one day read in full, and 30 earlier days in `history/`, reduced to footprints and measurements (Copernicus terms: free, full and open, with “Contains modified Copernicus Sentinel data”) | Live (D) | Re-checked directly on 2026-12-17. Folders are `GRD/YYYY/M/D/IW/{DV,DH,SV,SH}/<product>/` with **unpadded month and day**. Each product has `preview/map-overlay.kml` (a `gx:LatLonQuad` from lower left, anticlockwise; its top is the first line and its left near range, checked against ESA's geolocation grid within 2 km on an ascending and a descending pass) and `annotation/rfi/rfi-iw-{vv,vh,hh,hv}.xml` (14–42 KB). What counts is each `rfiDetectionFromNoiseReport`: one per sub-swath about every 5.5 s, with ESA's `rfiDetected` flag; the polarisations are measured at the same instants. **A footprint across the antimeridian is written with longitudes past 180** (181.27 on 18 November 2026). Reports begin about January 2022 (none in September 2021). A day is about 900 IW products from Sentinel-1C and 1D (1A retired), 16,700 measurements and 600 flagged; products keep arriving for about a day, so a day is read 36 hours after it starts. No image is read. Catalogue metadata wrongly marks the bucket as paid. A replay reads only the products near its place: those that started within two hours either side of 06:00 and 18:00 local solar time at its longitude (the products of 16 November to 15 December 2026 all fell within 1.3 hours, up to 60° of latitude) with a footprint within its distance. |
| GOES-East and GOES-West infrared (`goes-east-ir`, `goes-west-ir`) | The Imagery screen and the map layer “Clouds now (infrared)” (M8): band 13 (10.3 µm) full disc | **Keyless**: anonymous listing and GET on the `noaa-goes19` and `noaa-goes18` buckets (`*.s3.amazonaws.com`), NOAA's Open Data Dissemination Program | Yes: one scan each, averaged to 8 km and coded in 8 bits (NOAA asks for attribution; modified data must not be called original or imply endorsement) | Live (D) | Re-checked 2026-12-17. One file per scan under `ABI-L2-CMIPF/YYYY/DOY/HH/`, named `OR_ABI-L2-CMIPF-M6C13_G19_s<start>_e<end>_c<created>.nc`: 24 MB for band 13 (368 MB for all sixteen bands, never read). A scan starts every 10 minutes and takes about 9.5; its file is on S3 about 25 s after it ends. NetCDF-4 (HDF5): `CMI` is packed 16-bit with `_FillValue` −1, which is 65535 read unsigned (read it as unsigned, or warm pixels turn negative), scale about 0.0615 K; `DQF` above 1 marks bad pixels. The file's own `min/max/mean_brightness_temperature` are taken before packing, so they differ from the decoded values by up to one count (0.03 K seen). **Files carry a boilerplate attribute, “Access is restricted to approved users only”**, though NOAA publishes them openly. GOES sweeps the x angle (`sweep_angle_axis = x`), unlike Meteosat and Himawari. |
| Himawari infrared (`himawari-ir`) | The same, for Asia and the western Pacific | **Keyless**: anonymous listing and GET on `noaa-himawari9`, NOAA's copy of JMA's data | Yes: one scan, reduced as above (JMA via NOAA, marked as modified). Only NOAA's copy is read: JAXA's and DIAS's copies have other terms | Live (D) | Re-checked 2026-12-17. `AHI-L1b-FLDK/YYYY/MM/DD/HHMM/` every 10 minutes, band 13 in ten segments, `HS_H09_<date>_<HHMM>_B13_FLDK_R20_S<nn>10.DAT.bz2`, 24 MB in all; the last arrives about 15 minutes after the timeline starts, so take the newest timeline with all ten. Himawari Standard Data, version 1.3: eleven header blocks (block 10's length is 4 bytes, not 2), counts to radiance to brightness temperature by Planck and JMA's correction polynomial. **The bz2 files are multi-stream**: a decoder that stops at the first stream reads 900 KB of 2.4 MB. **Pixels past the Earth's edge hold counts that read 70–170 K**: cleared by geometry, not by value. Navigation correction is zero in every file seen; a file that needs one is refused. Sweeps y, as Meteosat. |
| Meteosat infrared (`meteosat-0-ir`, `meteosat-iodc-ir`) | The same, for Europe, Africa, the Middle East and the Indian Ocean: SEVIRI channel 9 (10.8 µm) from Meteosat-10 at 0° and Meteosat-9 at 45.5° E | **Free EUMETSAT account**: `EUMETSAT_USERNAME` and `EUMETSAT_PASSWORD` (or once, `EUMETSAT_REFRESH_TOKEN`), signed in at `user.eumetsat.int` (an 8-hour access token); the open search, the download service and the Data Tailor at `api.eumetsat.int` | Yes: the 22:00 UTC hourly scan of 17 December 2026 from each, taken once over an hour old, halved to 6 km (Core data under CC BY 4.0: “Contains modified EUMETSAT Meteosat data 2026”, marked as modified and not endorsed) | Live (S) | Checked 2026-12-17. **Only the hourly scan is Core data**: the repeat cycle that starts on the hour. The scans at 15, 30 and 45 minutes past, and any scan under an hour old, are under a personal licence: never fetched (the first three) or never bundled (the last); the capture tool refuses both. Search (open): `data/search-products/2.0.0/os?format=json&pi=EO:EUM:DAT:MSG:HRSEVIRI` (or `…-IODC`) with `dtstart` and `dtend`. A scan is a zip of 120 MB holding one 271 MB native file with all 12 channels interleaved line by line. **The Data Tailor** (`epcs/2.0.0/customisations`, a form POST of `product_paths` and `chain_config` `{"product":"HRSEVIRI","format":"msgnative","filter":{"bands":["channel_9"]}}`) returns the same format with channel 9 alone, 18.3 MB, in 50 to 75 s; poll it every 10 s, fetch the file, then delete the job (`PATCH customisations/delete`), as jobs count against a small quota. **A job now and then ends FAILED** and runs on a second asking; its log names the worker's address and your user id, so only its last error line is kept, with those removed. **Each token renewal replaces the refresh token**: keep the new one at once (Tesserae keeps it in `user.db`), or the next renewal fails. A cloud session starts with no `user.db`, so a token saved in the environment works for one session only. **Signing in with username and password**, as EUMDAC 4 does: open `cas/oidc/oidcAuthorize` (client `api-public-auth-code`, redirect `https://api.eumetsat.int/cli`, PKCE S256, `response_mode=fragment`); it redirects to `cas/login`, a page with two forms: the first (`action="login"`) holds a one-time hidden `execution` value of about 6,700 characters, the second is for Google. Carry the cookies it sets (a sticky route and a session, both `Path=/cas`). POST the first form's hidden fields with `_eventId=submit`, `username` and `password`; a wrong password is answered 401 with the page again. Then follow the redirects until one points at `https://api.eumetsat.int/cli#code=…&state=…`: the code is read from that address, which is never fetched, and exchanged at the token service with the PKCE verifier. About six requests. Checked to the form on 2026-12-18, with no account; the steps after are as EUMDAC 4.0.0 takes them. **Multi-range requests fail** (whole file, HTTP 500 or 400, or a minute for 50 ranges): only single byte ranges. MTG FCI through the Data Tailor came out larger (124 to 158 MB), so it saves nothing there; reading one FCI chunk's channel by byte ranges would touch about 53 KB of HDF5 index and a 0.84 MB block. SEVIRI native format: lines run south to north and columns east to west; 10-bit counts packed big-endian; calibration slope and offset per channel in the header, then EUMETSAT's published coefficients to brightness temperature. The Data Tailor masks the milliseconds in the text header's times (“XXX”). **Meteosat-9 is in an inclined orbit** (7.5° N on 17 December 2026) while its image is resampled to the equatorial grid: the far south holds pixels as cold as 138 K, seen past the true edge. Its true position comes from the orbit polynomials in the file; pixels seen more than 85° from straight down from there are cleared. Decoder checked against satpy 0.60: identical masks and within 0.0001 K over every pixel of both scans. Sweeps y. |
| Bellingcat Radar Interference Tracker | Method reference only | Needs a Google Earth Engine account | | Stale (D) | Last changed 2022. Not a dependency. |

### Bundled assets

| Asset | Role | Licence | In repo | Notes |
|---|---|---|---|---|
| Natural Earth | Default basemap | Public domain | Yes | Countries are 0.8 MB at medium and 4.9 MB at high detail. |
| Protomaps world extract | Optional detailed basemap pack | ODbL, OpenStreetMap attribution | No: release asset | Zoom 0–6 is 44 MB. Downloaded once, then served locally. |
| NASA Blue Marble, Black Marble | Globe day and night textures | NASA, credited | Yes | Available up to 13,500 × 6,750 and beyond. |

### Physical signatures

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| EMSC SeismicPortal | Moved to Natural hazards: used from M6 | | | | |
| ISC event service | Reviewed catalogue with event types (explosion, earthquake) | Keyless | To settle | Live (D) | |
| EarthScope/IRIS event service | Not used | | | Dead (S) | Retired 2026-06-01. |
| Safecast | Radiation measurements | Keyless | Yes (CC0) | Live (D) | Default order returns old rows. Filter by capture date. |
| BfS ODL, Germany | The "Raised radiation" fusion rule and the "Radiation now" map layer: each station's hourly gamma dose rate against its own usual level. **Used as `bfs-odl` since M8 part 11.** | Keyless. BfS's open data service, `www.imis.bfs.de/ogc/opendata/ows` (WFS 1.1.0): `odlinfo_odl_1h_latest` as JSON for the stations, `odl_brutto_1h` as CSV for one UTC day of readings, asked for with `source` = BfS and the day's hours | Yes (Datenlizenz Deutschland – Namensnennung 2.0, "© Bundesamt für Strahlenschutz (BfS), dl-de/by-2-0"): the station list at 15:00 UTC on 18 December 2026 (1,672 stations), and 10 days of readings, 9 to 18 December 2026, each day reduced to hourly values by station (about 240 KB) with the size and SHA-256 of the CSV read | Live (D) | **The bare address `imis.bfs.de`, which some BfS pages still give, answers 404 to everything: use `www.imis.bfs.de`.** The hourly layer also serves EURDEP's European exchange, German state networks and BfS's stations abroad: ask with `source` = BfS (see EURDEP below). Asked without a time filter, it takes minutes and times out; one day with a filter is 3.1 MB of CSV (0.28 MB compressed) in 2 to 3 seconds. Times in the CSV carry no "Z" but are UTC; the hours of day D end at D 01:00 to D+1 00:00. A reading arrives about 35 minutes after its hour ends, and `validated` is 1 even for that newest hour. Station IDs are `DEZ` and four digits; ODL-Info's station page uses the 9-digit `kenn`. Places are rounded to 0.01° by BfS; in December 2026 six defective stations were placed at an impossible (3007.11, 589.28) and are left out. Natural levels are 0.05 to 0.25 µSv/h. **Rain and snow raise readings for a few hours, up to about three times**: on 10 to 18 December 2026 every hour at 1.3 times a station's usual level or more had rain within 30 km in the 6 hours before, so the DWD radar below is read beside it. BfS changed how readings are computed on 1 July 2025 (levels rose slightly). The per-station rain layer (`odlinfo_timeseries_precipitation_15min`) is served but empty. |
| DWD RADOLAN RW, Germany | Rain round each radiation station: the "Raised radiation" rule judges only hours with no rain near. **Used as `dwd-rain` since M8 part 11.** | Keyless, `opendata.dwd.de/climate_environment/CDC/grids_germany/hourly/radolan/recent/bin/`, one file per hour, asked for by name | Yes (CC BY 4.0, DWD terms of use, "Source: Deutscher Wetterdienst"): 10 days, 9 to 18 December 2026, reduced by Tesserae to the most rain in each 5 km square (23 to 300 KB a day), each hour with its file's size and SHA-256, and one hour's file as received (38 KB) | Live (D) | The radar composite adjusted to rain gauges, hourly, 900 by 900 cells of 1 km. A file is named by the end of the hour it sums (`raa01-rw_10000-YYMMDDHHMM-dwd---bin.gz`): the one at 15:00 is the rain from 14:00 to 15:00 UTC. Since 2023 one is published every 10 minutes, each the hour just ended; only those on the hour are read. Files appear about 25 minutes after their hour ends. **The folder listing is 15 MB** (every file since 1 January 2025): ask by name, never list. Older years are monthly archives under `historical/`. A file is a text header ending in byte 0x03 (`BY` is the whole file's length, `PR E-01` tenths of a millimetre, `INT 60`, `GP 900x 900`), then two-byte little-endian values: 12 bits of rain and flags (0x2000 no data, 0x8000 clutter). Row 0 is the south. The grid is polar stereographic, true at 60° N and centred on 10° E, on a sphere of 6,370.04 km: the south-west corner (46.9526° N, 3.5889° E) and the north-east (54.7405° N, 15.7208° E) fall within 3 m of where that puts them. A 5 km square is 4.8 km on the ground at 51° N. A dry hour is a file of under 10 KB, a wet one 35 to 40 KB. A square with any cell of no data is kept as unknown, and an hour with rain unknown near a station is not judged. The server sometimes drops a connection: a fetch tries again. |
| EPA RadNet | US radiation network | Keyless | Yes (US government work) | Live (S) | |
| EURDEP | Not used | | No | Live (D) | The European exchange of radiation readings is served beside BfS's own in BfS's hourly layer, but its terms forbid any use beyond its own purpose without each provider's written agreement. Tesserae asks BfS's layer for `source` = BfS only, and never stores EURDEP's rows. |
| Raspberry Shake, BGR infrasound products | Candidates for explosion signatures | | To settle | (S) | Evaluate in M8. |

### Financial

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| GLEIF | Legal-entity identifiers and ownership links | Keyless | Yes (CC0) | Live (D) | 3.5 million records. |
| ICIJ Offshore Leaks | Offshore entities | Bulk download | Entity-only extracts (ODbL, CC BY-SA) | Live (S) | Contains named individuals. |
| UK Companies House | Company records | Free key | Local only (personal names) | Live (S) | |
| SEC EDGAR | US filings | Keyless, but requires a contact string in the request | Yes (US government work) | Live (S) | Disabled until you set a contact string. It is never committed. |
| OpenCorporates | Not used | | | Degraded (S) | Paid. |
| FAA aircraft registry | Aircraft ownership | Bulk download | Local only (personal names) | Live, changing (S) | Owners can now have names withheld. |
| vradarserver/standing-data | Aircraft type and operator reference | GitHub | Yes (CC0) | Live (D) | |
| wiedehopf/tar1090-db | Aircraft register with military flags | GitHub | Local only: no licence file | Live (D) | Fetched at run time. |
| OFAC digital-currency addresses (0xB10C extract) | Sanctioned ledger addresses | GitHub | Yes (MIT) | Live (D) | 18 chains. |
| mempool.space, Blockstream | Public-ledger lookups | Keyless | n/a | Live (D) | Limits undisclosed. A lookup reveals the address of interest. |
| Ransomwhere | Static historical set only | | | Degraded (D) | |

### Social

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| Bluesky Jetstream | The "Strong earthquake" fusion rule: how many accounts wrote a word for an earthquake, per five-minute slot and declared language, round each strong earthquake. **Used as `bluesky` since M8 part 13.** | Keyless. A WebSocket at `jetstream.us-east.bsky.network`, new posts only (`collections=app.bsky.feed.post`), read from a time (`cursor`, in microseconds) up to 36 hours back. Nothing is ever sent on it | Yes (counts only, under Bluesky's Terms of Service and Developer Guidelines): the 30 slots round the magnitude 7.1 east of Hokkaido, 10:50 to 13:20 UTC on 18 December 2026, 84 KB | Live (D) | **Counts only: no post, text, account or name is kept. The accounts in a slot are held in memory to count each once, then forgotten.** About 50 new posts a second on 18 December 2026, as plain JSON: the live stream offers no compression. Old posts imported from elsewhere stream past as new: from 18:29 to 18:34 UTC on 18 December 2026, 160,000 of 177,000 came from three accounts and were over 30 days old, so a post counts only if made within 10 minutes of when the stream saw it. With them an hour of stream was about 1 GB, 10 to 25 GB a day if read nonstop, so it is read only round strong earthquakes, from two hours before to half an hour after. A read catches up at about 50 times real time. Replay reaches back 36 hours on the public instances; older needs the archive, which needs a key, so a missed earthquake stays missed. The connection drops every few minutes when reading fast: taken up again from the last sequence number, which comes again and is skipped. A language is the one the app declared, usually the phone's; about one post in nine declares none. Bots post about every catalogued earthquake within a minute, and one account sent over 900 posts in a minute: accounts are counted, not posts. Few write on Bluesky in Indonesian (50 to 140 posts an hour on 17 and 18 December 2026) or Russian (120 to 440). |
| Bluesky search (`searchPosts`) | Not used | Needs a sign-in for programs since January 2025 | | Changed (D) | Bluesky asks that search be used only for what a person types. A finding links to bsky.app's own search, with the word, language and times, for a person to open. |
| Mastodon | Hashtag timelines | Depends on the instance; your own token | Local only | Live (D) | Some instances, including infosec.exchange, now require a token. |
| Telegram public previews | Manual, opt-in viewing only | | | Restricted (S) | Terms prohibit automated reading and aggregation. |
| Reddit | Not used | | | Dead (S) | Public API closes March 2027. |

### Communications and your own receiver

| Source | Used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| APRS-IS | Packet radio from the internet side | Keyless read-only login with a filter | To settle | Live (D) | Receive-only by protocol. |
| airframes.io | Aggregated aircraft data messages | Keyless for now; keys planned | Local only (feeder names and locations) | Live, unstable terms (D) | |
| aprs.fi API | Not used | | | | Terms forbid collecting or archiving. |
| wspr.live (WSPRnet) | The "Shortwave fade" fusion rule: how many short-wave signals were heard, on sunlit and on dark paths, against the same slot on the 7 days before. **Used as `wspr` since M8 part 12.** | Keyless. A public ClickHouse database at `db1.wspr.live`, asked with one SQL query in `?query=` (GET only), table `wspr.rx`. One request per UTC day returns counts per 10-minute slot, band and side of the Earth, never a report | Yes (wspr.live's terms: own research and projects, results free of charge for everyone, nothing commercial; credit "WSPR data: wspr.live, from the reports sent to WSPRnet (wsprnet.org)"): counts for 16 days, 3 to 18 December 2026 (the 18th to 17:00 UTC), each with its request and the size and SHA-256 of the answer, 388 KB in all | Live (D) | **Reports name stations by callsign, which identifies a person: Tesserae's query asks for counts only, and a test fails if it names any other column.** About 6 million reports a day, every two minutes, from thousands of amateur beacons and receivers, mostly in Europe and North America: from about 01:00 to 06:00 UTC, with the Sun over East Asia and the western Pacific, too few sunlit reports are usual to judge anything. About 20 requests a minute at most; other parameters and most headers are stripped, and POST is refused. Answers are capped at 100,000 rows (a day's counts are under 4,000). Times are UTC. Stations are placed by grid square (about 1° by 2°). In 2024 the first seven minutes of each hour held about 5% of the usual reports; gone by December 2026. Reports keep arriving for minutes, so a slot is counted only once it ended 20 minutes before. Network faults cut every path at once (17 September 2024, 08:00 to 11:00 UTC), and a great storm cuts the dark side too (11 May 2024): the dark paths tell both from a flare. |
| PSK Reporter | Not used | | | | Asks programs not to read it automatically. |
| GIRO ionosondes (`lgdc.uml.edu`) | Not used | | No | | Measured ionosphere heights would show a fade directly, but its data may be passed on only to people with a GIRO account, so nothing could be bundled or shown. |
| KiwiSDR, WebSDR | Manual listening only | | | Unverified | No API. Automated use takes scarce slots from people. |

Decoders the receiver adapters will read from. All were confirmed maintained
in 2026 except where noted.

| Decoder | Signal | Interface the adapter reads |
|---|---|---|
| readsb, dump1090-fa | Aircraft (ADS-B) | `aircraft.json`, network output |
| AIS-catcher | Ships (AIS) | JSON over UDP, TCP or HTTP |
| acarsdec (f00b4r0 fork) | Aircraft data messages (ACARS) | JSON over UDP |
| dumpvdl2 | Aircraft data messages (VDL2) | JSON to file or UDP |
| dumphfdl | HF data link (last release 2025-11) | JSON to file or UDP. One radio covers only part of the band. |
| Dire Wolf | Packet radio (APRS) | KISS over TCP, CSV logs |
| SatDump | Weather-satellite imagery | Product directories: `dataset.json`, and per instrument `product.cbor` with one PNG per channel. Read by the receiver screen since M8; see below. The command line changed in 2026. |
| radiosonde_auto_rx | Weather balloons | JSON over UDP. Uploading must be switched off. |
| rtl_power | Spectrum sweeps | CSV |

**SatDump passes, as read (M8).** Tested on SatDump 1.x products of
Meteor-M's MSU-MR. Traps:

- `product.cbor` is CBOR, not JSON. It holds the orbit elements used, a
  time for each block of 8 lines, and the projection settings
  (`normal_single_line`: scan angle, roll, pitch and yaw offsets, a time
  offset and a time filter).
- The channel PNGs are 16-bit, but the values are 8-bit times 256.
- About half the blocks in a weak pass carry no time (141 of 254 in the
  sample), and their lines hold nothing. They are left out and counted.
- The time filter drops the first time and the first after each gap over
  10 s, as SatDump's does; blocks in the sample are about 1.23 s apart.
- Placed with the stored settings alone, the sample sat 7 km north and
  2 km east of the coastlines; a second pass tested, not bundled, 9 km.
  Hence the coastline check. It is set up for MSU-MR's daylight channels
  only: thermal channels see land and sea differently by day and night.
- SatDump 2.0 changes the product layout; not read yet.

The sample in `assets/receiver-sample` is one pass of Meteor-M N2-3 received
in Bengaluru on 16 November 2023 and decoded by carbform, copied unchanged
from [carbform/noaa_meteor_images](https://github.com/carbform/noaa_meteor_images)
on 2026-12-17 under the GNU GPL 3.0. Its raw frames and composites are left
out. It is shown only when no folder of your own is set, marked as a
sample, and is never mixed with your passes.

**RTL-SDR Blog V4.** 500 kHz to 1.766 GHz, about 2.5 MHz of stable bandwidth.
HF works by simply tuning (built-in upconverter). The bias tee is switched in
software. It needs current drivers: old distribution packages fail.

**Reception and the law.** For the docs, to be reviewed before publishing:

- *United States.* Receiving unencrypted aircraft and ship transmissions is
  permitted (18 U.S.C. §2511(2)(g)). Republishing message content is the grey
  area (47 U.S.C. §605).
- *United Kingdom.* The Wireless Telegraphy Act 2006, section 48, makes it an
  offence to obtain or disclose the contents of messages not meant for you.
  Decoded aircraft data messages are the exposure.
- *European Union.* Not harmonised. Germany, for example, criminalises passing
  on the content or even the fact of reception.
- The app will say: check national law, and do not publish decoded third-party
  messages. Message content is excluded from exports by default.

---


### From Bellingcat's toolkit (checked 2026-12-21)

Bellingcat's [online investigations toolkit](https://bellingcat.gitbook.io/toolkit)
lists about 240 tools. Most are websites for a person to use by hand, or
sources already above (FIRMS, GIBS, Copernicus, Global Fishing Watch, Equasis,
OpenSanctions, GLEIF, ICIJ, Companies House, Shodan InternetDB, urlscan, crt.sh,
GPSJam and others). Six had data a program could read and were not yet here.
None is built. Only Open Ownership's files could be fetched from this build
environment; `web.archive.org`, `data.humdata.org` and `comtradeapi.un.org` are
not allowed hosts, so those entries come from the providers' documentation.

| Source | Would be used for | Access | Sample in repo | Status | Notes and traps |
|---|---|---|---|---|---|
| Internet Archive Wayback Machine | Investigate: when a domain or address was first archived, how its pages changed, and a dated copy beside a case's evidence | Keyless: the CDX index (`web.archive.org/cdx/search/cdx?url=…&output=json`) and the availability check (`archive.org/wayback/available?url=…&timestamp=…`). A lookup service | To settle: the terms grant access “for scholarship and research purposes only” and say nothing on republishing index rows | Live (S) | The CDX answer is gzip unless `gzip=false`; in JSON its first row is the field names (`urlkey`, `timestamp`, `original`, `mimetype`, `statuscode`, `digest`, `length`). One query returns at most 150,000 rows: page with `showResumeKey` or the pagination calls. `collapse=timestamp:8` gives one capture a day. Owners can have captures removed, so a missing capture proves nothing. **Never use Save Page Now**: it makes the Archive fetch the page, which contacts the thing being investigated. |
| OpenStreetMap (through Overpass or extracts) | What stands at or near a finding's place: airfields, ports, power stations, military areas, masts | **Not the main Overpass server**: `overpass-api.de` is “for use by the OSM community only” and discourages apps that only read data. Other public servers (`overpass.private.coffee`, no rate limit) or, better, a regional extract from Geofabrik cut once with osmium | Yes (ODbL: “© OpenStreetMap contributors”, with a link to the licence; a database built from it is shared under ODbL too) | Live (S) | Tags are what mappers chose: `military=*` is patchy and sometimes removed on purpose, so absence means nothing. Overpass answers 429 when a user's slots are busy and 504 when a query asks too much; the default limits are 180 s and 512 MiB. The basemap's Protomaps pack is already OSM, but holds no tags to query. |
| UNOSAT on HDX | A map layer of published satellite damage and flood assessments: footprint, date, what was assessed and a link | Keyless: HDX's catalogue (`data.humdata.org/api/3/action/package_search?fq=organization:unosat`); files are served from `unosat.org` | Per dataset: of 1,465 on 2026-10-06, 1,119 were CC BY-SA, 321 “Other” (read each), 23 CC BY and 2 CC BY-IGO | Live (S) | One dataset per assessment, marked “update frequency: never”; new ones appear when a crisis does (floods in the Republic of the Congo, October 2026). Files are zipped shapefiles and file geodatabases, with attribute names that change between assessments. Some “Gaza” titles are Gaza province in Mozambique. Start with the catalogue's footprints and dates, not the building-level data. |
| Open Ownership (BODS data) | Who owns a company, across registers | Keyless bulk files on `oo-bodsdata.s3.amazonaws.com` | Yes (UK and GLEIF data in BODS 0.4: CC0) | Degraded (D) | Fetched 2026-12-21: the UK file (3.3 GB of JSON zipped) and the GLEIF file (1.1 GB) were both written on 11 March 2025, and nothing since. The older files (UK, Denmark, Slovakia, the combined register) answer 403. The Open Ownership Register closed on 29 November 2024. **Not used**: 21 months old, and its UK data is Companies House's own register, better read there; GLEIF's relationships are already used. |
| UN Comtrade | Trade between countries by commodity, such as dual-use goods | Keyless preview (`comtradeapi.un.org/public/v1/preview/…`: 500 rows, one period and commodity a call), or a free key: 500 calls a day, 100,000 rows a call, one call a second | Local only: “provided for internal use only and may not be re-disseminated in any form without UNSD's permission”, except small amounts (under 100,000 rows in all) and free charts. Credit “Source: UN Comtrade.” | Live (S) | Annual and monthly figures, as reported by each country months or years later: background for a country page, never a live signal. Reporters disagree (one country's exports rarely match its partner's imports). Scraping the website gets an account suspended; use the API. |
| Etherscan | Ethereum address and transaction lookups | Free key required (no keyless API since V2): 3 calls a second, 100,000 a day, at most 1,000 rows per list call since 1 July 2026; Base, BNB Chain, OP, Avalanche and Gnosis need a paid plan | No | Live, restrictive (S) | **Not used**: the free plan is for personal and research use, the API terms forbid copying or republishing what it returns, and the site's terms forbid using its data for “automated data collection, or dataset creation” without written permission. A lookup also tells Etherscan which address is of interest. The OFAC address list above already marks sanctioned addresses. |

Three methods from the toolkit need no new source:

- **Keep evidence as Bellingcat's Auto Archiver does.** For each item a case
  cites, keep the bytes as fetched, their SHA-256, the address and the time of
  fetching, and where one exists, the Wayback copy's address. The imagery
  replays already keep SHA-256s this way.
- **Lookalike domains.** Flag a domain in Investigate whose name, once its
  Punycode is decoded, uses mixed scripts or characters that look like those
  of a domain on the Yours screen. Unicode's confusables table (UTS #39) is
  enough, offline.
- **Sun and shadows.** The sun's height and direction for a place and time,
  worked out offline (NOAA's solar position method), to check whether shadows
  in a picture fit the time claimed. No data source is needed.

## Candidates from the brief that are not used

| Candidate | Why |
|---|---|
| NVD as the primary record source | Enriches only a subset since April 2026. Kept as enrichment. |
| CISA Vulnrichment as a separate ingest | Already inside the CVE records. |
| ExploitDB as a signal of fresh exploits | Barely updated. Kept as history. |
| Feodo Tracker | Five stale rows. |
| SSLBL IP list | Deprecated 2025-01. |
| ACLED | No API for individuals; terms forbid dashboards. |
| OpenSky | No navigation-integrity fields; automated use needs a written licence. |
| GDELT GEO API | Gone. |
| NOAA-15, NOAA-18, NOAA-19 | Decommissioned in 2025. |
| ISS packet on 145.825 MHz | Moved to 437.825 MHz. |

Found dead or closing during the check, though not in the brief: aisstream.io
(closes 2026-12-31), C2-Tracker, ransomwatch, PhishTank registration, Reddit's
public API, EarthScope's event service, OpenCorporates' free tier, the UK OFSI
consolidated list, the old DONKI host, SWPC's old solar-wind files.

## Capturing samples

Reachable directly from the build environment, so these can be captured and
tested there without help:

- GitHub and GitLab: CVE records, KEV mirror, EPSS archive, NVD mirror, CISA
  advisories, Metasploit and nuclei indexes, proof-of-concept index, ExploitDB,
  ATT&CK, MISP galaxy and warning lists, SPARTA mirror, blocklists, C2 lists,
  phishing lists, IP-to-network data, aircraft registries, the adsb.lol
  archive, Natural Earth, SGP4 reference vectors.
- Google storage: OSV, GDELT event files.
- Amazon storage: Sentinel-1 interference reports, Sentinel-2 imagery, Danish
  AIS archive, Natural Earth.

Allowed for this project's build environment on 2026-12-11, and re-checked
directly: CelesTrak, NOAA SWPC, Launch Library, USGS, GDACS, IODA, CISA (KEV
file only) and the news feeds. SatNOGS DB and Network were added for M3 the
same day. Later milestones will need more hosts (the NASA services, abuse.ch
and others). They will be listed when each milestone starts.

Captures made through a web-fetch intermediary are not byte-exact and were
seen to be up to several weeks old. They are acceptable for learning a
format, never as a committed sample.
