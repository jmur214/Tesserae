/**
 * Checks every parsed response must pass, whether it came from a sample, a
 * shape fixture or a live fetch. The contract tests and `verify-live` use
 * the same rules, so a sample that passes means the live source would too.
 */
import type { Endpoint, ParseResult } from './types';

export interface CheckFailure {
  check: 'empty' | 'volume' | 'rejected' | 'data-time' | 'recency' | 'future' | 'truncated' | 'normalise';
  message: string;
}

export interface CheckOptions {
  /** When the response was obtained. Recency is judged against this, not today. */
  obtainedAt: Date;
  /** Shape fixtures keep structure but not values: skip value checks. */
  shapeOnly?: boolean;
  /**
   * A capture of an earlier day (CaptureMeta.pastDay): recency is judged
   * against the end of that day, not the time it was obtained.
   */
  pastDay?: string;
}

/** Default share of records that may fail validation. */
export const DEFAULT_REJECT_TOLERANCE = 0.02;

/** A record dated this far past the time it was obtained is wrong, not early. */
const FUTURE_SLACK_SECONDS = 15 * 60;

export function checkResult(endpoint: Endpoint, result: ParseResult, opts: CheckOptions): CheckFailure[] {
  const failures: CheckFailure[] = [];
  const total = result.records.length + result.rejected.length;

  if (result.records.length === 0 && !endpoint.mayBeEmpty) {
    failures.push({ check: 'empty', message: 'No records, and this endpoint is not expected to be empty.' });
  }

  if (endpoint.pageLimit && total >= endpoint.pageLimit) {
    failures.push({
      check: 'truncated',
      message: `${total} records filled the page limit of ${endpoint.pageLimit}: the response was cut off and later records are missing.`,
    });
  }

  const tolerance = endpoint.rejectTolerance ?? DEFAULT_REJECT_TOLERANCE;
  if (total > 0 && result.rejected.length / total > tolerance) {
    const first = result.rejected[0];
    failures.push({
      check: 'rejected',
      message:
        `${result.rejected.length} of ${total} records failed validation (allowed ${(tolerance * 100).toFixed(0)}%).` +
        (first ? ` First: #${first.index} ${first.reason}` : ''),
    });
  }

  // A shape fixture keeps a few records of each kind, so its volume says nothing about the list's.
  if (opts.shapeOnly) return failures;

  if (endpoint.minRecords && result.records.length > 0 && result.records.length < endpoint.minRecords) {
    failures.push({
      check: 'volume',
      message:
        `Only ${result.records.length} records; this list normally holds at least ${endpoint.minRecords.toLocaleString('en-GB')}. ` +
        'A list this thin may have stopped updating while still serving a valid file.',
    });
  }

  if (result.records.length > 0 && !result.dataTime && !endpoint.undated) {
    failures.push({ check: 'data-time', message: 'The response states no time of its own and none could be read from its records.' });
  }

  const obtained = opts.obtainedAt.getTime();
  const judgedAt = opts.pastDay ? Math.min(obtained, Date.parse(`${opts.pastDay}T00:00:00Z`) + 86_400_000) : obtained;
  if (endpoint.newestWithinSeconds && result.newest) {
    const age = (judgedAt - Date.parse(result.newest)) / 1000;
    if (age > endpoint.newestWithinSeconds) {
      failures.push({
        check: 'recency',
        message:
          `Newest record (${result.newest}) was ${formatAge(age)} old ${opts.pastDay ? `at the end of ${opts.pastDay}, the day asked for` : 'when obtained'}; expected within ${formatAge(endpoint.newestWithinSeconds)}. ` +
          'The source may be returning oldest records first, or has stopped updating.',
      });
    }
  }

  for (const [label, t] of [['data time', result.dataTime], ['newest record', result.newest]] as const) {
    if (t && (Date.parse(t) - obtained) / 1000 > FUTURE_SLACK_SECONDS && !endpoint.mayContainFuture) {
      failures.push({ check: 'future', message: `The ${label} (${t}) is after the time the response was obtained.` });
    }
  }

  return failures;
}

export function formatAge(seconds: number): string {
  const s = Math.abs(seconds);
  if (s < 120) return `${Math.round(s)} s`;
  if (s < 7_200) return `${Math.round(s / 60)} min`;
  if (s < 172_800) return `${Math.round(s / 3_600)} h`;
  return `${Math.round(s / 86_400)} days`;
}
