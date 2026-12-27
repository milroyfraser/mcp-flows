import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fakeBlog } from "../connections/fake-blog.js";
import { createEngine, loadFlow, openStore } from "../src/index.js";
import { slugOf } from "../flows/publish-post/index.js";

const publishPost = await loadFlow(`${import.meta.dirname}/../flows/publish-post`);
const user = { id: "ana", permissions: ["posts:write", "posts:publish"] };
const draft = { title: "Hello", text: "First line.\n\nSecond.", summary: "A first post.", link: "https://example.com" };

function setUp(t) {
  const folder = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const blog = fakeBlog({ file: join(folder, "deep", "blog.jsonl"), now: () => new Date(0) });
  const engine = createEngine({ store: openStore({ environment: "sandbox" }), flows: [publishPost], environment: { name: "sandbox", connections: { blog } } });
  const start = (input = draft) => engine.start({ flow: "post.publish", version: "1.0.0", input, user });
  const press = async (run, action, data) => engine.act({ run: run.id, step: run.step, action, data, code: engine.show(run.id, user).code, user });
  const value = (run, name) => engine.show(run.id, user).view.fields.find((field) => field.name === name)?.value;
  return { engine, blog, start, press, value };
}

test("a draft waits for a person, and then it's published once", async (t) => {
  const { engine, blog, start, press, value } = setUp(t);
  const run = await start();
  assert.equal(run.state, "review");
  assert.deepEqual(blog.posts(), []);
  // Nothing is to fix, so that fact is listed without a value: a view can still offer to fill it in.
  assert.deepEqual(engine.show(run.id, user).view.fields.find(({ name }) => name === "to_fix"), { name: "to_fix", label: "Fix this first", type: "text?" });
  const done = await press(run, "publish");
  assert.equal(done.state, "done");
  assert.equal(value(done, "address"), "https://blog.example/hello");
  assert.deepEqual(engine.show(done.id, user).view.actions, []);
  assert.deepEqual(blog.posts(), [{ at: "1970-01-01T00:00:00.000Z", slug: "hello", ...draft }]);
});

test("what's published is what the view showed after the last change", async (t) => {
  const { blog, start, press, value } = setUp(t);
  const changed = await press(await start(), "save_changes", { title: "  Hello again ", text: "Better.", summary: "", link: "" });
  assert.equal(value(changed, "title"), "Hello again");
  assert.equal(value(changed, "address"), "https://blog.example/hello-again");
  await press(changed, "publish");
  const [{ at, ...post }] = blog.posts();
  assert.deepEqual(post, { slug: "hello-again", title: "Hello again", text: "Better.", summary: "", link: "" });
});

test("a draft with mistakes says what to fix, and can't be published", async (t) => {
  const { engine, blog, start, press, value } = setUp(t);
  const run = await start({ title: "x".repeat(121), text: " ", summary: "y".repeat(201), link: "http://example.com" });
  assert.equal(value(run, "to_fix").split("\n").length, 4);
  assert.equal(engine.show(run.id, user).view.actions.find(({ name }) => name === "publish").blocked, true);
  await assert.rejects(press(run, "publish"), { code: "not_now" });
  assert.equal(value(await start({ title: "你好", text: "a" }), "address"), undefined);
  const fixed = await press(run, "save_changes", draft);
  assert.equal(value(fixed, "to_fix"), undefined);
  await press(fixed, "publish");
  assert.equal(blog.posts().length, 1);
});

test("a second post at the same address goes to a person", async (t) => {
  const { engine, blog, start, press } = setUp(t);
  await press(await start(), "publish");
  const stuck = await press(await start(), "publish");
  assert.equal(stuck.state, "needs_person");
  assert.match(engine.show(stuck.id, user).view.problem, /already/);
  assert.equal(blog.posts().length, 1);
});

test("a post can be marked as posted by hand, or dropped", async (t) => {
  const { blog, start, press, value } = setUp(t);
  const byHand = await press(await start(), "posted_by_hand", { posted_at: "https://example.com/mine" });
  assert.equal(byHand.state, "done");
  assert.equal(value(byHand, "address"), "https://example.com/mine");
  assert.equal((await press(await start(), "cancel")).state, "stopped");
  assert.deepEqual(blog.posts(), []);
});

test("addresses are made from titles", () => {
  assert.equal(slugOf("Crème brûlée, again!"), "creme-brulee-again");
  assert.equal(slugOf("../../etc/passwd"), "etc-passwd");
  assert.equal(slugOf("你好"), "");
  assert.ok(!slugOf(`${"a".repeat(79)} b`).endsWith("-"));
});
