/**
 * Reads the one file inside a zip as it arrives, as text, without holding
 * the archive or the file: for daily archives of gigabytes, such as the
 * Danish Maritime Authority's (600 MB zipped, 3.2 GB of text). Only a zip
 * whose first entry is deflated is read; the rest of the archive (its
 * directory) is passed over, though counted and hashed.
 */
import { createInflateRaw } from 'node:zlib';

export interface ZipEntryRead {
  /** The entry's name, as the zip writes it. */
  name: string;
  /** Bytes of the archive read. */
  bytes: number;
}

/**
 * Feeds `onText` the first entry's text, in pieces split anywhere (lines
 * are the caller's to join), and `onBytes` every byte of the archive, for a
 * hash. Resolves when the entry has been read whole.
 */
export async function readZipEntry(body: AsyncIterable<Uint8Array>, onText: (piece: string) => void, onBytes?: (chunk: Uint8Array) => void): Promise<ZipEntryRead> {
  let head: Uint8Array = new Uint8Array(0);
  let name: string | null = null;
  let bytes = 0;
  let failed: Error | null = null;
  const inflate = createInflateRaw();
  inflate.setEncoding('utf8');
  let ended = false;
  const done = new Promise<void>((resolve, reject) => {
    inflate.on('data', (s: string) => {
      try {
        onText(s);
      } catch (err) {
        failed ??= err as Error;
      }
    });
    inflate.on('end', () => {
      ended = true;
      resolve();
    });
    inflate.on('error', reject);
  });
  const write = async (b: Uint8Array) => {
    if (ended || inflate.writableEnded) return;
    // A failed inflate never drains: waiting on the end too lets the error through.
    if (!inflate.write(b)) await Promise.race([new Promise<void>((r) => inflate.once('drain', () => r())), done]);
  };
  for await (const chunk of body) {
    bytes += chunk.length;
    onBytes?.(chunk);
    if (failed) continue;
    if (name !== null) {
      await write(chunk);
      continue;
    }
    const joined = new Uint8Array(head.length + chunk.length);
    joined.set(head);
    joined.set(chunk, head.length);
    head = joined;
    if (head.length < 30) continue;
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    if (view.getUint32(0, true) !== 0x04034b50) throw new Error('not a zip archive');
    const method = view.getUint16(8, true);
    if (method !== 8) throw new Error(`the zip's first entry is not deflated (method ${method})`);
    const n = view.getUint16(26, true);
    const x = view.getUint16(28, true);
    if (head.length < 30 + n + x) continue;
    name = new TextDecoder().decode(head.subarray(30, 30 + n));
    await write(head.subarray(30 + n + x));
    head = new Uint8Array(0);
  }
  if (name === null) throw new Error('the archive ended before its first entry');
  if (!inflate.writableEnded) inflate.end();
  await done;
  if (failed) throw failed;
  return { name, bytes };
}

/** Splits text pieces into whole lines, holding a part line until the rest arrives. */
export class LineSplitter {
  private tail = '';
  constructor(private readonly onLine: (line: string) => void) {}

  push(piece: string): void {
    const text = this.tail + piece;
    let start = 0;
    for (;;) {
      const nl = text.indexOf('\n', start);
      if (nl < 0) break;
      const end = nl > start && text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
      this.onLine(text.slice(start, end));
      start = nl + 1;
    }
    this.tail = text.slice(start);
  }

  finish(): void {
    if (this.tail) this.onLine(this.tail.replace(/\r$/, ''));
    this.tail = '';
  }
}

/** One CSV line into fields: commas, with double quotes around a field that holds one. */
export function csvFields(line: string): string[] {
  if (line.indexOf('"') < 0) return line.split(',');
  const out: string[] = [];
  let i = 0;
  while (i <= line.length) {
    if (line[i] === '"') {
      let v = '';
      i++;
      for (;;) {
        const q = line.indexOf('"', i);
        if (q < 0) {
          v += line.slice(i);
          i = line.length;
          break;
        }
        v += line.slice(i, q);
        if (line[q + 1] === '"') {
          v += '"';
          i = q + 2;
        } else {
          i = q + 1;
          break;
        }
      }
      out.push(v);
      i++; // the comma
    } else {
      const c = line.indexOf(',', i);
      if (c < 0) {
        out.push(line.slice(i));
        break;
      }
      out.push(line.slice(i, c));
      i = c + 1;
    }
  }
  return out;
}
