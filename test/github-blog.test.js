import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CODE } from "../src/mcp.js";
import { saidBy, signIn } from "./tools/sign-in.js";
import { githubBlog } from "../connections/github-blog.js";

const post = { slug: "hello", title: 'She said "hi": a story', summary: "", text: "First.\n\n---\n\nLast.", link: "https://example.com" };

// A pretend GitHub that holds files, and keeps what it was asked.
async function setUp(t, { files = [], answers = {} } = {}) {
  const asked = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    asked.push({ method: request.method, url: request.url, token: request.headers.authorization, body: body && JSON.parse(body) });
    const status = answers[request.method] ?? (request.method === "PUT" ? 201 : 200);
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(request.method === "GET" ? files.map((name) => ({ name })) : { message: "secret-token" }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => (server.close(), server.closeAllConnections()));
  const api = `http://127.0.0.1:${server.address().port}`;
  const blog = githubBlog({ repository: "someone/blog", token: "secret-token", site: "https://blog.example", api, now: () => new Date("2026-12-20T23:00:00Z") });
  return { blog, asked, api };
}

test("a post becomes one new file", async (t) => {
  const { blog, asked } = await setUp(t, { files: ["2026-12-01-hello-again.md"] });
  assert.deepEqual(await blog.publish(post), { address: "https://blog.example/hello" });
  assert.deepEqual(asked.map(({ method, url }) => `${method} ${url}`), ["GET /repos/someone/blog/contents/posts?ref=main", "PUT /repos/someone/blog/contents/posts/2026-12-20-hello.md"]);
  const { body, token } = asked[1];
  assert.equal(token, "Bearer secret-token");
  assert.deepEqual([body.branch, body.sha], ["main", undefined]);
  assert.equal(Buffer.from(body.content, "base64").toString(), '---\ntitle: "She said \\"hi\\": a story"\nlink: "https://example.com"\n---\nFirst.\n\n---\n\nLast.\n');
});

test("an address that's taken gets no second post, whatever its day", async (t) => {
  const { blog, asked } = await setUp(t, { files: ["2026-11-01-hello.md"] });
  await assert.rejects(blog.publish(post), /already/);
  for (const slug of ["index", "404", "../hello", "Hello", ""]) await assert.rejects(blog.publish({ ...post, slug }), /can't be at/);
  assert.equal(asked.length, 1);
});

test("the first post works in an empty repository, and a refusal says why without the token", async (t) => {
  assert.ok(await (await setUp(t, { answers: { GET: 404 } })).blog.publish(post));
  for (const [method, status] of [["GET", 401], ["PUT", 422]]) {
    const { blog } = await setUp(t, { answers: { [method]: status } });
    await assert.rejects(blog.publish(post), (error) => error.message.includes(status) && !error.message.includes("secret"));
  }
  assert.throws(() => githubBlog({ repository: "someone/blog", site: "https://blog.example" }), /token/);
});

test("live runs only what was published, and posts to the real blog's repository", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const { asked, api } = await setUp(t);
  const root = join(import.meta.dirname, "..");
  const { FLOWS_SECRET, FLOWS_BLOG_TOKEN, FLOWS_LONGEST_WAIT, ...rest } = process.env;
  const env = { ...rest, FLOWS_ENVIRONMENT: "live", FLOWS_PORT: "0", FLOWS_DATA: folder, FLOWS_BLOG_REPOSITORY: "someone/blog", FLOWS_BLOG_SITE: "https://blog.example", FLOWS_GITHUB_API: api };
  const token = { FLOWS_BLOG_TOKEN: "secret-token" };
  const start = (more) => spawn(process.execPath, [join(root, "src/start.js")], { env: { ...env, ...more }, stdio: ["ignore", "pipe", "pipe"] });
  const stopsWith = async (more, words) => {
    const child = start(more);
    let said = "";
    child.stderr.on("data", (part) => (said += part));
    assert.equal(await new Promise((done) => child.on("exit", done)), 1);
    assert.match(said, words);
    assert.ok(!said.includes("secret-token"));
  };
  await stopsWith(token, /Nothing is published yet/);
  const published = spawnSync(process.execPath, [join(root, "src/go-live.js"), join(root, "flows/publish-post")], { env, encoding: "utf8" });
  assert.equal(published.status, 0, published.stderr);
  await stopsWith({}, /needs the connection blog, which live doesn't have/);
  await stopsWith({ ...token, FLOWS_BLOG_SITE: "" }, /needs a repository, a token and its address/);
  await stopsWith({ ...token, FLOWS_ENVIRONMENT: "real" }, /sandbox or live/);
  await stopsWith({ ...token, FLOWS_LONGEST_WAIT: "10s" }, /only for the sandbox/);
  // Node would name such a token in its error, and the run's problem would show it.
  await stopsWith({ FLOWS_BLOG_TOKEN: "secret-token\nmore" }, /a token can't have/);
  // A flow with no real service yet can't be published, or live could never start again.
  const refused = spawnSync(process.execPath, [join(root, "src/go-live.js"), join(root, "flows/sign-up")], { env, encoding: "utf8" });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /needs payments and crm, and there's no real service for that yet/);

  const child = start(token);
  const ended = new Promise((done) => child.on("exit", done));
  try {
    const { words, base, key } = await saidBy(child, /What a run does here is real\.\n/);
    assert.ok(!words.includes("events/"));
    const { access_token: signedIn } = await signIn(base, key);
    const send = async (name, input) => {
      const response = await fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${signedIn}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } }) });
      const text = await response.text();
      return JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text).result;
    };
    const first = await send("start_post_publish", { title: "Hello", text: "Hi." });
    const { run, step, fields } = first.structuredContent.view;
    assert.equal(fields.find(({ name }) => name === "address").value, "https://blog.example/hello");
    assert.equal(asked.length, 0);
    const done = await send("flows_press", { run, step, action: "publish", code: first._meta[CODE] });
    assert.equal(done.structuredContent.view.state, "done");
    assert.deepEqual(asked.map(({ method }) => method), ["GET", "PUT"]);
    assert.match(asked[1].url, /^\/repos\/someone\/blog\/contents\/posts\/\d{4}-\d\d-\d\d-hello\.md$/);
  } finally {
    child.kill("SIGTERM");
    assert.equal(await ended, 0);
  }
});
