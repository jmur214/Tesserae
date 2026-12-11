/**
 * Shape fixtures: how sources whose data may not be redistributed are still
 * tested in public CI.
 *
 * A shape fixture is a real capture with its content removed and its shape
 * kept: every key, nesting level, type, number, timestamp and short code
 * survives; prose and long strings are replaced. Arrays are cut down.
 *
 * Shape fixtures live under `test/fixtures/` and are never loaded by the app.
 */
import { XMLBuilder, XMLParser } from 'fast-xml-parser';

const DATE_LIKE =
  /^(\d{4}-\d{2}-\d{2}([T ][\d:.]+)?(Z|[+-]\d{2}:?\d{2})?|[A-Z][a-z]{2}, \d{1,2} [A-Z][a-z]{2} \d{4} [\d:]+ ([+-]\d{4}|GMT|UTC|Z))$/;
const URL_LIKE = /^https?:\/\//i;
const CODE_LIKE = /^[^\s]{1,32}$/;

export interface ShapeOptions {
  /** Keep at most this many items in any array. */
  maxItems?: number;
}

export function redactString(s: string): string {
  if (DATE_LIKE.test(s.trim())) return s;
  if (URL_LIKE.test(s)) return 'https://example.invalid/redacted';
  if (CODE_LIKE.test(s)) return s;
  return `[redacted ${s.length} chars]`;
}

export function shapeOfJson(value: unknown, opts: ShapeOptions = {}): unknown {
  const max = opts.maxItems ?? 25;
  if (Array.isArray(value)) return value.slice(0, max).map((v) => shapeOfJson(v, opts));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shapeOfJson(v, opts)]));
  }
  if (typeof value === 'string') return redactString(value);
  return value;
}

export function shapeOfXml(xml: string, opts: ShapeOptions = {}): string {
  const options = {
    ignoreAttributes: false,
    preserveOrder: true,
    cdataPropName: '#cdata',
    commentPropName: '#comment',
    trimValues: false,
  } as const;
  const tree = new XMLParser(options).parse(xml) as unknown[];
  const max = opts.maxItems ?? 25;

  const walk = (nodes: unknown[]): unknown[] => {
    const counts = new Map<string, number>();
    const out: unknown[] = [];
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      const entry = node as Record<string, unknown>;
      const tag = Object.keys(entry).find((k) => k !== ':@');
      if (!tag) continue;
      const n = (counts.get(tag) ?? 0) + 1;
      counts.set(tag, n);
      if ((tag === 'item' || tag === 'entry') && n > max) continue;
      if (tag === '#comment') continue;
      const copy: Record<string, unknown> = {};
      if (entry[':@']) {
        copy[':@'] = Object.fromEntries(
          Object.entries(entry[':@'] as Record<string, string>).map(([k, v]) => [k, redactString(String(v))]),
        );
      }
      const child = entry[tag];
      if (tag === '#text') copy[tag] = redactString(String(child));
      else if (Array.isArray(child)) copy[tag] = walk(child);
      else copy[tag] = child;
      out.push(copy);
    }
    return out;
  };

  return new XMLBuilder({ ...options, format: false, suppressEmptyNode: false }).build(walk(tree)) as string;
}
