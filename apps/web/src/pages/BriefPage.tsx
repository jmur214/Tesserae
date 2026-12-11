import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { recordVisit } from '../api';
import { AttentionList } from './brief/AttentionList';
import { ChangesPanel } from './brief/ChangesPanel';
import { DomainCards } from './brief/DomainCards';
import { PostureHeader } from './brief/PostureHeader';
import { TrendsSection } from './brief/TrendsSection';
import { UpcomingPanel } from './brief/UpcomingPanel';
import { WatchingPanel } from './brief/WatchingPanel';
import s from './brief/Brief.module.css';

/**
 * The page answers, in this order: how things stand, what needs attention
 * and why, what changed since you last looked, what is coming, and how the
 * counts are moving. Every panel loads and fails on its own.
 */
export function BriefPage() {
  const qc = useQueryClient();
  useEffect(() => {
    // Opening the brief marks the visit. Within half an hour it is the same visit, so a refresh keeps "since you last looked".
    recordVisit()
      .then(() => qc.invalidateQueries({ queryKey: ['brief', 'changes'] }))
      .catch(() => undefined);
  }, [qc]);

  return (
    <div className={s.page}>
      <PostureHeader />
      <DomainCards />
      <div className={s.columns}>
        <div className={s.main}>
          <AttentionList />
        </div>
        <aside className={s.side} aria-label="Changes, schedule and watchlist">
          <ChangesPanel />
          <UpcomingPanel />
          <WatchingPanel />
        </aside>
      </div>
      <TrendsSection />
    </div>
  );
}
