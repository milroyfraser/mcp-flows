// Brings a database up to date. Each migration runs once, in order, inside its own
// transaction. If one fails it's rolled back and nothing starts, so a database is never left
// half changed. Before anything changes, an existing database is copied to `<file>.backup`.

import { chmodSync, renameSync, rmSync } from "node:fs";

export class MigrationError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "MigrationError";
  }
}

// Only the latest copy is kept. It's written under another name first, so a half-written
// copy never has the real name.
function backUp(db, path) {
  const copy = `${path}.backup-${process.pid}`;
  rmSync(copy, { force: true });
  try {
    db.prepare("VACUUM INTO ?").run(copy);
    chmodSync(copy, 0o600);
    renameSync(copy, `${path}.backup`);
  } catch (error) {
    rmSync(copy, { force: true });
    throw new MigrationError("The database couldn't be backed up, so nothing was changed.", { cause: error });
  }
}

export function migrate(db, migrations, { path = ":memory:", now = Date.now } = {}) {
  db.exec("PRAGMA busy_timeout = 5000");
  const isNew = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' LIMIT 1").get();
  db.exec("CREATE TABLE IF NOT EXISTS migrations (id TEXT PRIMARY KEY, ran_at INTEGER NOT NULL)");

  const ran = new Set(db.prepare("SELECT id FROM migrations").all().map(({ id }) => id));
  const known = new Set(migrations.map(({ id }) => id));
  if ([...ran].some((id) => !known.has(id))) throw new MigrationError("This database is from a newer version of Flows. Use that version to open it.");

  const pending = migrations.filter(({ id }) => !ran.has(id));
  if (!pending.length) return [];
  if (!isNew && path !== ":memory:") backUp(db, path);

  const done = db.prepare("SELECT 1 FROM migrations WHERE id = ?");
  const record = db.prepare("INSERT INTO migrations (id, ran_at) VALUES (?, ?)");
  for (const { id, up } of pending) {
    db.exec("BEGIN IMMEDIATE");
    try {
      // Another program may have run it while this one waited for the lock.
      if (!done.get(id)) {
        up(db);
        record.run(id, now());
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw new MigrationError(`The database couldn't be updated (${id}), and was left as it was.`, { cause: error });
    }
  }
  return pending.map(({ id }) => id);
}
