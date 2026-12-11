/**
 * Lists leave the app as CSV or JSON, with their provenance: every row
 * keeps the source, its mode and its data time beside the value.
 */
export type Row = Record<string, string | number | boolean | null | undefined>;

function csvCell(v: Row[string]): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  // A leading = + - @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(rows: Row[]): string {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n') + '\r\n';
}

export function download(filename: string, body: string, type: string): void {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportList(name: string, format: 'csv' | 'json', rows: Row[], meta: Record<string, unknown>): void {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  if (format === 'csv') download(`tesserae-${name}-${stamp}.csv`, toCsv(rows), 'text/csv;charset=utf-8');
  else download(`tesserae-${name}-${stamp}.json`, JSON.stringify({ exportedAt: new Date().toISOString(), ...meta, rows }, null, 2), 'application/json');
}
