import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import s from './DetailPanel.module.css';

/**
 * One panel for the detail of any kind of thing. A side panel on wide
 * screens, a bottom sheet on a phone. Closing returns focus where it was.
 */
export function DetailPanel({
  open,
  onClose,
  kicker,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  kicker?: string;
  title: ReactNode;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={s.overlay} />
        <Dialog.Content className={s.content} aria-describedby={undefined}>
          <div className={s.head}>
            <div>
              {kicker && <p className={s.kicker}>{kicker}</p>}
              <Dialog.Title className={s.title}>{title}</Dialog.Title>
            </div>
            <Dialog.Close className={s.close} aria-label="Close">
              <X size={18} aria-hidden />
            </Dialog.Close>
          </div>
          <div className={s.scroll}>{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
