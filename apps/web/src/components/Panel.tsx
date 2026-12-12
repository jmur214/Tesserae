import { useId, type ReactNode } from 'react';
import { AlertTriangle, Archive, CircleAlert, Inbox } from 'lucide-react';
import s from './Panel.module.css';

export type PanelState = 'ready' | 'loading' | 'empty' | 'failed';

/**
 * Every block of content sits in a panel, and every panel has designed
 * states: loading, empty, failed, and the stale and sample notices that can
 * sit over ready content. A failure is contained to its panel.
 */
export function Panel({
  title,
  subtitle,
  state = 'ready',
  emptyText = 'Nothing to show.',
  error,
  onRetry,
  stale,
  sample,
  actions,
  footer,
  children,
  as: Tag = 'section',
  id,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  state?: PanelState;
  emptyText?: ReactNode;
  error?: string;
  onRetry?: () => void;
  /** Shown over ready content: what is old and by how much. */
  stale?: ReactNode;
  /** Shown over ready content when it comes from stored samples. */
  sample?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
  as?: 'section' | 'article' | 'div';
  id?: string;
}) {
  // Named by its title, so each panel is a region a screen reader can list and jump to.
  const titleId = useId();
  return (
    <Tag className={`${s.panel} ${sample ? s.sample : ''}`} aria-busy={state === 'loading'} aria-labelledby={titleId} id={id}>
      <header className={s.header}>
        <div>
          <h2 className={s.title} id={titleId}>
            {title}
          </h2>
          {subtitle && <p className={s.subtitle}>{subtitle}</p>}
        </div>
        {actions}
      </header>
      {state === 'ready' && stale && (
        <p className={`${s.notice} ${s.noticeStale}`} role="note">
          <AlertTriangle size={16} aria-hidden />
          <span>{stale}</span>
        </p>
      )}
      {state === 'ready' && sample && (
        <p className={`${s.notice} ${s.noticeSample}`} role="note">
          <Archive size={16} aria-hidden />
          <span>{sample}</span>
        </p>
      )}
      <div className={s.body}>
        {state === 'loading' && (
          <div className={s.skeleton} aria-label="Loading">
            <span />
            <span />
            <span />
          </div>
        )}
        {state === 'empty' && (
          <div className={s.state}>
            <Inbox size={20} aria-hidden />
            <p>{emptyText}</p>
          </div>
        )}
        {state === 'failed' && (
          <div className={`${s.state} ${s.failed}`} role="alert">
            <CircleAlert size={20} aria-hidden />
            <p className={s.stateTitle}>This panel could not load.</p>
            {error && <p>{error}</p>}
            <p>The rest of the page is unaffected.</p>
            {onRetry && (
              <button type="button" className={s.retry} onClick={onRetry}>
                Try again
              </button>
            )}
          </div>
        )}
        {state === 'ready' && children}
      </div>
      {footer && state === 'ready' && <footer className={s.footer}>{footer}</footer>}
    </Tag>
  );
}
