import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ApiProfile,
  ApiSoftwareSpelling,
  ApiAlertRuleId,
  ApiAlerts,
  ApiApproaches,
  ApiReceiver,
  ApiReceiverPass,
  ApiAttentionList,
  ApiCase,
  ApiCaseSummary,
  ApiOrbitCatalog,
  ApiRadio,
  ApiReentries,
  ApiChanges,
  ApiDossier,
  ApiHealth,
  ApiLookupResult,
  ApiLookupService,
  ApiThreatLandscape,
  ApiRansomware,
  ApiBreaches,
  ApiNews,
  ApiInternetHealth,
  ApiInfraSummary,
  ApiCountry,
  ApiFindings,
  ApiGeoOverview,
  ApiReplays,
  ApiGnssArea,
  ApiGnssAreas,
  ApiImagery,
  ApiLook,
  ApiLookKm,
  ApiLookScene,
  ApiLookView,
  ApiLooks,
  ApiCloudAtPlace,
  ApiCloudStored,
  ApiItem,
  ApiLaunches,
  ApiMapLayer,
  ApiMapLayers,
  ApiMapNames,
  ApiMapNear,
  ApiMapOverview,
  ApiMapTowns,
  ApiMapWindowId,
  ApiMethods,
  ApiPosture,
  ApiSearch,
  ApiSourceDetail,
  ApiSources,
  ApiTrends,
  ApiSpaceSoftware,
  ApiSpaceWeather,
  ApiTier,
  ApiUpcoming,
  ApiVendor,
  ApiVulnList,
  ApiVulnTrend,
  ApiWatches,
} from '@tesserae/core';
import type { GeoJson } from './orbit/globe';

/** Natural Earth's breakaway and disputed areas, each with its note. */
export interface DisputedGeo {
  features: { properties: { id: string; name: string; note: string | null; sovereign: string | null }; geometry: GeoJson['features'][number]['geometry'] }[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path, { headers: { accept: 'application/json' }, credentials: 'same-origin' });
  if (!res.ok) throw new ApiError(res.status, `${path} answered ${res.status}`);
  return (await res.json()) as T;
}

export const useHealth = () => useQuery({ queryKey: ['health'], queryFn: () => get<ApiHealth>('/api/health'), refetchInterval: 60_000 });

export const useSources = () => useQuery({ queryKey: ['sources'], queryFn: () => get<ApiSources>('/api/sources'), refetchInterval: 60_000 });

export const useSource = (id: string | null) =>
  useQuery({ queryKey: ['source', id], queryFn: () => get<ApiSourceDetail>(`/api/sources/${id}`), enabled: !!id });

const BRIEF_REFRESH = 5 * 60_000;

export const usePosture = () => useQuery({ queryKey: ['brief', 'posture'], queryFn: () => get<ApiPosture>('/api/brief/posture'), refetchInterval: BRIEF_REFRESH });
export const useAttention = () =>
  useQuery({ queryKey: ['brief', 'attention'], queryFn: () => get<ApiAttentionList>('/api/brief/attention'), refetchInterval: BRIEF_REFRESH });
export const useChanges = (all = false) =>
  useQuery({ queryKey: ['brief', 'changes', all], queryFn: () => get<ApiChanges>(`/api/brief/changes${all ? '?all=1' : ''}`), refetchInterval: BRIEF_REFRESH });
export const useUpcoming = () => useQuery({ queryKey: ['brief', 'upcoming'], queryFn: () => get<ApiUpcoming>('/api/brief/upcoming'), refetchInterval: BRIEF_REFRESH });
export const useTrends = () => useQuery({ queryKey: ['brief', 'trends'], queryFn: () => get<ApiTrends>('/api/brief/trends'), refetchInterval: BRIEF_REFRESH });
export const useMethods = () => useQuery({ queryKey: ['methods'], queryFn: () => get<ApiMethods>('/api/methods'), staleTime: Infinity });
export const useWatches = () => useQuery({ queryKey: ['watches'], queryFn: () => get<ApiWatches>('/api/watches') });

export interface VulnQuery {
  tier: ApiTier;
  q?: string;
  vendor?: string;
  space?: boolean;
  /** Only vulnerabilities in software you run. */
  mine?: boolean;
  days?: number;
  limit: number;
}

const vulnParams = (v: VulnQuery) => {
  const p = new URLSearchParams({ tier: v.tier, limit: String(v.limit) });
  if (v.q) p.set('q', v.q);
  if (v.vendor) p.set('vendor', v.vendor);
  if (v.space) p.set('space', '1');
  if (v.mine) p.set('mine', '1');
  if (v.days) p.set('days', String(v.days));
  return p.toString();
};

export const useVulns = (v: VulnQuery) =>
  useQuery({ queryKey: ['vulns', v], queryFn: () => get<ApiVulnList>(`/api/vulns?${vulnParams(v)}`), refetchInterval: BRIEF_REFRESH, placeholderData: (prev) => prev });
export const useVulnTrending = () =>
  useQuery({ queryKey: ['vulns', 'trending'], queryFn: () => get<{ items: ApiVulnTrend[]; days: number }>('/api/vulns/trending'), refetchInterval: BRIEF_REFRESH });
export const useVendors = () =>
  useQuery({ queryKey: ['vulns', 'vendors'], queryFn: () => get<{ vendors: ApiVendor[]; note: string }>('/api/vulns/vendors?limit=12'), refetchInterval: BRIEF_REFRESH });
export const useSpaceSoftware = () => useQuery({ queryKey: ['vulns', 'space'], queryFn: () => get<ApiSpaceSoftware>('/api/vulns/space'), refetchInterval: BRIEF_REFRESH });

/* Space */
export const useOrbitCatalog = () => useQuery({ queryKey: ['orbit', 'catalog'], queryFn: () => get<ApiOrbitCatalog>('/api/orbit/catalog'), staleTime: 10 * 60_000, refetchInterval: 30 * 60_000 });
export const useBasemap = () => useQuery({ queryKey: ['basemap'], queryFn: () => get<GeoJson>('/api/basemap/countries'), staleTime: Infinity });
export const useDisputed = () => useQuery({ queryKey: ['basemap', 'disputed'], queryFn: () => get<DisputedGeo>('/api/basemap/disputed'), staleTime: Infinity });
/** Natural Earth's country and sea names, for the map. */
export const useMapNames = () => useQuery({ queryKey: ['basemap', 'names'], queryFn: () => get<ApiMapNames>('/api/basemap/names'), staleTime: Infinity });
/** Natural Earth's towns: fetched only once wanted (the map zoomed in, or a place asked for). */
export const useMapTowns = (wanted: boolean) => useQuery({ queryKey: ['basemap', 'towns'], queryFn: () => get<ApiMapTowns>('/api/basemap/towns'), staleTime: Infinity, enabled: wanted });

/* Map */
export const useMapLayers = () => useQuery({ queryKey: ['map', 'layers'], queryFn: () => get<ApiMapLayers>('/api/map/layers'), staleTime: 10 * 60_000 });
/**
 * Every layer on its own request, so one that fails leaves the others
 * drawn, and only while it is wanted: a layer that is off is not fetched.
 * Its last copy is kept for a while, so turning it back on is instant.
 */
/** The layers that are on, as the time window shows them. A layer turned off keeps its last copy for half an hour. */
export const useMapLayerData = (ids: string[], wanted: (id: string) => boolean, window: ApiMapWindowId) =>
  useQueries({
    queries: ids.map((id) => ({
      queryKey: ['map', 'layer', id, window],
      queryFn: () => get<ApiMapLayer>(`/api/map/layers/${id}?window=${window}`),
      refetchInterval: BRIEF_REFRESH,
      enabled: wanted(id),
      gcTime: 30 * 60_000,
    })),
  });
/** What the brief raises that has a place, numbered in the brief's order, and the window's start and end. */
export const useMapOverview = (window: ApiMapWindowId) =>
  useQuery({ queryKey: ['map', 'overview', window], queryFn: () => get<ApiMapOverview>(`/api/map/overview?window=${window}`), refetchInterval: BRIEF_REFRESH, placeholderData: keepPreviousData });
/** What is held within 100 km of a spot clicked on the map, from every layer and all held time. Kept a while: the server's index changes only with the stored data. */
export const useMapNear = (at: { lat: number; lon: number } | null) =>
  useQuery({ queryKey: ['map', 'near', at?.lat, at?.lon], queryFn: () => get<ApiMapNear>(`/api/map/near?lat=${at!.lat.toFixed(3)}&lon=${at!.lon.toFixed(3)}`), enabled: !!at, staleTime: 5 * 60_000 });
export const useGnssAreas = () => useQuery({ queryKey: ['gnss-areas'], queryFn: () => get<ApiGnssAreas>('/api/gnss-areas') });

/** Change the areas sampled, or with null go back to the built-in hot spots. The server's reason is the error's message. */
export function useSetGnssAreas() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (areas: ApiGnssArea[] | null) => {
      const res = await fetch('/api/gnss-areas', {
        method: areas ? 'PUT' : 'DELETE',
        headers: areas ? { 'content-type': 'application/json' } : {},
        body: areas ? JSON.stringify({ areas }) : undefined,
        credentials: 'same-origin',
      });
      const body = (await res.json().catch(() => null)) as (ApiGnssAreas & { message?: string }) | null;
      if (!res.ok) throw new ApiError(res.status, body?.message ?? `/api/gnss-areas answered ${res.status}`);
      return body as ApiGnssAreas;
    },
    onSuccess: (data) => qc.setQueryData(['gnss-areas'], data),
  });
}

export const useApproaches = () =>
  useQuery({
    queryKey: ['orbit', 'approaches'],
    queryFn: () => get<ApiApproaches>('/api/orbit/approaches'),
    // Screening runs in the background on the server: look again until it is done.
    refetchInterval: (q) => (q.state.data?.screening.status === 'running' ? 3_000 : BRIEF_REFRESH),
  });
export const useReentries = () => useQuery({ queryKey: ['orbit', 'reentries'], queryFn: () => get<ApiReentries>('/api/orbit/reentries'), refetchInterval: BRIEF_REFRESH });
export const useSpaceWeather = () => useQuery({ queryKey: ['space', 'weather'], queryFn: () => get<ApiSpaceWeather>('/api/space/weather'), refetchInterval: BRIEF_REFRESH });
export const useLaunches = () => useQuery({ queryKey: ['space', 'launches'], queryFn: () => get<ApiLaunches>('/api/space/launches'), refetchInterval: BRIEF_REFRESH });
export const useRadio = () => useQuery({ queryKey: ['orbit', 'radio'], queryFn: () => get<ApiRadio>('/api/orbit/radio'), refetchInterval: BRIEF_REFRESH });

/* Threats and investigation */
export const useThreats = () => useQuery({ queryKey: ['threats'], queryFn: () => get<ApiThreatLandscape>('/api/threats'), refetchInterval: BRIEF_REFRESH });
export const useRansomware = () => useQuery({ queryKey: ['threats', 'ransomware'], queryFn: () => get<ApiRansomware>('/api/threats/ransomware'), refetchInterval: BRIEF_REFRESH });
export const useBreaches = () => useQuery({ queryKey: ['threats', 'breaches'], queryFn: () => get<ApiBreaches>('/api/threats/breaches'), refetchInterval: BRIEF_REFRESH });
export const useNews = () => useQuery({ queryKey: ['threats', 'news'], queryFn: () => get<ApiNews>('/api/threats/news'), refetchInterval: BRIEF_REFRESH });
export const useInternetHealth = () => useQuery({ queryKey: ['internet-health'], queryFn: () => get<ApiInternetHealth>('/api/internet-health'), refetchInterval: BRIEF_REFRESH });
export const useFindings = () => useQuery({ queryKey: ['fusion', 'findings'], queryFn: () => get<ApiFindings>('/api/findings'), refetchInterval: BRIEF_REFRESH });
export const useReplays = () => useQuery({ queryKey: ['fusion', 'replays'], queryFn: () => get<ApiReplays>('/api/replays'), staleTime: Infinity });
/** New scans are fetched every half hour; asking every five minutes finds each soon after. */
export const useImagery = () => useQuery({ queryKey: ['imagery'], queryFn: () => get<ApiImagery>('/api/imagery'), refetchInterval: BRIEF_REFRESH });

/* Your own receiver */
export const useReceiver = () => useQuery({ queryKey: ['receiver'], queryFn: () => get<ApiReceiver>('/api/imagery/receiver'), refetchInterval: 60_000 });
/** A pass, placed: the server's reason is the error's message when it cannot be read. */
export const useReceiverPass = (id: string | null) =>
  useQuery({
    queryKey: ['receiver', 'pass', id],
    queryFn: async () => {
      const path = `/api/imagery/receiver/pass?id=${encodeURIComponent(id!)}`;
      const res = await fetch(path, { headers: { accept: 'application/json' }, credentials: 'same-origin' });
      const out = (await res.json().catch(() => null)) as (ApiReceiverPass & { message?: string }) | null;
      if (!res.ok) throw new ApiError(res.status, out?.message ?? `${path} answered ${res.status}`);
      return out!;
    },
    enabled: !!id,
    staleTime: Infinity,
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
  });
export const receiverPicture = (id: string, kind: 'view' | 'raw', show: string) =>
  `/api/imagery/receiver/picture?id=${encodeURIComponent(id)}&kind=${kind}&show=${encodeURIComponent(show)}`;

/* Cloud at a finding's place */
export const useStoredClouds = () => useQuery({ queryKey: ['clouds'], queryFn: () => get<ApiCloudStored[]>('/api/imagery/clouds'), staleTime: Infinity });
export const useStoredCloud = (replayId: string | null) =>
  useQuery({
    queryKey: ['cloud', replayId],
    queryFn: () => get<ApiCloudAtPlace>(`/api/imagery/clouds/${encodeURIComponent(replayId!)}`),
    enabled: !!replayId,
    staleTime: Infinity,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
  });

/* Sentinel-2 at a place */
export const useLooks = () => useQuery({ queryKey: ['looks'], queryFn: () => get<ApiLooks>('/api/imagery/looks') });
export const useStoredLook = (replayId: string | null) =>
  useQuery({
    queryKey: ['look', replayId],
    queryFn: () => get<ApiLook>(`/api/imagery/looks/${encodeURIComponent(replayId!)}`),
    enabled: !!replayId,
    staleTime: Infinity,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
  });

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
  });
  const out = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok) throw new ApiError(res.status, out?.message ?? `${path} answered ${res.status}`);
  return out!;
}

export interface LookAsk {
  lat: number;
  lon: number;
  at: string | null;
  km: ApiLookKm;
  title: string | null;
}

/** Ask Sentinel-2's archive about a place, at a person's request. The server refuses offline and while local-only is on. */
export const useLiveLook = () => useMutation({ mutationFn: (q: LookAsk) => postJson<ApiLook>('/api/imagery/look', q) });

/** The picture of one more pass, at a person's request. */
export const useLookView = () =>
  useMutation({ mutationFn: (q: { scene: string; lat: number; lon: number; km: ApiLookKm }) => postJson<{ view: ApiLookView; scene: ApiLookScene }>('/api/imagery/look/view', q) });
export const useGeo = () => useQuery({ queryKey: ['geo'], queryFn: () => get<ApiGeoOverview>('/api/geo'), refetchInterval: BRIEF_REFRESH });
export const useCountry = (iso2: string | null) =>
  useQuery({
    queryKey: ['geo', 'country', iso2],
    queryFn: () => get<ApiCountry>(`/api/geo/countries/${encodeURIComponent(iso2!)}`),
    enabled: !!iso2,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
    refetchInterval: BRIEF_REFRESH,
  });
export const useInfra = () => useQuery({ queryKey: ['infra'], queryFn: () => get<ApiInfraSummary>('/api/infrastructure'), refetchInterval: BRIEF_REFRESH });
export const useDossier = (q: string | null, from: string | null) =>
  useQuery({
    queryKey: ['investigate', q, from],
    queryFn: () => get<ApiDossier>(`/api/investigate?q=${encodeURIComponent(q!)}${from ? `&from=${encodeURIComponent(from)}` : ''}`),
    enabled: !!q,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
    placeholderData: (prev) => prev,
  });

export interface Privacy {
  localOnly: boolean;
  liveDns: false;
  guarded: string[];
  lookups: ApiLookupService[];
  offline: boolean;
}
export const usePrivacy = () => useQuery({ queryKey: ['privacy'], queryFn: () => get<Privacy>('/api/privacy') });

export function useLocalOnly() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (localOnly: boolean) => {
      const res = await fetch('/api/privacy/local-only', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ localOnly }),
        credentials: 'same-origin',
      });
      if (!res.ok) throw new ApiError(res.status, `/api/privacy/local-only answered ${res.status}`);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['privacy'] });
      void qc.invalidateQueries({ queryKey: ['investigate'] });
      void qc.invalidateQueries({ queryKey: ['looks'] });
    },
  });
}

/** Ask a lookup service about one thing, at a person's request. The server refuses while local-only is on. */
export function useRipestatLookup() {
  return useMutation({
    mutationFn: async (q: string): Promise<ApiLookupResult> => {
      const res = await fetch('/api/lookups/ripestat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ q }),
        credentials: 'same-origin',
      });
      const body = (await res.json().catch(() => null)) as (ApiLookupResult & { message?: string }) | null;
      if (!res.ok) throw new ApiError(res.status, body?.message ?? `The lookup answered ${res.status}`);
      return body!;
    },
  });
}

export const useItem = (id: string | null) =>
  useQuery({ queryKey: ['item', id], queryFn: () => get<ApiItem>(`/api/items/${encodeURIComponent(id!)}`), enabled: !!id, retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2 });

export const useSearch = (q: string) =>
  useQuery({ queryKey: ['search', q], queryFn: () => get<ApiSearch>(`/api/search?q=${encodeURIComponent(q)}`), enabled: q.length >= 2, staleTime: 60_000, placeholderData: (prev) => prev });

async function send(method: 'POST' | 'PUT' | 'DELETE', path: string): Promise<void> {
  const res = await fetch(path, { method, credentials: 'same-origin' });
  if (!res.ok) throw new ApiError(res.status, `${path} answered ${res.status}`);
}

/** Marks the start (or continuation) of a visit, so "since you last looked" knows where to begin. */
export const recordVisit = () => send('POST', '/api/visit');

export function useWatchToggle(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (watch: boolean) => send(watch ? 'PUT' : 'DELETE', `/api/watches/${encodeURIComponent(id)}`),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['watches'] });
      void qc.invalidateQueries({ queryKey: ['item', id] });
      void qc.invalidateQueries({ queryKey: ['brief'] });
      void qc.invalidateQueries({ queryKey: ['alerts'] });
    },
  });
}

/* ------------------------------------------------------------------ */
/* Alerts                                                              */
/* ------------------------------------------------------------------ */

export const useAlerts = () => useQuery({ queryKey: ['alerts', 'list'], queryFn: () => get<ApiAlerts>('/api/alerts'), refetchInterval: 60_000 });
/** The count in the navigation: small, so it can be asked for every minute on every screen. */
export const useUnreadAlerts = () => useQuery({ queryKey: ['alerts', 'unread'], queryFn: () => get<{ unread: number }>('/api/alerts/unread'), refetchInterval: 60_000 });

export const useProfile = () => useQuery({ queryKey: ['profile'], queryFn: () => get<ApiProfile>('/api/profile') });
export const useSpellings = (q: string) =>
  useQuery({
    queryKey: ['profile', 'spellings', q],
    queryFn: () => get<{ spellings: ApiSoftwareSpelling[]; total: number }>(`/api/profile/spellings?${new URLSearchParams({ q })}`),
    placeholderData: (prev) => prev,
  });

/** Adding or removing software reorders the brief, the Cyber lists and the item panels. */
export function useProfileActions() {
  const qc = useQueryClient();
  const settle = () => {
    for (const key of ['profile', 'brief', 'vulns', 'item']) void qc.invalidateQueries({ queryKey: [key] });
  };
  return {
    add: useMutation({
      mutationFn: (e: { kind: 'product'; vendor: string; product: string } | { kind: 'repo'; repo: string }) => sendJson<ApiProfile>('POST', '/api/profile/software', e),
      onSuccess: (d) => qc.setQueryData(['profile'], d),
      onSettled: settle,
    }),
    remove: useMutation({
      mutationFn: (id: string) => sendJson<ApiProfile>('DELETE', `/api/profile/software?${new URLSearchParams({ id })}`),
      onSuccess: (d) => qc.setQueryData(['profile'], d),
      onSettled: settle,
    }),
    addPlace: useMutation({
      mutationFn: (e: { label: string; lat: number; lon: number; radiusKm: number }) => sendJson<ApiProfile>('POST', '/api/profile/places', e),
      onSuccess: (d) => qc.setQueryData(['profile'], d),
      onSettled: settle,
    }),
    addCountry: useMutation({
      mutationFn: (iso2: string) => sendJson<ApiProfile>('POST', '/api/profile/countries', { iso2 }),
      onSuccess: (d) => qc.setQueryData(['profile'], d),
      onSettled: settle,
    }),
    addSatellite: useMutation({
      mutationFn: (norad: number) => sendJson<ApiProfile>('POST', '/api/profile/satellites', { norad }),
      onSuccess: (d) => qc.setQueryData(['profile'], d),
      onSettled: settle,
    }),
    removeInterest: useMutation({
      mutationFn: (id: string) => sendJson<ApiProfile>('DELETE', `/api/profile/interests?${new URLSearchParams({ id })}`),
      onSuccess: (d) => qc.setQueryData(['profile'], d),
      onSettled: settle,
    }),
  };
}

/** The basemap's countries, to follow one. */
export const useProfileCountries = () => useQuery({ queryKey: ['profile', 'countries'], queryFn: () => get<{ countries: { iso2: string; name: string }[] }>('/api/profile/countries'), staleTime: Infinity });

export function useAlertActions() {
  const qc = useQueryClient();
  // Waited for: until the list is read again it holds the old state, and a rule just switched would spring back and lose the next click.
  const settle = () => qc.invalidateQueries({ queryKey: ['alerts'] });
  return {
    read: useMutation({ mutationFn: (ids?: number[]) => sendJson<{ unread: number }>('POST', '/api/alerts/read', ids ? { ids } : {}), onSettled: settle }),
    rule: useMutation({ mutationFn: ({ id, on }: { id: ApiAlertRuleId; on: boolean }) => sendJson<unknown>('PUT', `/api/alerts/rules/${id}`, { on }), onSettled: settle }),
    addWord: useMutation({ mutationFn: (word: string) => sendJson<unknown>('POST', '/api/alerts/words', { word }), onSettled: settle }),
    removeWord: useMutation({ mutationFn: (word: string) => sendJson<unknown>('DELETE', `/api/alerts/words/${encodeURIComponent(word)}`), onSettled: settle }),
  };
}

export async function signIn(passphrase: string): Promise<boolean> {
  const res = await fetch('/api/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passphrase }),
    credentials: 'same-origin',
  });
  return res.ok;
}

/* ------------------------------------------------------------------ */
/* Cases                                                               */
/* ------------------------------------------------------------------ */

async function sendJson<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  if (!res.ok) throw new ApiError(res.status, `${path} answered ${res.status}`);
  return (await res.json()) as T;
}

export const useCases = () => useQuery({ queryKey: ['cases'], queryFn: () => get<{ cases: ApiCaseSummary[] }>('/api/cases') });

export const useCase = (id: string | null) =>
  useQuery({ queryKey: ['case', id], queryFn: () => get<ApiCase>(`/api/cases/${encodeURIComponent(id!)}`), enabled: !!id, retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2 });

const caseUrl = (id: string) => `/api/cases/${encodeURIComponent(id)}`;
const itemUrl = (id: string, subject: string) => `${caseUrl(id)}/items?subject=${encodeURIComponent(subject)}`;

/** Every change to a case answers with the whole case, which replaces the cached copy. */
export function useCaseActions() {
  const qc = useQueryClient();
  const settle = (c?: ApiCase) => {
    if (c) qc.setQueryData(['case', c.id], c);
    void qc.invalidateQueries({ queryKey: ['cases'] });
  };
  return {
    create: useMutation({ mutationFn: (title: string) => sendJson<ApiCase>('POST', '/api/cases', { title }), onSuccess: settle }),
    update: useMutation({
      mutationFn: ({ id, ...patch }: { id: string; title?: string; notes?: string }) => sendJson<ApiCase>('PATCH', caseUrl(id), patch),
      onSuccess: settle,
    }),
    remove: useMutation({
      mutationFn: (id: string) => sendJson<{ deleted: boolean }>('DELETE', caseUrl(id)),
      onSuccess: (_r, id) => {
        qc.removeQueries({ queryKey: ['case', id] });
        void qc.invalidateQueries({ queryKey: ['cases'] });
      },
    }),
    pin: useMutation({
      mutationFn: ({ id, subjectId }: { id: string; subjectId: string }) => sendJson<ApiCase>('PUT', `${caseUrl(id)}/items`, { subjectId }),
      onSuccess: settle,
    }),
    note: useMutation({
      mutationFn: ({ id, subjectId, note }: { id: string; subjectId: string; note: string }) => sendJson<ApiCase>('PATCH', itemUrl(id, subjectId), { note }),
      onSuccess: settle,
    }),
    unpin: useMutation({
      mutationFn: ({ id, subjectId }: { id: string; subjectId: string }) => sendJson<ApiCase>('DELETE', itemUrl(id, subjectId)),
      onSuccess: settle,
    }),
  };
}

export const caseExportUrl = (id: string, format: 'stix' | 'misp' | 'csv') => `${caseUrl(id)}/export/${format}`;
