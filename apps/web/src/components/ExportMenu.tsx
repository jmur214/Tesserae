import { Download } from 'lucide-react';
import { useRef } from 'react';
import { exportList, type Row } from '../export';
import s from './ExportMenu.module.css';

/** Export a list as CSV or JSON. The rows are built only when asked for. */
export function ExportMenu({ name, rows, meta = {}, label = 'Export' }: { name: string; rows: () => Row[]; meta?: Record<string, unknown>; label?: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const run = (format: 'csv' | 'json') => {
    exportList(name, format, rows(), meta);
    ref.current?.removeAttribute('open');
  };
  return (
    <details className={s.menu} ref={ref}>
      <summary className={s.trigger} aria-label={`${label} this list`}>
        <Download size={15} aria-hidden />
        <span className={s.word}>{label}</span>
      </summary>
      <div className={s.popover} role="menu">
        <button type="button" role="menuitem" onClick={() => run('csv')}>
          CSV <span>for a spreadsheet</span>
        </button>
        <button type="button" role="menuitem" onClick={() => run('json')}>
          JSON <span>with full detail</span>
        </button>
      </div>
    </details>
  );
}
