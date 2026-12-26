import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { migrate } from "../src/migrations.js";
import { looksLikeSecret } from "../src/text.js";

const one = { id: "1", up: (db) => db.exec("CREATE TABLE a (x)") };
const two = { id: "2", up: (db) => db.exec("CREATE TABLE b (x)") };

test("each migration runs once, and an existing database is backed up first", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, "a.sqlite");
  const db = new DatabaseSync(path);
  assert.deepEqual(migrate(db, [one], { path }), ["1"]);
  assert.ok(!existsSync(`${path}.backup`));
  assert.deepEqual(migrate(db, [one, two], { path }), ["2"]);
  assert.ok(existsSync(`${path}.backup`));
  assert.deepEqual(migrate(db, [one, two], { path }), []);
  assert.throws(() => migrate(db, [one], { path }), /newer version/);
  db.close();
});

test("a migration that fails changes nothing", () => {
  const db = new DatabaseSync(":memory:");
  const bad = { id: "2", up: (it) => (it.exec("CREATE TABLE b (x)"), it.exec("nonsense")) };
  assert.throws(() => migrate(db, [one, bad]), /left as it was/);
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE name IN ('a', 'b')").all().map(({ name }) => name), ["a"]);
});

test("the usual shapes of keys are spotted", () => {
  for (const key of [`sk_live_${"a".repeat(20)}`, `whsec_${"a".repeat(20)}`, `github_pat_${"a".repeat(30)}`, `sk-${"a".repeat(30)}`]) assert.ok(looksLikeSecret(`key ${key}`));
  assert.ok(!looksLikeSecret("a task-list for the desk-team"));
});
