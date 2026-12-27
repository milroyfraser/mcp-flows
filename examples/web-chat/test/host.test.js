// The page as the client of a view: what goes into the frame, and what stays out of the page.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createHost } from "../web/host.js";

const CODE = "mcp-flows/code";
const VIEW = { run: "r1", step: 1, title: "What should be refunded?" };
const WITH_CODE = { content: [{ type: "text", text: "Ask for a refund" }], structuredContent: { view: VIEW }, _meta: { [CODE]: "secret-code" } };

// A host with everything it's given written down.
function made({ call = async () => WITH_CODE } = {}) {
  const seen = { frame: [], calls: [], sizes: [], links: [] };
  const host = createHost({ send: (message) => seen.frame.push(message), call: (name, input) => (seen.calls.push({ name, input }), call(name, input)), resize: (height) => seen.sizes.push(height), open: (url) => seen.links.push(url) });
  return { host, seen };
}
const say = (host, message) => host.handle({ jsonrpc: "2.0", ...message });

test("it answers the view's hello, and then draws the view without a code", async () => {
  const { host, seen } = made();
  host.show(VIEW);
  assert.deepEqual(seen.frame, [], "nothing is sent before the view is ready");
  await say(host, { id: 1, method: "ui/initialize", params: {} });
  assert.equal(seen.frame[0].id, 1);
  assert.equal(seen.frame[0].result.protocolVersion, "2026-01-26");
  assert.deepEqual(seen.frame[0].result.hostCapabilities, {});
  await say(host, { method: "ui/notifications/initialized" });
  assert.deepEqual(seen.frame[1], { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { structuredContent: { view: VIEW } } });
});

test("a newer view from the chat is drawn again", async () => {
  const { host, seen } = made();
  await say(host, { method: "ui/notifications/initialized" });
  host.show({ ...VIEW, draft: { action: "send" } });
  assert.deepEqual(seen.frame.at(-1).params, { structuredContent: { view: { ...VIEW, draft: { action: "send" } } } });
});

test("the view's own call goes to the server, and the answer goes into the frame whole", async () => {
  const { host, seen } = made();
  await say(host, { id: 7, method: "tools/call", params: { name: "flows_open", arguments: { run: "r1" } } });
  assert.deepEqual(seen.calls, [{ name: "flows_open", input: { run: "r1" } }]);
  assert.deepEqual(seen.frame, [{ jsonrpc: "2.0", id: 7, result: WITH_CODE }]);
});

test("the code goes nowhere but the frame", async () => {
  const { host, seen } = made();
  host.show(VIEW);
  await say(host, { id: 1, method: "ui/initialize" });
  await say(host, { method: "ui/notifications/initialized" });
  await say(host, { id: 2, method: "tools/call", params: { name: "flows_open", arguments: { run: "r1" } } });
  await say(host, { id: 3, method: "tools/call", params: { name: "flows_press", arguments: { run: "r1", step: 1, action: "send", code: "secret-code" } } });
  await say(host, { method: "ui/notifications/size-changed", params: { height: 300 } });
  // The page gets a height, and what it passes on to the server is what the view itself sent.
  assert.doesNotMatch(JSON.stringify([seen.sizes, seen.links]), /secret-code/);
  assert.deepEqual(seen.sizes, [300]);
  const withCode = seen.frame.filter((message) => JSON.stringify(message).includes("secret-code"));
  assert.deepEqual(withCode.map(({ id }) => id), [2, 3], "only the answers to the view's own calls hold it");
  // It offers no way to hand the view's words to the model from the page.
  assert.equal(seen.frame[0].result.hostCapabilities.updateModelContext, undefined);
});

test("a view can't call another tool", async () => {
  const { host, seen } = made();
  await say(host, { id: 4, method: "tools/call", params: { name: "flows_propose", arguments: {} } });
  assert.deepEqual(seen.calls, []);
  assert.equal(seen.frame[0].error.code, -32601);
});

test("a server that doesn't answer is an error for the view", async () => {
  const { host, seen } = made({ call: async () => Promise.reject(new Error("offline")) });
  await say(host, { id: 5, method: "tools/call", params: { name: "flows_open", arguments: { run: "r1" } } });
  assert.deepEqual(seen.frame, [{ jsonrpc: "2.0", id: 5, error: { code: -32000, message: "The server didn't answer." } }]);
});

test("only a web link is opened", async () => {
  const { host, seen } = made();
  await say(host, { id: 1, method: "ui/open-link", params: { url: "javascript:alert(1)" } });
  await say(host, { id: 2, method: "ui/open-link", params: { url: "https://example.com/post" } });
  assert.deepEqual(seen.links, ["https://example.com/post"]);
});

test("what isn't a message of the view is ignored", async () => {
  const { host, seen } = made();
  await host.handle("hello");
  await host.handle({ jsonrpc: "2.0", id: 1, result: {} });
  await say(host, { id: 9, method: "something/new" });
  assert.deepEqual(seen.frame, [{ jsonrpc: "2.0", id: 9, result: {} }]);
});
