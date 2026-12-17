/**
 * Settings, read once from the environment. Every setting has a safe
 * default: the app runs with none set, offline, on loopback only.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '@tesserae/sources';

/**
 * Load `<repo>/.env` into process.env if it exists. Values already set in
 * the environment win. Call before anything reads a key.
 */
export function loadDotEnv(path = join(REPO_ROOT, '.env')): boolean {
  if (!existsSync(path)) return false;
  process.loadEnvFile(path);
  return true;
}

export interface Config {
  dataDir: string;
  host: string;
  port: number;
  /** Never contact any source: serve stored samples only. */
  offline: boolean;
  /** Required to listen on anything but loopback. */
  passphrase: string | null;
  /** Built web app to serve. Absent in development (Vite serves it). */
  webDist: string;
  /** Your receiver's SatDump output folder, read only. Null: the bundled sample pass alone is shown. */
  receiverDir: string | null;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

export function isLoopback(host: string): boolean {
  return LOOPBACK.has(host);
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const host = env.TESSERAE_HOST ?? '127.0.0.1';
  const passphrase = env.TESSERAE_PASSPHRASE?.trim() || null;
  if (!isLoopback(host) && !passphrase) {
    throw new Error(
      `Refusing to listen on ${host}: this would expose the app to the network. ` +
        'Set TESSERAE_PASSPHRASE to allow it, or leave TESSERAE_HOST unset to stay on 127.0.0.1.',
    );
  }
  const port = Number(env.TESSERAE_PORT ?? 4600);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`TESSERAE_PORT is not a valid port: ${env.TESSERAE_PORT}`);
  return {
    dataDir: env.TESSERAE_DATA_DIR ?? join(REPO_ROOT, 'data'),
    host,
    port,
    offline: env.TESSERAE_OFFLINE === '1' || env.TESSERAE_OFFLINE === 'true',
    passphrase,
    webDist: env.TESSERAE_WEB_DIST ?? join(REPO_ROOT, 'apps/web/dist'),
    receiverDir: env.TESSERAE_RECEIVER_DIR?.trim() || null,
  };
}
