import { useQuery } from '@tanstack/react-query';
import type { ApiHealth, ApiSourceDetail, ApiSources } from '@tesserae/core';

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

export async function signIn(passphrase: string): Promise<boolean> {
  const res = await fetch('/api/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passphrase }),
    credentials: 'same-origin',
  });
  return res.ok;
}
