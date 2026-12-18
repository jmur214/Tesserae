# MISP object templates and attribute types

Used by `apps/server/test/cases.test.ts` to check every MISP object and
attribute a case exports. Copied on 18 December 2026, bytes unchanged.

- `objects/*.json`: the object templates Tesserae uses, from MISP's object
  repository, https://github.com/MISP/misp-objects (`objects/<name>/definition.json`,
  `main` branch). Licence: CC0 1.0 (the repository's README: the object JSON
  files are dual-licensed CC0 1.0 or BSD 2-Clause).
- `describeTypes.json`: MISP's attribute types, their default categories and
  which categories allow which types, from PyMISP,
  https://github.com/MISP/PyMISP (`pymisp/data/describeTypes.json`, `main`
  branch). Licence: BSD 2-Clause, in `LICENSE-PyMISP`.

Never served, and not part of the app.
