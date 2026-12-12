/**
 * The labels attacker-infrastructure feeds put on an address, mapped to an
 * official ID by Tesserae, by hand.
 *
 * A feed's label is a fixed string the feed chose, not a name found in
 * free text, so mapping it is a stated, reviewable decision rather than a
 * guess. Each entry says what the label is mapped to and why. A label not
 * listed here stays unmapped and is shown as the feed wrote it.
 */
export interface FamilyMapping {
  /** The label exactly as the feed writes it, before "C2 IP" and similar. */
  label: string;
  /** ATT&CK software ID. */
  attackId: string;
  name: string;
  /** Why this label means this software, in plain words. */
  basis: string;
}

export const C2_FAMILIES: FamilyMapping[] = [
  {
    label: 'Cobaltstrike',
    attackId: 'S0154',
    name: 'Cobalt Strike',
    basis: 'C2IntelFeeds labels addresses whose server answered like a Cobalt Strike team server; ATT&CK lists Cobalt Strike as S0154.',
  },
  {
    label: 'Cobalt Strike',
    attackId: 'S0154',
    name: 'Cobalt Strike',
    basis: 'C2IntelFeeds labels domains whose beacon configuration named them; ATT&CK lists Cobalt Strike as S0154.',
  },
];

/** ATT&CK software the bundled infrastructure samples point to. */
export const C2_FAMILY_IDS: ReadonlySet<string> = new Set(C2_FAMILIES.map((f) => f.attackId));

/**
 * The mapping for a feed label such as "Possible Cobaltstrike C2 IP" or
 * "Possible Cobalt Strike C2 Fronting Domain": the family word between
 * "Possible" and "C2", compared exactly.
 */
export function familyOf(feedLabel: string): FamilyMapping | null {
  const m = /^(?:Possible\s+)?(.+?)\s+C2\b/i.exec(feedLabel.trim());
  if (!m) return null;
  const word = m[1]!.toLowerCase();
  return C2_FAMILIES.find((f) => f.label.toLowerCase() === word) ?? null;
}
