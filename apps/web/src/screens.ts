import { Bell, BookOpen, CloudSun, Combine, Database, Earth, FolderOpen, Map, Newspaper, Orbit, Package, Satellite, Search, ShieldAlert, type LucideIcon } from 'lucide-react';
import type { Domain } from '@tesserae/core';

export interface Screen {
  path: string;
  label: string;
  icon: LucideIcon;
  group: 'overview' | 'domains' | 'work' | 'reference';
  /** For screens not built yet: when they arrive and what they will hold. */
  arrives?: string;
  purpose: string;
  domains?: Domain[];
}

export const SCREENS: Screen[] = [
  { path: '/', label: 'Brief', icon: Newspaper, group: 'overview', purpose: 'Overall posture, what needs attention, and what changed since you last looked.' },
  { path: '/alerts', label: 'Alerts', icon: Bell, group: 'overview', purpose: 'What the standing rules found in the changes collected live: things you watch, words you watch, space weather warnings and new findings.' },
  { path: '/map', label: 'Map', icon: Map, group: 'overview', purpose: 'What the brief raises on a map, with earthquakes, disaster alerts, news-coded conflict, launches, outages and attacker infrastructure as switchable layers, each with its source and data time.', domains: ['geo', 'cyber'] },
  { path: '/orbit', label: 'Orbit', icon: Orbit, group: 'overview', purpose: 'A 3D globe of tracked objects with one clock, close approaches and their replay.', domains: ['space'] },
  { path: '/imagery', label: 'Imagery', icon: CloudSun, group: 'overview', purpose: 'The Earth in infrared now, as each weather satellite held sees it, with the temperature and place under the pointer and the scans held as a loop.', domains: ['geo', 'space'] },
  { path: '/cyber', label: 'Cyber', icon: ShieldAlert, group: 'domains', purpose: 'Vulnerabilities by urgency, with the evidence for each, what moved this week, space software and vendors.', domains: ['cyber'] },
  { path: '/geo', label: 'Geo', icon: Earth, group: 'domains', purpose: 'Conflict, disaster alerts, outages, GNSS interference and sanctions by country, each counted by its source’s own coding, with a page for every country.', domains: ['geo'] },
  { path: '/space', label: 'Space', icon: Satellite, group: 'domains', purpose: 'Space weather with NOAA’s stated effects, radio passes over your receiver, close approaches, launches, re-entries and space software.', domains: ['space'] },
  { path: '/fusion', label: 'Fusion', icon: Combine, group: 'work', purpose: 'Findings where two or more independent kinds of evidence agree, by written rules tested on past events and on controls.', domains: ['geo'] },
  { path: '/investigate', label: 'Investigate', icon: Search, group: 'work', purpose: 'A dossier for any indicator, built from stored sources only. Nothing contacts the thing being investigated.' },
  { path: '/cases', label: 'Cases', icon: FolderOpen, group: 'work', purpose: 'What you pin, frozen as the sources stated it, with your notes, exported as STIX, MISP or CSV.' },
  { path: '/yours', label: 'Yours', icon: Package, group: 'work', purpose: 'The software you run: vulnerabilities in it come first in the brief and on the Cyber screen, each saying which record named it.' },
  { path: '/sources', label: 'Sources', icon: Database, group: 'reference', purpose: 'Health, mode, data time and licence of every source.' },
  { path: '/methods', label: 'Methods', icon: BookOpen, group: 'reference', purpose: 'How every figure, level and ranking is worked out.' },
];

export const screenFor = (path: string) => SCREENS.find((s) => s.path === path) ?? null;
