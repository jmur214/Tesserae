/**
 * A streaming tar reader: feed it the archive in pieces, in order, and it
 * hands over each file the caller wants as one buffer. Files it does not
 * want are skipped without being held. Archives split into parts (`.tar.aa`,
 * `.tar.ab`) are read by feeding the parts one after another.
 *
 * Reads ustar headers, with GNU long names and pax `path` records. Nothing
 * is written to disk.
 */

export interface TarEntry {
  name: string;
  size: number;
  /** '0' a file, '5' a directory, and so on, as tar writes it. */
  type: string;
}

const BLOCK = 512;

function text(b: Uint8Array, start: number, length: number): string {
  let end = start;
  while (end < start + length && b[end] !== 0) end++;
  return new TextDecoder().decode(b.subarray(start, end));
}

function octal(b: Uint8Array, start: number, length: number): number {
  // Sizes over 8 GiB use base-256: the high bit of the first byte is set.
  if (b[start]! & 0x80) {
    let v = 0;
    for (let i = start + 1; i < start + length; i++) v = v * 256 + b[i]!;
    return v;
  }
  const s = text(b, start, length).trim();
  if (!/^[0-7]*$/.test(s)) throw new Error(`tar: bad number "${s}"`);
  return s ? parseInt(s, 8) : 0;
}

export class TarReader {
  private pending: Uint8Array[] = [];
  private pendingBytes = 0;
  /** What is being read now: a header, an entry's body, or padding. */
  private state: { kind: 'header' } | { kind: 'body'; entry: TarEntry; left: number; keep: Uint8Array[] | null; meta: 'L' | 'x' | null } | { kind: 'skip'; left: number } = {
    kind: 'header',
  };
  private longName: string | null = null;
  private ended = false;
  private zeroBlock = false;
  entries = 0;

  constructor(
    private readonly wants: (e: TarEntry) => boolean,
    private readonly onFile: (e: TarEntry, body: Uint8Array) => void,
  ) {}

  /** True once the two zero blocks that end an archive have been read. */
  get done(): boolean {
    return this.ended;
  }

  push(chunk: Uint8Array): void {
    if (this.ended || chunk.length === 0) return;
    this.pending.push(chunk);
    this.pendingBytes += chunk.length;
    this.drain();
  }

  /** Call after the last part: an archive that stops mid-file is an error, not a short day. */
  finish(): void {
    if (this.ended || this.zeroBlock) return;
    if (this.state.kind !== 'header' || this.pendingBytes > 0) throw new Error('tar: the archive ends in the middle of a file');
  }

  private take(n: number): Uint8Array {
    const out = new Uint8Array(n);
    let at = 0;
    while (at < n) {
      const head = this.pending[0]!;
      const use = Math.min(head.length, n - at);
      out.set(head.subarray(0, use), at);
      at += use;
      if (use === head.length) this.pending.shift();
      else this.pending[0] = head.subarray(use);
    }
    this.pendingBytes -= n;
    return out;
  }

  private drop(n: number): void {
    let left = n;
    while (left > 0) {
      const head = this.pending[0]!;
      if (head.length <= left) {
        left -= head.length;
        this.pending.shift();
      } else {
        this.pending[0] = head.subarray(left);
        left = 0;
      }
    }
    this.pendingBytes -= n;
  }

  private drain(): void {
    for (;;) {
      const st = this.state;
      if (st.kind === 'header') {
        if (this.pendingBytes < BLOCK) return;
        const h = this.take(BLOCK);
        if (h.every((x) => x === 0)) {
          // Two zero blocks end the archive.
          if (this.zeroBlock) {
            this.ended = true;
            this.pending = [];
            this.pendingBytes = 0;
            return;
          }
          this.zeroBlock = true;
          continue;
        }
        if (this.zeroBlock) throw new Error('tar: a zero block inside the archive');
        let sum = 0;
        for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : h[i]!;
        if (sum !== octal(h, 148, 8)) throw new Error('tar: header checksum does not match');
        const type = String.fromCharCode(h[156]! || 48);
        const size = octal(h, 124, 12);
        const prefix = text(h, 345, 155);
        const name = this.longName ?? (prefix ? `${prefix}/${text(h, 0, 100)}` : text(h, 0, 100));
        const entry: TarEntry = { name, size, type };
        const meta = type === 'L' ? 'L' : type === 'x' ? 'x' : null;
        if (!meta) this.longName = null;
        const keep = meta !== null || ((type === '0' || type === '7') && this.wants(entry)) ? [] : null;
        this.state = { kind: 'body', entry, left: size, keep, meta };
        if (type === 'g') this.state.keep = null;
        continue;
      }
      if (st.kind === 'body') {
        if (st.left > 0) {
          if (this.pendingBytes === 0) return;
          const n = Math.min(st.left, this.pendingBytes);
          if (st.keep) st.keep.push(this.take(n));
          else this.drop(n);
          st.left -= n;
          if (st.left > 0) return;
        }
        const pad = (BLOCK - (st.entry.size % BLOCK)) % BLOCK;
        if (st.keep) {
          const body = concat(st.keep, st.entry.size);
          if (st.meta === 'L') this.longName = text(body, 0, body.length);
          else if (st.meta === 'x') this.longName = paxPath(body) ?? this.longName;
          else {
            this.entries++;
            this.onFile(st.entry, body);
          }
        } else if (st.entry.type !== 'L' && st.entry.type !== 'x' && st.entry.type !== 'g') this.entries++;
        this.state = { kind: 'skip', left: pad };
        continue;
      }
      if (st.left > 0) {
        if (this.pendingBytes === 0) return;
        const n = Math.min(st.left, this.pendingBytes);
        this.drop(n);
        st.left -= n;
        if (st.left > 0) return;
      }
      this.state = { kind: 'header' };
    }
  }
}

function concat(parts: Uint8Array[], size: number): Uint8Array {
  if (parts.length === 1) return parts[0]!;
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The `path` record of a pax header: "<length> path=<name>\n". */
function paxPath(body: Uint8Array): string | null {
  const s = new TextDecoder().decode(body);
  const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(s);
  return m ? m[1]! : null;
}
