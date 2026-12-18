import { FileDown } from 'lucide-react';
import { useEffect, useRef } from 'react';
import m from '../../components/ExportMenu.module.css';

export const briefExportUrl = (format: 'html' | 'md', download = false) => `/api/brief/export?format=${format}${download ? '&download=1' : ''}`;

/**
 * Save the brief as a file: a web page that opens anywhere with no
 * internet, Markdown for notes, or a PDF through the browser's own print
 * dialog. Each is made by the server from the same data as this page,
 * every statement with its source and data time.
 */
export function BriefExport() {
  const menu = useRef<HTMLDetailsElement>(null);
  const frame = useRef<HTMLIFrameElement | null>(null);
  useEffect(() => () => frame.current?.remove(), []);

  const close = () => menu.current?.removeAttribute('open');

  // The print dialog's "Save as PDF" makes the PDF. The page is printed from a hidden frame, so this screen stays as it is.
  const print = () => {
    close();
    frame.current?.remove();
    const f = document.createElement('iframe');
    f.title = 'Brief for printing';
    f.setAttribute('aria-hidden', 'true');
    f.tabIndex = -1;
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    f.addEventListener('load', () => {
      const w = f.contentWindow;
      if (!w) return;
      w.focus();
      w.print();
    });
    f.src = briefExportUrl('html');
    document.body.append(f);
    frame.current = f;
  };

  return (
    <details className={m.menu} ref={menu}>
      <summary className={m.trigger} aria-label="Save the brief as a file">
        <FileDown size={15} aria-hidden />
        <span className={m.word}>Save brief</span>
      </summary>
      <div className={m.popover} role="menu">
        <a role="menuitem" href={briefExportUrl('html', true)} download onClick={close}>
          Web page <span>opens with no internet</span>
        </a>
        <button type="button" role="menuitem" onClick={print}>
          PDF <span>print, then Save as PDF</span>
        </button>
        <a role="menuitem" href={briefExportUrl('md')} download onClick={close}>
          Markdown <span>for notes</span>
        </a>
      </div>
    </details>
  );
}
