/**
 * An icon for each kind of thing the brief raises on the map, so a pin says
 * what it is before a word is read. Colour stays the brief's level.
 */
import type { ApiMapRaisedKind } from '@tesserae/core';
import { Activity, Droplets, Flame, Link2, LocateOff, Mountain, Plane, Radar, Radiation, RadioTower, Ship, SunDim, Tornado, TriangleAlert, WifiOff, Zap, type LucideIcon } from 'lucide-react';

export const KIND_ICON: Record<ApiMapRaisedKind, LucideIcon> = {
  outage: WifiOff,
  quake: Activity,
  flood: Droplets,
  storm: Tornado,
  volcano: Mountain,
  drought: SunDim,
  fire: Flame,
  hazard: TriangleAlert,
  ship: Ship,
  gnss: LocateOff,
  radar: Radar,
  aircraft: Plane,
  radiation: Radiation,
  radio: RadioTower,
  explosion: Zap,
  finding: Link2,
};
