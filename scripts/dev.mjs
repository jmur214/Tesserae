#!/usr/bin/env node
/**
 * Development: the server (with live reload) and the web app (Vite, which
 * forwards /api to the server). Pass --offline to serve samples only.
 */
import { spawn } from 'node:child_process';

const offline = process.argv.includes('--offline');
const env = { ...process.env, ...(offline ? { TESSERAE_OFFLINE: '1' } : {}) };
const children = [
  spawn('pnpm', ['--filter', '@tesserae/server', 'dev'], { stdio: 'inherit', env }),
  spawn('pnpm', ['--filter', '@tesserae/web', 'dev'], { stdio: 'inherit', env }),
];
const stop = () => children.forEach((c) => c.kill('SIGTERM'));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const c of children) c.on('exit', (code) => code && (stop(), process.exit(code)));
