// The web page as the client of its view, tried without a browser. The page's own script runs
// against a small stand-in for a page, and the test plays the server and the view's frame.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readPage } from "../src/web.js";

const script = /<script>\n([\s\S]*)<\/script>/.exec(readPage())[1];

class Element {
  constructor(tag) {
    Object.assign(this, { tag, children: [], attributes: {}, style: {}, className: "", text: "", hidden: false });
    // A frame's window keeps what the page posts into it.
    if (tag === "iframe") this.contentWindow = { got: [], postMessage: (message) => this.contentWindow.got.push(message) };
  }
  get textContent() {
    return this.children.length ? this.children.map((child) => (typeof child === "string" ? child : child.textContent)).join("") : this.text;
  }
  set textContent(text) {
    Object.assign(this, { children: [], text });
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  append(...children) {
    this.children.push(...children);
  }
  replaceChildren(...children) {
    Object.assign(this, { children, text: "" });
  }
  find(fits) {
    if (fits(this)) return this;
    for (const child of this.children) {
      const found = typeof child === "string" ? null : child.find(fits);
      if (found) return found;
    }
    return null;
  }
}

const stepOf = (step, more = {}) => ({ run: "r-1", step, flow: "Refund", state: "review", title: "Approve the refund", status: "waiting", group: "for_you", fields: [], actions: [], ...more });

// Opens the page at a run. `server` holds what the server says about the run now, and can be
// changed. Gives the frame's side: what it got, and a way to call a tool as the view does.
async function open(server) {
  const root = new Element("main");
  const listeners = {};
  let poll = null;
  const fetched = [];
  const idle = () => new Promise((done) => setImmediate(done));
  const fetch = async (path, options = {}) => {
    fetched.push(`${options.method ?? "GET"} ${path}`);
    if (path === "/flows/view") return { text: async () => "<p>view</p>" };
    const answer = options.method === "POST" ? server.press(JSON.parse(options.body)) : server.now();
    return { ok: answer.status === undefined, status: answer.status ?? 200, json: async () => answer };
  };
  const window = { addEventListener: (type, work) => (listeners[type] = work), history: { replaceState() {} }, open() {} };
  const document = { hidden: false, getElementById: () => root, createElement: (tag) => new Element(tag) };
  const location = { pathname: "/flows", hash: "#run/r-1", reload() {}, replace() {} };
  new Function("document", "window", "location", "fetch", "setInterval", script)(document, window, location, fetch, (work) => (poll = work));
  await idle();
  const frame = root.find((one) => one.tag === "iframe");
  const got = frame.contentWindow.got;
  const say = async (message) => {
    await listeners.message({ source: frame.contentWindow, data: { jsonrpc: "2.0", ...message } });
    await idle();
  };
  await say({ id: 1, method: "ui/initialize" });
  const hello = got.find(({ id }) => id === 1).result;
  await say({ method: "ui/notifications/initialized" });
  let last = 1;
  return {
    got,
    hello,
    fetched,
    // The steps the page gave the view as new results, by their number.
    given: () => got.filter(({ method }) => method === "ui/notifications/tool-result").map(({ params }) => params.structuredContent.view?.step ?? params.structuredContent.refused),
    call: (name, input = {}) => say({ id: ++last, method: "tools/call", params: { name, arguments: input } }),
    answer: () => got.findLast(({ id }) => id === last).result,
    poll: async () => (poll(), await idle()),
  };
}

test("the page gives its view the newer step when the view's own check finds that the run moved", async () => {
  const server = { now: () => ({ view: stepOf(1), code: "c-1", history: [] }) };
  const page = await open(server);
  assert.deepEqual(page.given(), [1]);

  // The view checks, and the run is where the view thinks it is: nothing more is given.
  await page.call("flows_open", { run: "r-1" });
  assert.equal(page.answer().structuredContent.view.step, 1);
  assert.deepEqual(page.given(), [1]);

  // Someone else moves the run. The view's own check hears of it before the page's clock does.
  // The view gets its answer, and then the newer step as a new result, so it doesn't stay moved
  // on a page that has nobody to ask for the run.
  server.now = () => ({ view: stepOf(2, { title: "Check the receipt" }), code: "c-2", history: [] });
  await page.call("flows_open", { run: "r-1" });
  assert.equal(page.answer().structuredContent.view.step, 2);
  assert.deepEqual(page.given(), [1, 2]);
  const newer = page.got.at(-1);
  assert.equal(newer.method, "ui/notifications/tool-result");
  assert.deepEqual(newer.params._meta, { "mcp-flows/code": "c-2" });

  // The page's clock then has nothing new to give, and neither has the view's next check.
  await page.poll();
  await page.call("flows_open", { run: "r-1" });
  assert.deepEqual(page.given(), [1, 2]);
});

test("the page gives the newer step after a refused press, and none after a press that worked", async () => {
  const server = { now: () => ({ view: stepOf(1), code: "c-1", history: [] }) };
  const page = await open(server);

  // A press that works: the view follows it by itself.
  server.press = () => ({ view: stepOf(2), code: "c-2", history: [] });
  await page.call("flows_press", { step: 1, action: "approve", code: "c-1" });
  assert.equal(page.answer().structuredContent.view.step, 2);
  assert.deepEqual(page.given(), [1]);
  server.now = () => ({ view: stepOf(2), code: "c-2", history: [] });
  await page.poll();
  assert.deepEqual(page.given(), [1]);

  // A press on a step the run has left is refused. The view then checks, and gets the newer step.
  server.press = () => ({ status: 409, refused: "outdated_view", message: "This view is from an earlier step. Open the run again." });
  server.now = () => ({ view: stepOf(3), code: "c-3", history: [] });
  await page.call("flows_press", { step: 2, action: "approve", code: "c-2" });
  assert.equal(page.answer().structuredContent.refused, "outdated_view");
  assert.deepEqual(page.given(), [1]);
  await page.call("flows_open", { run: "r-1" });
  assert.deepEqual(page.given(), [1, 3]);
});

test("the page's clock still gives the newer step when the run moves and the view asks nothing", async () => {
  const server = { now: () => ({ view: stepOf(1), code: "c-1", history: [] }) };
  const page = await open(server);
  server.now = () => ({ view: stepOf(2), code: "c-2", history: [] });
  await page.poll();
  assert.deepEqual(page.given(), [1, 2]);
  await page.poll();
  assert.deepEqual(page.given(), [1, 2]);
});

test("the page tells its view that it has no chat", async () => {
  const page = await open({ now: () => ({ view: stepOf(1), code: "c-1", history: [] }) });
  assert.equal(page.hello.hostContext["mcp-flows/chat"], false);
});
