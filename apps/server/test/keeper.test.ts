/** Where a renewed sign-in is kept: user.db's settings, under a name of its own, read only by that name. */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { memoryStores } from '../src/db';
import { lazyUserDbKeeper, settingsKeeper } from '../src/keeper';
import { reposFor } from '../src/repos';

describe('the secret keeper', () => {
  it('keeps a renewed token in user.db apart from the other settings', () => {
    const repos = reposFor(memoryStores());
    const keeper = settingsKeeper(repos.user);
    expect(keeper.get('eumetsat-refresh-token')).toBeNull();
    keeper.set('eumetsat-refresh-token', 'first');
    keeper.set('eumetsat-refresh-token', 'second');
    expect(keeper.get('eumetsat-refresh-token')).toBe('second');
    // A plain setting of the same name is another thing.
    expect(repos.user.setting('eumetsat-refresh-token')).toBeNull();
  });

  it('opens user.db for the command line only when first asked, and keeps what it is given there', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tesserae-keeper-'));
    try {
      const keeper = lazyUserDbKeeper(join(dir, 'data'));
      keeper.close();
      expect(existsSync(join(dir, 'data'))).toBe(false);
      const k2 = lazyUserDbKeeper(join(dir, 'data'));
      k2.set('eumetsat-refresh-token', 'kept');
      k2.close();
      const k3 = lazyUserDbKeeper(join(dir, 'data'));
      expect(k3.get('eumetsat-refresh-token')).toBe('kept');
      k3.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
