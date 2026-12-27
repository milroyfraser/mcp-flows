// The SQLite file: runs, and the history of everything that happened in them. Nothing in it is
// encrypted, so whoever can read the file can read the runs.

import { randomBytes } from "node:crypto";
import { chmodSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { migrate } from "./migrations.js";
import { Refusal } from "./refusal.js";

const MIGRATIONS = [
  {
    id: "2026-12-16-runs",
    up: (db) =>
      db.exec(`
        CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
        CREATE TABLE runs (
          id TEXT PRIMARY KEY,
          workflow TEXT NOT NULL,
          version TEXT NOT NULL,
          state TEXT NOT NULL,
          step INTEGER NOT NULL,        -- goes up with every move, so an old view can't act
          data TEXT NOT NULL,           -- { input, <state>: what that state gave }
          visits TEXT NOT NULL,         -- how often the run entered each state
          working INTEGER NOT NULL,     -- 1 while a tool runs
          wait_until INTEGER,
          stuck_at TEXT,                -- where a run in needs_person came from
          stuck_again TEXT CHECK (stuck_again IN ('enter', 'follow')),
          problem TEXT,
          started_by TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          changed_at INTEGER NOT NULL,
          ended_at INTEGER
        ) STRICT;
        CREATE INDEX runs_waiting ON runs (wait_until) WHERE wait_until IS NOT NULL;
        CREATE TABLE history (
          id INTEGER PRIMARY KEY,
          run TEXT NOT NULL REFERENCES runs (id),
          at INTEGER NOT NULL,
          kind TEXT NOT NULL CHECK (kind IN ('start', 'tool', 'action', 'move', 'problem')),
          who TEXT NOT NULL,
          from_state TEXT,
          to_state TEXT,
          name TEXT,                    -- the tool, the action or the rule
          input TEXT,
          output TEXT,
          problem TEXT,
          model TEXT,
          cost REAL,
          ms INTEGER
        ) STRICT;
        CREATE INDEX history_run ON history (run, id);
      `),
  },
  // How an action came in: from a card, as a view was called then, or as text passed on by a model.
  { id: "2026-12-16-via", up: (db) => db.exec("ALTER TABLE history ADD COLUMN via TEXT CHECK (via IN ('card', 'text'))") },
  {
    id: "2026-12-16-published",
    up: (db) =>
      db.exec(`
        CREATE TABLE published (
          workflow TEXT NOT NULL,
          version TEXT NOT NULL,
          fingerprint TEXT NOT NULL,    -- of the files that were tested. See publish.js
          limits TEXT NOT NULL,         -- the limit exceptions the person accepted
          published_by TEXT NOT NULL,
          published_at INTEGER NOT NULL,
          PRIMARY KEY (workflow, version)
        ) STRICT;
      `),
  },
  // The events that started a run, so one that comes in again doesn't start another.
  {
    id: "2026-12-16-events",
    up: (db) =>
      db.exec(`
        CREATE TABLE events (
          connection TEXT NOT NULL,
          id TEXT NOT NULL,             -- the sender's own ID for it
          run TEXT NOT NULL REFERENCES runs (id),
          at INTEGER NOT NULL,
          PRIMARY KEY (connection, id)
        ) STRICT;
      `),
  },
  {
    id: "2026-12-16-candidates",
    up: (db) =>
      db.exec(`
        CREATE TABLE candidates (
          call INTEGER PRIMARY KEY REFERENCES history (id),  -- the prompt tool's call that a person corrected
          answer TEXT NOT NULL,                              -- what the person says is right
          changed_by TEXT NOT NULL,
          changed_at INTEGER NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('waiting', 'confirmed', 'dropped')),
          decided_by TEXT,
          decided_role TEXT,
          decided_at INTEGER
        ) STRICT;
      `),
  },
  // Who the people are, and what proves it. No key or token is kept as it is, only its hash.
  {
    id: "2026-12-22-users",
    up: (db) =>
      db.exec(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          roles TEXT NOT NULL,          -- a list. "*" is every role
          key TEXT NOT NULL UNIQUE,     -- the hash of the sign-in key
          made_at INTEGER NOT NULL,
          stopped_at INTEGER
        ) STRICT;
        CREATE TABLE clients (          -- the AI clients that asked to sign people in
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          redirects TEXT NOT NULL,
          made_at INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE tokens (
          hash TEXT PRIMARY KEY,
          kind TEXT NOT NULL CHECK (kind IN ('code', 'access', 'refresh', 'session')),
          user TEXT NOT NULL REFERENCES users (id),
          client TEXT REFERENCES clients (id),
          about TEXT,                   -- what a code was asked with
          expires_at INTEGER NOT NULL
        ) STRICT;
        CREATE INDEX tokens_user ON tokens (user);
      `),
  },
  // The word is flow. A database from before keeps its runs.
  {
    id: "2026-12-25-flow",
    up: (db) =>
      db.exec(`
        ALTER TABLE runs RENAME COLUMN workflow TO flow;
        ALTER TABLE published RENAME COLUMN workflow TO flow;
      `),
  },
  // Who let the run go on without a person, at the steps its flow marks for that. See handOver in engine.js.
  { id: "2026-12-26-handed", up: (db) => db.exec("ALTER TABLE runs ADD COLUMN handed_by TEXT") },
  // The roles whose marked choices were given away: the ones that person held then, and no more.
  { id: "2026-12-26-handed-roles", up: (db) => db.exec("ALTER TABLE runs ADD COLUMN handed_roles TEXT") },
  // Values an AI client proposed for one action of the step the run is at. See propose in engine.js.
  { id: "2026-12-27-draft", up: (db) => db.exec("ALTER TABLE runs ADD COLUMN draft TEXT") },
  // What a run is about, when its flow says what makes a run unique. See `unique` in engine.js.
  { id: "2026-12-27-unique", up: (db) => db.exec("ALTER TABLE runs ADD COLUMN unique_key TEXT; CREATE INDEX runs_open_by ON runs (flow, started_by) WHERE ended_at IS NULL;") },
  // The word is permission, not role. A database from before keeps its rows. What a user holds
  // there is still an old name, so give each one their permissions again with `npm run user`.
  {
    id: "2026-12-27-permissions",
    up: (db) =>
      db.exec(`
        ALTER TABLE users RENAME COLUMN roles TO permissions;
        ALTER TABLE runs RENAME COLUMN handed_roles TO handed_permissions;
        ALTER TABLE candidates RENAME COLUMN decided_role TO decided_permission;
      `),
  },
  // The word is view, not card, as in MCP Apps. A database from before keeps its history, and
  // its key, so the views that are open keep working.
  {
    id: "2026-12-27-view",
    up: (db) =>
      db.exec(`
        ALTER TABLE history RENAME COLUMN via TO via_before;
        ALTER TABLE history ADD COLUMN via TEXT CHECK (via IN ('view', 'text'));
        UPDATE history SET via = CASE via_before WHEN 'card' THEN 'view' ELSE via_before END;
        ALTER TABLE history DROP COLUMN via_before;
        UPDATE settings SET name = 'view_key' WHERE name = 'card_key';
      `),
  },
  // The line of the history where a run was handed over, so it can't be taken for a flow's own
  // action of the same name. A run that was handed over before has none. See usedUp in engine.js.
  { id: "2026-12-27-handed-note", up: (db) => db.exec("ALTER TABLE runs ADD COLUMN handed_note INTEGER") },
];

const JSON_FIELDS = ["data", "visits", "input", "output", "limits", "answer", "permissions", "redirects", "about", "handed_permissions", "draft"];
const read = (row) => row && Object.fromEntries(Object.entries(row).map(([key, value]) => [key, JSON_FIELDS.includes(key) && value !== null ? JSON.parse(value) : value]));
const written = (fields) => Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, JSON_FIELDS.includes(key) && value != null ? JSON.stringify(value) : (value ?? null)]));

export function openStore({ path = ":memory:", environment, now = Date.now }) {
  const db = new DatabaseSync(path);
  if (path !== ":memory:") chmodSync(path, 0o600);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL");
  migrate(db, MIGRATIONS, { path, now });

  // Sandbox runs and live runs never share a file.
  db.prepare("INSERT OR IGNORE INTO settings (name, value) VALUES ('environment', ?)").run(environment);
  const held = db.prepare("SELECT value FROM settings WHERE name = 'environment'").get().value;
  if (held !== environment) {
    db.close();
    throw new Refusal(409, "wrong_environment", `This database belongs to the ${held} environment, not ${environment}.`);
  }

  // Signs the codes on views. It stays the same after a restart, so open views keep working.
  db.prepare("INSERT OR IGNORE INTO settings (name, value) VALUES ('view_key', ?)").run(randomBytes(32).toString("base64url"));
  const viewKey = db.prepare("SELECT value FROM settings WHERE name = 'view_key'").get().value;

  const insert = (table, fields, verb = "INSERT") => {
    const row = written(fields);
    const names = Object.keys(row);
    return db.prepare(`${verb} INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`).run(...Object.values(row));
  };

  return {
    environment,
    viewKey,
    // All of it is kept, or none of it.
    together(work) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = work();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    add: (run) => void insert("runs", run),
    // Changes a run only if nothing else moved it first.
    change(id, step, fields) {
      const row = written({ ...fields, changed_at: now() });
      const { changes } = db.prepare(`UPDATE runs SET ${Object.keys(row).map((name) => `${name} = ?`).join(", ")} WHERE id = ? AND step = ?`).run(...Object.values(row), id, step);
      if (Number(changes) !== 1) throw new Refusal(409, "run_moved", "This run has moved on.");
    },
    // Gives the line's ID.
    note: (run, entry) => Number(insert("history", { run, at: now(), ...entry }).lastInsertRowid),
    addEvent: (connection, id, run) => void insert("events", { connection, id, run, at: now() }),
    hasEvent: (connection, id) => Boolean(db.prepare("SELECT 1 FROM events WHERE connection = ? AND id = ?").get(connection, id)),
    run: (id) => read(db.prepare("SELECT * FROM runs WHERE id = ?").get(id)) ?? null,
    // The open runs of a flow that one person started, oldest first.
    openBy: (flow, person) => db.prepare("SELECT * FROM runs WHERE flow = ? AND started_by = ? AND ended_at IS NULL ORDER BY started_at, rowid").all(flow, person).map(read),
    runs: () => db.prepare("SELECT * FROM runs ORDER BY started_at DESC, rowid DESC").all().map(read),
    history: (id) => db.prepare("SELECT * FROM history WHERE run = ? ORDER BY id").all(id).map(read),
    // The choices one person made on a run, oldest first.
    actionsBy: (run, who) => db.prepare("SELECT id, from_state, name FROM history WHERE run = ? AND who = ? AND kind = 'action' ORDER BY id").all(run, who),
    // Whether this person made a choice on the run: an action, "try again", or a cancel.
    acted: (run, who) => Boolean(db.prepare("SELECT 1 FROM history WHERE run = ? AND who = ? AND (kind = 'action' OR (kind = 'move' AND name = 'cancel')) LIMIT 1").get(run, who)),
    // The last time a state's tool gave an answer.
    lastCall: (run, state) => read(db.prepare("SELECT * FROM history WHERE run = ? AND from_state = ? AND kind = 'tool' AND problem IS NULL ORDER BY id DESC LIMIT 1").get(run, state)),
    candidates: () => db.prepare("SELECT candidates.*, history.run, history.name AS tool, history.input, history.output, history.model, runs.flow, runs.version FROM candidates JOIN history ON history.id = candidates.call JOIN runs ON runs.id = history.run ORDER BY candidates.call").all().map(read),
    putCandidate: (candidate) => void insert("candidates", candidate, "INSERT OR REPLACE"),
    removeCandidate: (call) => void db.prepare("DELETE FROM candidates WHERE call = ? AND status = 'waiting'").run(call),
    overdue: (time) => db.prepare("SELECT id FROM runs WHERE wait_until <= ? ORDER BY wait_until").all(time).map(({ id }) => id),
    working: () => db.prepare("SELECT id FROM runs WHERE working = 1").all().map(({ id }) => id),
    addPublished: (one) => void insert("published", { ...one, published_at: now() }),
    published: () => db.prepare("SELECT * FROM published ORDER BY published_at, rowid").all().map(read),
    addUser: (user) => void insert("users", { ...user, made_at: now() }),
    user: (id) => read(db.prepare("SELECT * FROM users WHERE id = ?").get(id)) ?? null,
    userByKey: (key) => read(db.prepare("SELECT * FROM users WHERE key = ?").get(key)) ?? null,
    users: () => db.prepare("SELECT * FROM users ORDER BY made_at, rowid").all().map(read),
    changeUser(id, fields) {
      const row = written(fields);
      db.prepare(`UPDATE users SET ${Object.keys(row).map((name) => `${name} = ?`).join(", ")} WHERE id = ?`).run(...Object.values(row), id);
    },
    addClient: (client) => void insert("clients", { ...client, made_at: now() }),
    client: (id) => read(db.prepare("SELECT * FROM clients WHERE id = ?").get(id)) ?? null,
    countClients: () => db.prepare("SELECT count(*) AS count FROM clients").get().count,
    dropUnusedClients: (most) => void db.prepare("DELETE FROM clients WHERE id IN (SELECT id FROM clients WHERE id NOT IN (SELECT client FROM tokens WHERE client IS NOT NULL) ORDER BY made_at, rowid LIMIT ?)").run(most),
    addToken: (token) => void insert("tokens", token),
    token: (hash, kind) => read(db.prepare("SELECT * FROM tokens WHERE hash = ? AND kind = ? AND expires_at > ?").get(hash, kind, now())) ?? null,
    // Gives it and removes it in one go, so it can be used only once.
    takeToken: (hash, kind) => read(db.prepare("DELETE FROM tokens WHERE hash = ? AND kind = ? AND expires_at > ? RETURNING *").get(hash, kind, now())) ?? null,
    dropToken: (hash) => void db.prepare("DELETE FROM tokens WHERE hash = ?").run(hash),
    dropTokensOf: (user) => void db.prepare("DELETE FROM tokens WHERE user = ?").run(user),
    // Tokens past their time, and clients that never signed anyone in.
    tidy(before) {
      db.prepare("DELETE FROM tokens WHERE expires_at <= ?").run(now());
      db.prepare("DELETE FROM clients WHERE made_at < ? AND id NOT IN (SELECT client FROM tokens WHERE client IS NOT NULL)").run(before);
    },
    close: () => db.close(),
  };
}
