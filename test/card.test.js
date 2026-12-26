// The card's buttons, tried without a browser. The card's own script runs against a small
// stand-in for a page, which has only the parts of a browser that the card uses. What a
// browser does by itself, such as sending a click when a button is let go, a test does by hand.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readCard } from "../src/card.js";
import { createEngine, createMcp, loadFlow, openStore } from "../src/index.js";
import { CODE } from "../src/mcp.js";

const refund = await loadFlow(`${import.meta.dirname}/fixtures/refund`);
const user = { id: "ana", roles: ["clerk", "manager", "operator"] };
const script = /<script>\n([\s\S]*)<\/script>/.exec(readCard())[1];
// How long the card wants a button held, in milliseconds.
const HOLD = Number(/const HOLD = (\d+);/.exec(script)[1]);
// How long a button that was pressed once stays ready.
const READY = Number(/const READY = (\d+);/.exec(script)[1]);

// It has no focus: a test sends `blur` itself when the person moves on.
class Element {
  constructor(page, tag) {
    Object.assign(this, { page, tag, parent: null, children: [], listeners: {}, attributes: {}, classes: new Set(), text: "", disabled: false, hidden: false });
  }
  get className() {
    return [...this.classes].join(" ");
  }
  set className(names) {
    this.classes = new Set(names.split(" ").filter(Boolean));
  }
  get classList() {
    return { add: (name) => this.classes.add(name), remove: (name) => this.classes.delete(name) };
  }
  get textContent() {
    return this.children.length ? this.children.map((child) => child.textContent).join("") : this.text;
  }
  set textContent(text) {
    this.replaceChildren();
    this.text = text;
  }
  get isConnected() {
    return this === this.page.root || Boolean(this.parent?.isConnected);
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
    if (name === "disabled") this.disabled = true;
  }
  addEventListener(type, work) {
    (this.listeners[type] ??= []).push(work);
  }
  append(...children) {
    for (const child of children) this.children.push(Object.assign(child, { parent: this }));
  }
  replaceChildren(...children) {
    for (const child of this.children) child.parent = null;
    Object.assign(this, { children: [], text: "" });
    this.append(...children);
  }
  focus() {}
  send(type, more = {}) {
    for (const work of this.listeners[type] ?? []) work({ type, target: this, preventDefault() {}, ...more });
  }
  find(fits) {
    if (fits(this)) return this;
    for (const child of this.children) {
      const found = child.find(fits);
      if (found) return found;
    }
    return null;
  }
}

// The card's clock, which only moves when a test says so.
function clock() {
  let now = 0;
  let last = 0;
  const waits = new Map();
  return {
    setTimeout: (work, wait) => (waits.set(++last, { at: now + wait, work }), last),
    clearTimeout: (id) => waits.delete(id),
    performance: { now: () => now },
    pass(time) {
      now += time;
      for (const [id, { at, work }] of [...waits]) if (at <= now && waits.delete(id)) work();
    },
  };
}

// Opens the card as a client does: answers its hello, gives it the first result, and passes
// each tool call on to `answer`, which plays the server. With no answer, the call stays open.
async function open(first, answer) {
  const page = {};
  page.root = new Element(page, "main");
  const time = clock();
  let hear = null;
  let busy = 0;
  const tell = (message) => hear({ source: window.parent, data: { jsonrpc: "2.0", ...message } });
  const window = {
    addEventListener: (_, work) => (hear = work),
    parent: {
      postMessage({ id, method, params }) {
        if (method === "ui/initialize") return queueMicrotask(() => tell({ id, result: { hostCapabilities: {} } }));
        const reply = method === "tools/call" && answer(params);
        if (reply) (busy++, reply.then((result) => tell({ id, result })).finally(() => busy--));
      },
    },
  };
  const document = { getElementById: () => page.root, createElement: (tag) => new Element(page, tag), documentElement: { style: { setProperty() {} }, getBoundingClientRect: () => ({ width: 0, height: 0 }) } };
  new Function("document", "window", "ResizeObserver", "setTimeout", "clearTimeout", "performance", script)(document, window, class { observe() {} }, time.setTimeout, time.clearTimeout, time.performance);
  const idle = async () => {
    do await new Promise((done) => setImmediate(done));
    while (busy);
  };
  await idle();
  tell({ method: "ui/notifications/tool-result", params: first });
  await idle();
  return {
    time,
    tell,
    idle,
    button: (label) => page.root.find((one) => one.tag === "button" && one.textContent === label),
    note: () => page.root.find((one) => one.classes.has("note") && !one.hidden)?.textContent,
    title: () => page.root.find((one) => one.tag === "h1").textContent,
  };
}

// What a browser sends when a button is pressed with a mouse or a finger for a while and let
// go. When the card was drawn again meanwhile, the button isn't there to get the rest, and one
// that is switched off gets no click.
function press(card, label, time = 100) {
  const button = card.button(label);
  button.send("pointerdown", { button: 0 });
  card.time.pass(time);
  if (!button.isConnected) return;
  button.send("pointerup", { button: 0 });
  if (!button.disabled) button.send("click");
}

// A refund that waits for approval, on the real server. "Approve" and "Later" can't be undone.
async function setUp() {
  const paid = [];
  const connections = { database: { find: () => ({ known: true }) }, payments: { refund: (input) => (paid.push(input), { refund_id: "r-1" }) } };
  const engine = createEngine({ store: openStore({ environment: "sandbox" }), flows: [refund], environment: { name: "sandbox", connections } });
  const mcp = createMcp({ engine, page: "<p>card</p>", userOf: () => user });
  const call = async (params) => {
    const response = await mcp.fetch(new Request("http://localhost/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }) }));
    const text = await response.text();
    return JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text).result;
  };
  const first = await call({ name: "start_test_refund", arguments: { order_id: "o-1", amount: { cents: 9000, currency: "EUR" } } });
  return { paid, first, card: await open(first, call) };
}

test("on the card, a step that can't be undone needs a hold, and letting go early sends nothing", async () => {
  const { paid, card } = await setUp();
  press(card, "Approve", HOLD - 1);
  card.time.pass(HOLD);
  await card.idle();
  assert.deepEqual(paid, []);

  press(card, "Approve", HOLD);
  await card.idle();
  assert.equal(paid.length, 1);
  assert.equal(card.title(), "Refunded");
});

test("the space bar or Enter, held down, is a hold too", async () => {
  const { paid, card } = await setUp();
  card.button("Approve").send("keydown", { key: " " });
  card.time.pass(HOLD);
  await card.idle();
  assert.equal(paid.length, 1);
});

test("a hold doesn't count on a button that was replaced, with another mouse button, or with another key", async () => {
  const { paid, first, card } = await setUp();
  // A client can give the card its result again, and the card then draws itself again.
  const before = card.button("Approve");
  before.send("pointerdown", { button: 0 });
  card.time.pass(HOLD / 2);
  card.tell({ method: "ui/notifications/tool-result", params: first });
  await card.idle();
  assert.notEqual(card.button("Approve"), before);
  card.button("Approve").send("pointerup", { button: 0 });
  card.time.pass(HOLD);

  card.button("Approve").send("pointerdown", { button: 2 });
  card.time.pass(HOLD);
  card.button("Approve").send("keydown", { key: "Tab" });
  card.time.pass(HOLD);
  await card.idle();
  assert.deepEqual(paid, []);
});

test("someone who can't hold a button presses it twice, and the card says so", async () => {
  const { paid, card } = await setUp();
  assert.equal(card.note(), `"Approve" and "Later" can't be undone. Press and hold, or press twice.`);
  // A screen reader, voice control and switch access send a click and nothing else.
  card.button("Approve").send("click");
  assert.equal(card.note(), `Press "Approve" again to confirm.`);
  assert.deepEqual(paid, []);

  card.time.pass(HOLD);
  card.button("Approve").send("click");
  await card.idle();
  assert.equal(paid.length, 1);
});

test("a button doesn't stay ready for long", async () => {
  const { paid, card } = await setUp();
  press(card, "Approve");
  card.time.pass(READY - 1);
  assert.equal(card.note(), `Press "Approve" again to confirm.`);
  card.time.pass(1);
  assert.match(card.note(), /can't be undone/);

  press(card, "Approve");
  assert.equal(card.note(), `Press "Approve" again to confirm.`);
  await card.idle();
  assert.deepEqual(paid, []);
});

test("a double click is one press, and only the button that was pressed last waits for a second one", async () => {
  const { paid, card } = await setUp();
  press(card, "Approve");
  press(card, "Approve");
  assert.equal(card.note(), `Press "Approve" again to confirm.`);

  // Moving on, with the Tab key or a click somewhere else, takes the button out of focus.
  card.button("Approve").send("blur");
  assert.match(card.note(), /can't be undone/);
  card.time.pass(HOLD);
  press(card, "Approve");

  card.time.pass(HOLD);
  press(card, "Later");
  assert.equal(card.note(), `Press "Later" again to confirm.`);
  card.time.pass(HOLD);
  press(card, "Approve");
  assert.equal(card.note(), `Press "Approve" again to confirm.`);
  await card.idle();
  assert.deepEqual(paid, []);

  card.time.pass(HOLD);
  press(card, "Approve");
  await card.idle();
  assert.equal(paid.length, 1);
});

test("a choice that can't be undone is pressed the same way", async () => {
  const view = { run: "r-1", step: 1, flow: "Close an account", state: "pay_out", title: "How is the rest paid out?", status: "waiting", fields: [], problem: null };
  view.actions = [{ name: "pay_out", label: "Pay out", fields: [{ name: "way", label: "Way", type: ["Bank", "Voucher"] }], final: true, blocked: false }];
  const sent = [];
  const card = await open({ content: [], structuredContent: { view }, _meta: { [CODE]: "code-1" } }, ({ name, arguments: input }) => void (name === "flows_press" && sent.push(input)));
  assert.equal(card.note(), `"Pay out" can't be undone. Press and hold, or press twice.`);

  press(card, "Bank");
  assert.equal(card.note(), `Press "Bank" again to confirm.`);
  card.time.pass(HOLD);
  press(card, "Voucher");
  assert.deepEqual(sent, []);

  card.time.pass(HOLD);
  press(card, "Voucher");
  assert.deepEqual(sent, [{ run: "r-1", step: 1, action: "pay_out", data: { way: "Voucher" }, code: "code-1" }]);
});
