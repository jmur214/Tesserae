# un-sanctions: a constructed fixture

`list.xml.shape` is written by hand. Every entry in it is invented: no name,
reference, number or date in it comes from the UN list.

It follows the structure of the UN Security Council Consolidated List XML as
read on 17 December 2026 (the `CONSOLIDATED_LIST` root, its `INDIVIDUALS` and
`ENTITIES`, and their fields), including the quirks the parser handles: a
reference with a trailing space, a date with a zone suffix, empty alias and
address elements, "na" as a nationality, and a ship listed as an entity with
"IMO:" and a flag state in its remarks.

It is not made by `pnpm shapes`, and must not be. Shaping keeps dates and short
codes, and the real list's individuals carry dates of birth and document
numbers. The UN's terms also allow personal, non-commercial use only, so no
part of the real list is committed. Tests on the real list run only where a
local copy exists (`pnpm capture un-sanctions`).
