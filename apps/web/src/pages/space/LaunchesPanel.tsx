import type { ApiLaunch, ApiLaunches } from '@tesserae/core';
import { useLaunches } from '../../api';
import { Basis } from '../../components/Basis';
import { ExportMenu } from '../../components/ExportMenu';
import { Panel } from '../../components/Panel';
import type { Row } from '../../export';
import { usePrefs } from '../../prefs';
import { setParam } from '../../router';
import { formatDate, formatTime } from '../../time';
import s from './Space.module.css';

const ORBIT: Record<string, string> = {
  LEO: 'low Earth orbit',
  SSO: 'Sun-synchronous orbit',
  PO: 'polar orbit',
  MEO: 'medium Earth orbit',
  GEO: 'geostationary orbit',
  GTO: 'geostationary transfer orbit',
  GSO: 'geosynchronous orbit',
  HEO: 'highly elliptical orbit',
  Sub: 'suborbital',
  TLI: 'trans-lunar injection',
};

/** The launch time to the precision the source gives, and no finer. */
export function netText(l: Pick<ApiLaunch, 'net' | 'netPrecision'>, zone: 'utc' | 'local'): string {
  const p = (l.netPrecision ?? '').toLowerCase();
  if (p === 'second' || p === 'minute') return formatTime(l.net, zone);
  if (p === 'hour') return `${formatTime(l.net, zone)}, to the hour`;
  if (p === 'day' || p.startsWith('24')) return formatDate(l.net, zone);
  if (p === 'month') return `${formatDate(l.net, zone).replace(/^\d+ /, '')}, month only`;
  // Launch Library writes "Quarter 4" and "Year": the date it gives is only a placeholder within them.
  const q = /^quarter (\d)$/.exec(p)?.[1];
  if (q) return `Q${q} ${l.net.slice(0, 4)}, quarter only`;
  if (p === 'year') return `${l.net.slice(0, 4)}, year only`;
  if (p) return `${formatDate(l.net, zone)} (${l.netPrecision})`;
  return `${formatTime(l.net, zone)}, precision not stated`;
}

function statusClass(abbrev: string): string {
  if (/fail/i.test(abbrev)) return s.statusBad!;
  if (abbrev === 'Success') return s.statusGood!;
  if (abbrev === 'Go') return s.statusGo!;
  return s.statusOther!;
}

function Launch({ l, zone, upcoming }: { l: ApiLaunch; zone: 'utc' | 'local'; upcoming: boolean }) {
  const [rocket, mission] = l.name.includes(' | ') ? l.name.split(' | ') : [l.rocket, l.name];
  const orbit = l.mission.orbit && l.mission.orbit !== 'N/A' ? (ORBIT[l.mission.orbit] ?? l.mission.orbit) : null;
  return (
    <li className={s.launch}>
      <p className={s.launchWhen}>
        {upcoming && <span className={s.faint}>NET </span>}
        {netText(l, zone)}
      </p>
      <p className={s.launchName}>
        {l.subjectId ? (
          <button type="button" className="linklike" onClick={() => setParam('open', l.subjectId!)}>
            {mission}
          </button>
        ) : (
          mission
        )}
        <span className={`${s.status} ${statusClass(l.status.abbrev)}`}>{l.status.name}</span>
      </p>
      <p className={s.launchMeta}>{[rocket ?? l.rocket, l.provider, l.pad.location, orbit].filter(Boolean).join(' · ')}</p>
    </li>
  );
}

/** Every launch held, next and recent, with the time to the precision Launch Library gives and the list it came from. */
const launchRows = (d: ApiLaunches): Row[] =>
  (['upcoming', 'recent'] as const).flatMap((list) =>
    d[list].map((l) => {
      const b = list === 'upcoming' ? d.upcomingBasis : d.recentBasis;
      return {
        list: list === 'upcoming' ? 'next' : 'recent',
        name: l.name,
        net: l.net,
        net_precision: l.netPrecision,
        status: l.status.name,
        provider: l.provider,
        rocket: l.rocket,
        mission_type: l.mission.type,
        orbit: l.mission.orbit,
        pad: l.pad.name,
        location: l.pad.location,
        country: l.pad.countryCode,
        launch_library_id: l.id,
        last_updated: l.lastUpdated,
        source: b?.sourceName,
        mode: b?.mode,
        data_time: b?.dataTime,
        obtained_at: b?.obtainedAt,
      };
    }),
  );

export function LaunchesPanel() {
  const q = useLaunches();
  const { zone } = usePrefs();
  const d = q.data;
  const fails = d?.recent.filter((l) => /fail/i.test(l.status.abbrev)).length ?? 0;
  return (
    <Panel
      title="Launches"
      subtitle={d ? (fails ? `${fails} of the last ${d.recent.length} launches failed or partly failed.` : `The last ${d.recent.length} launches all succeeded.`) : undefined}
      id="launches"
      state={q.isPending ? 'loading' : q.isError ? 'failed' : d && (d.upcoming.length || d.recent.length) ? 'ready' : 'empty'}
      emptyText="No launch data is held."
      error={q.error?.message}
      onRetry={() => void q.refetch()}
      footer={d?.upcomingBasis && <Basis basis={d.upcomingBasis} />}
      actions={d && (d.upcoming.length || d.recent.length) ? <ExportMenu name="launches" rows={() => launchRows(d)} meta={{ notes: d.notes }} /> : null}
    >
      {d && (
        <div className={s.launchCols}>
          <div>
            <h3 className={s.subhead}>Next</h3>
            <ol className={s.launches}>
              {d.upcoming.slice(0, 8).map((l) => (
                <Launch key={l.id} l={l} zone={zone} upcoming />
              ))}
            </ol>
          </div>
          <div>
            <h3 className={s.subhead}>Recent</h3>
            <ol className={s.launches}>
              {d.recent.slice(0, 8).map((l) => (
                <Launch key={l.id} l={l} zone={zone} upcoming={false} />
              ))}
            </ol>
          </div>
        </div>
      )}
      {d && (
        <ul className={s.notes}>
          {d.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
