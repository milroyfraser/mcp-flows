// The server over HTTP: who gets in, and that no request can stop it.

import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createHttp } from "../server/http.js";

const built = mkdtempSync(join(tmpdir(), "web-chat-built-"));
writeFileSync(join(built, "index.html"), "<!doctype html><title>Chat</title>");
writeFileSync(join(built, "secret.txt"), "not served");

// A chat that only writes down what it was asked.
const asked = { turns: [], cards: [] };
const chat = {
  async *turn(given) {
    asked.turns.push(given);
    yield { type: "RUN_STARTED", threadId: "t1", runId: "r1" };
    yield { type: "RUN_FINISHED", threadId: "t1", runId: "r1" };
  },
  fromCard: async (given) => (asked.cards.push(given), given.name === "explode" ? Promise.reject(new Error("boom")) : { structuredContent: { view: { run: "r1" } } }),
};
const problems = [];
let server;
let port;
before(async () => {
  server = createHttp({ chat, page: "<p>card</p>", built, onProblem: (problem) => problems.push(problem) });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  ({ port } = server.address());
});
after(() => (server.closeAllConnections(), server.close()));

// A request as it is, so the path and the Host can be anything.
const ask = ({ method = "GET", path = "/", host = `localhost:${port}`, type, body } = {}) =>
  new Promise((done, fail) => {
    const sent = request({ host: "127.0.0.1", port, method, path, headers: { Host: host, ...(type ? { "Content-Type": type } : {}) } }, async (response) => {
      let text = "";
      for await (const part of response.setEncoding("utf8")) text += part;
      done({ status: response.statusCode, text });
    });
    sent.on("error", fail);
    sent.end(body);
  });
const post = (path, body, more = {}) => ask({ method: "POST", path, type: "application/json", body: typeof body === "string" ? body : JSON.stringify(body), ...more });

test("it serves the page and the card's page", async () => {
  assert.deepEqual(await ask(), { status: 200, text: "<!doctype html><title>Chat</title>" });
  assert.deepEqual(await ask({ path: "/card.html" }), { status: 200, text: "<p>card</p>" });
  assert.equal((await ask({ host: `127.0.0.1:${port}` })).status, 200);
});

test("an address that is no address is refused, and the server goes on", async () => {
  for (const path of ["//", "//x:y:z", "/%", "/\\\\", "http://[", "/../../etc/passwd", "/..%2f..%2fpackage.json", "/secret.txt", "/nothing.js"]) {
    const { status } = await ask({ path });
    assert.ok(status === 400 || status === 404, `${path} gave ${status}`);
  }
  assert.equal((await post("//", {})).status, 400);
  assert.equal((await ask()).status, 200);
  assert.deepEqual(problems, [], "none of it was unexpected");
});

test("a request under another name is refused, whatever it asks for", async () => {
  for (const host of ["evil.example", `evil.example:${port}`, "localhost", `localhost:${port + 1}`, `localhost.evil.example:${port}`]) {
    assert.equal((await ask({ host })).status, 403, host);
    assert.equal((await post("/card", { name: "flows_press", arguments: {} }, { host })).status, 403, host);
    assert.equal((await post("/chat", { messages: [{ role: "user", content: "Hello" }] }, { host })).status, 403, host);
  }
  assert.deepEqual(asked, { turns: [], cards: [] }, "nothing reached the chat");
});

test("a POST has to be JSON, of a size, and to an address that is there", async () => {
  assert.equal((await ask({ method: "POST", path: "/card", type: "text/plain", body: "{}" })).status, 415);
  assert.equal((await ask({ method: "POST", path: "/card", body: "{}" })).status, 415);
  assert.equal((await post("/card", "{not json")).status, 400);
  assert.equal((await post("/card", "null")).status, 400);
  assert.equal((await post("/chat", "7")).status, 400);
  assert.equal((await post("/card", { name: "x".repeat(200_000) })).status, 413);
  assert.equal((await post("/elsewhere", {})).status, 404);
  assert.equal((await ask({ method: "DELETE" })).status, 405);
  assert.deepEqual(asked, { turns: [], cards: [] });
  assert.deepEqual(problems, []);
});

test("a turn streams back as one JSON object on each line", async () => {
  const { status, text } = await post("/chat", { threadId: "t0", messages: [{ role: "user", content: "Hello" }] });
  assert.equal(status, 200);
  assert.deepEqual(text.trim().split("\n").map((line) => JSON.parse(line).type), ["RUN_STARTED", "RUN_FINISHED"]);
  assert.equal(asked.turns[0].threadId, "t0");
  assert.equal(asked.turns[0].text, "Hello");
});

test("a chat body of the wrong shape is still a turn, with no words", async () => {
  for (const body of [{}, { messages: "no" }, { messages: [null, 7] }, { messages: [{ role: "user", content: { a: 1 } }] }]) assert.equal((await post("/chat", body)).status, 200);
});

test("a card's call is passed on, and its answer comes back", async () => {
  const { status, text } = await post("/card", { threadId: "t1", name: "flows_open", arguments: { run: "r1" } });
  assert.equal(status, 200);
  assert.deepEqual(JSON.parse(text), { structuredContent: { view: { run: "r1" } } });
  assert.deepEqual(asked.cards.at(-1), { threadId: "t1", name: "flows_open", input: { run: "r1" } });
});

test("something unexpected is a plain 500, and the server goes on", async () => {
  const { status, text } = await post("/card", { name: "explode" });
  assert.deepEqual({ status, text }, { status: 500, text: "Something went wrong." });
  assert.equal(problems.length, 1);
  assert.equal((await ask()).status, 200);
});
