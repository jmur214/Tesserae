/**
 * One clock for the space screens. Live data runs on the wall clock; a
 * sample runs from the moment its elements were obtained, ticking at real
 * speed, so a stored sample never pretends to be now. Scrubbing and speed
 * apply to both, and "back to now" returns to whichever is current.
 */
import { useSyncExternalStore } from 'react';

export type ClockMode = 'live' | 'sample';

interface State {
  mode: ClockMode;
  /** For a sample: the moment the elements were obtained, ms. */
  origin: number;
  /** Wall-clock ms when the page opened, so a sample's clock ticks from its origin. */
  opened: number;
  /** Simulated ms at `setAt` wall-clock ms. */
  simAt: number;
  setAt: number;
  speed: number;
  paused: boolean;
}

let state: State = { mode: 'live', origin: Date.now(), opened: Date.now(), simAt: Date.now(), setAt: Date.now(), speed: 1, paused: false };
let configured = false;
const listeners = new Set<() => void>();
let version = 0;
const emit = () => {
  version++;
  listeners.forEach((l) => l());
};

/** "Now" for the current mode: the wall clock, or the sample's origin plus time since the page opened. */
export function present(): number {
  return state.mode === 'live' ? Date.now() : state.origin + (Date.now() - state.opened);
}

export function now(): number {
  return state.paused ? state.simAt : state.simAt + (Date.now() - state.setAt) * state.speed;
}

export function configure(mode: ClockMode, origin: number): void {
  if (configured && state.mode === mode && state.origin === origin) return;
  configured = true;
  state = { ...state, mode, origin, opened: Date.now() };
  state = { ...state, simAt: present(), setAt: Date.now(), speed: 1, paused: false };
  emit();
}

export function setTime(t: number): void {
  state = { ...state, simAt: t, setAt: Date.now() };
  emit();
}

export function setSpeed(speed: number): void {
  state = { ...state, simAt: now(), setAt: Date.now(), speed, paused: false };
  emit();
}

export function setPaused(paused: boolean): void {
  state = { ...state, simAt: now(), setAt: Date.now(), paused };
  emit();
}

export function backToNow(): void {
  state = { ...state, simAt: present(), setAt: Date.now(), speed: 1, paused: false };
  emit();
}

export interface ClockView {
  t: number;
  mode: ClockMode;
  origin: number;
  speed: number;
  paused: boolean;
  /** Is the clock showing "now" (within a few seconds, at real speed)? */
  atPresent: boolean;
}

function snapshot(): ClockView {
  const t = now();
  return { t, mode: state.mode, origin: state.origin, speed: state.speed, paused: state.paused, atPresent: !state.paused && state.speed === 1 && Math.abs(t - present()) < 5_000 };
}

let cached: { key: string; view: ClockView } | null = null;

/** The clock for display, re-read every quarter second. */
export function useClock(): ClockView {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      const timer = setInterval(fn, 250);
      return () => {
        listeners.delete(fn);
        clearInterval(timer);
      };
    },
    () => {
      const key = `${version}|${Math.floor(Date.now() / 250)}`;
      if (cached?.key !== key) cached = { key, view: snapshot() };
      return cached.view;
    },
  );
}
