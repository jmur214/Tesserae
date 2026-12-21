/**
 * Links to the map from other screens: "Show on map" moves the map to an
 * item the brief raises there. Only items the map places get one. Nothing
 * from your profile goes into these links.
 */
import { useCallback, useMemo } from 'react';
import { useMapOverview } from './api';

/** The map's first time window: its answer is then shared with the map. */
const WINDOW = '7d';

export const mapItemHref = (subjectId: string) => `/map?item=${encodeURIComponent(subjectId)}`;

/** A link to an item on the map, or null where the map does not place it (or has not answered yet). */
export function useMapLink(): (subjectId: string) => string | null {
  const q = useMapOverview(WINDOW);
  const placed = useMemo(() => new Set((q.data?.raised ?? []).map((r) => r.subjectId)), [q.data]);
  return useCallback((id: string) => (placed.has(id) ? mapItemHref(id) : null), [placed]);
}
