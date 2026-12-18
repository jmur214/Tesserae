/**
 * Where a source keeps a credential it renews itself: user.db's settings,
 * under a `secret:` name. Never listed, exported or logged; the values are
 * what the account holder's own sign-in was renewed to.
 */
import type { SecretKeeper } from '@tesserae/sources';
import { type DB, openUserDb } from './db';
import { UserStore } from './user';

const keyOf = (name: string) => `secret:${name}`;

export function settingsKeeper(user: Pick<UserStore, 'setting' | 'setSetting'>): SecretKeeper {
  return {
    get: (name) => user.setting(keyOf(name)),
    set: (name, value) => user.setSetting(keyOf(name), value, new Date().toISOString()),
  };
}

/** For the command line: opens user.db only when a source first asks, so other commands never touch it. */
export function lazyUserDbKeeper(dataDir: string): SecretKeeper & { close(): void } {
  let db: DB | null = null;
  let keeper: SecretKeeper | null = null;
  const open = () => {
    if (!keeper) {
      db = openUserDb(dataDir);
      keeper = settingsKeeper(new UserStore(db));
    }
    return keeper;
  };
  return {
    get: (name) => open().get(name),
    set: (name, value) => open().set(name, value),
    close: () => db?.close(),
  };
}
