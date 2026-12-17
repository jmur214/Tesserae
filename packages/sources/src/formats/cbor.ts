/**
 * CBOR (RFC 8949), read without a library. SatDump writes each product's
 * description (its satellite, orbital elements, line times and projection)
 * as one CBOR map in product.cbor.
 *
 * Every major type is read: integers, byte and text strings (definite or in
 * chunks), arrays, maps, tags (the tagged value is returned, the tag
 * dropped), and the simple values and floats. Map keys become strings.
 * Integers beyond 2^53 are returned as bigint rather than rounded.
 */

export type CborValue = number | bigint | string | boolean | null | undefined | Uint8Array | CborValue[] | { [key: string]: CborValue };

export class CborError extends Error {}

const BREAK = Symbol('break');

export function decodeCbor(bytes: Uint8Array): CborValue {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  let o = 0;
  let depth = 0;

  const need = (n: number) => {
    if (o + n > bytes.length) throw new CborError(`cbor: cut off at byte ${o} (wanted ${n} more)`);
  };

  /** The argument after the initial byte: the value, a length or a count. Null for "indefinite". */
  const argument = (info: number): number | bigint | null => {
    if (info < 24) return info;
    if (info === 24) return need(1), bytes[o++]!;
    if (info === 25) return need(2), (o += 2), dv.getUint16(o - 2);
    if (info === 26) return need(4), (o += 4), dv.getUint32(o - 4);
    if (info === 27) {
      need(8);
      const v = dv.getBigUint64(o);
      o += 8;
      return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v;
    }
    if (info === 31) return null;
    throw new CborError(`cbor: reserved additional information ${info} at byte ${o - 1}`);
  };

  const length = (info: number, what: string): number | null => {
    const n = argument(info);
    if (n === null) return null;
    if (typeof n === 'bigint' || n > bytes.length) throw new CborError(`cbor: ${what} of ${n} items cannot fit in ${bytes.length} bytes`);
    return n;
  };

  const half = (h: number) => {
    const e = (h >> 10) & 0x1f;
    const m = h & 0x3ff;
    const v = e === 0 ? m * 2 ** -24 : e === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (e - 15);
    return h & 0x8000 ? -v : v;
  };

  const item = (): CborValue | typeof BREAK => {
    need(1);
    const ib = bytes[o++]!;
    const major = ib >> 5;
    const info = ib & 31;
    if (major === 7) {
      if (info === 20) return false;
      if (info === 21) return true;
      if (info === 22) return null;
      if (info === 23) return undefined;
      if (info === 24) return need(1), bytes[o++]!;
      if (info === 25) return need(2), (o += 2), half(dv.getUint16(o - 2));
      if (info === 26) return need(4), (o += 4), dv.getFloat32(o - 4);
      if (info === 27) return need(8), (o += 8), dv.getFloat64(o - 8);
      if (info === 31) return BREAK;
      if (info < 20) return info;
      throw new CborError(`cbor: reserved simple value ${info} at byte ${o - 1}`);
    }
    if (major === 0 || major === 1) {
      const n = argument(info);
      if (n === null) throw new CborError(`cbor: indefinite integer at byte ${o - 1}`);
      if (major === 0) return n;
      return typeof n === 'bigint' ? -1n - n : -1 - n;
    }
    if (major === 2 || major === 3) {
      const n = length(info, 'string');
      let raw: Uint8Array;
      if (n === null) {
        const parts: Uint8Array[] = [];
        for (;;) {
          need(1);
          if (bytes[o] === 0xff) {
            o++;
            break;
          }
          const ib2 = bytes[o++]!;
          if (ib2 >> 5 !== major) throw new CborError(`cbor: a chunk of another type inside a string at byte ${o - 1}`);
          const k = length(ib2 & 31, 'chunk');
          if (k === null) throw new CborError(`cbor: nested indefinite string at byte ${o - 1}`);
          need(k);
          parts.push(bytes.subarray(o, o + k));
          o += k;
        }
        raw = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
        let at = 0;
        for (const p of parts) {
          raw.set(p, at);
          at += p.length;
        }
      } else {
        need(n);
        raw = bytes.slice(o, o + n);
        o += n;
      }
      return major === 2 ? raw : utf8.decode(raw);
    }
    if (++depth > 64) throw new CborError('cbor: nested more than 64 deep');
    try {
      if (major === 4) {
        const n = length(info, 'array');
        const out: CborValue[] = [];
        for (let i = 0; n === null || i < n; i++) {
          const v = item();
          if (v === BREAK) {
            if (n === null) break;
            throw new CborError(`cbor: unexpected break at byte ${o - 1}`);
          }
          out.push(v);
        }
        return out;
      }
      if (major === 5) {
        const n = length(info, 'map');
        const out: { [key: string]: CborValue } = {};
        for (let i = 0; n === null || i < n; i++) {
          const k = item();
          if (k === BREAK) {
            if (n === null) break;
            throw new CborError(`cbor: unexpected break at byte ${o - 1}`);
          }
          const v = item();
          if (v === BREAK) throw new CborError(`cbor: a map key without a value at byte ${o - 1}`);
          out[typeof k === 'string' ? k : String(k)] = v;
        }
        return out;
      }
      // major 6: a tag, then the value it marks.
      if (argument(info) === null) throw new CborError(`cbor: indefinite tag at byte ${o - 1}`);
      const v = item();
      if (v === BREAK) throw new CborError(`cbor: a tag with no value at byte ${o - 1}`);
      return v;
    } finally {
      depth--;
    }
  };

  const v = item();
  if (v === BREAK) throw new CborError('cbor: starts with a break');
  if (o !== bytes.length) throw new CborError(`cbor: ${bytes.length - o} bytes after the value`);
  return v;
}
