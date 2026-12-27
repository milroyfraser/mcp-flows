// The card's buttons, tried without a browser. The card's own script runs against a small
// stand-in for a page, which has only the parts of a browser that the card uses. What a
// browser does by itself, such as sending a click when a button is let go, a test does by hand.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readCard } from "../src/card.js";
import { createEngine, createMcp, loadFlow, openStore } from "../src/index.js";
import { CODE } from "../src/mcp.js";

const refund = await loadFlow(`${import.meta.dirname}/fixtures/refund`);
const user = { id: "ana", permissions: ["refunds:request", "refunds:approve", "refunds:support"] };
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
  all(fits) {
    return [...(fits(this) ? [this] : []), ...this.children.flatMap((child) => child.all(fits))];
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
  const said = [];
  const tell = (message) => hear({ source: window.parent, data: { jsonrpc: "2.0", ...message } });
  const window = {
    addEventListener: (_, work) => (hear = work),
    parent: {
      postMessage({ id, method, params }) {
        if (method === "ui/initialize") return queueMicrotask(() => tell({ id, result: { hostCapabilities: {} } }));
        // What the card says to the model and in the chat is kept, and answered at once.
        if (method === "ui/update-model-context" || method === "ui/message") return void (said.push([method, params]), queueMicrotask(() => tell({ id, result: {} })));
        const reply = method === "tools/call" && answer(params);
        if (reply) (busy++, reply.then((result) => tell({ id, result }), () => tell({ id, error: { code: -32000, message: "The server didn't answer." } })).finally(() => busy--));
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
    said,
    tell,
    idle,
    button: (label) => page.root.find((one) => one.tag === "button" && one.textContent === label),
    note: () => page.root.find((one) => one.classes.has("note") && !one.classes.has("ask") && !one.hidden)?.textContent,
    asks: () => page.root.all((one) => one.classes.has("ask")).map((one) => one.textContent),
    text: () => page.root.textContent,
    typed: () => page.root.all((one) => ["input", "textarea", "select"].includes(one.tag)).length,
    title: () => page.root.find((one) => one.tag === "h1").textContent,
    alert: () => page.root.find((one) => one.classes.has("alert"))?.textContent,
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
  return { paid, first, call, card: await open(first, call) };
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
  const result = { content: [], structuredContent: { view }, _meta: { [CODE]: "code-1" } };
  const card = await open(result, ({ name, arguments: input }) => (name === "flows_open" ? Promise.resolve(result) : void (name === "flows_press" && sent.push(input))));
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

// A card made by hand: what it shows, what can be done, what was proposed, and what the presses sent.
async function shown(fields, actions, draft = null) {
  const view = { run: "r-1", step: 1, flow: "Write a post", state: "check", title: "Ready?", status: "waiting", fields, problem: null, actions, draft };
  const sent = [];
  const result = { content: [], structuredContent: { view } };
  // The server says the run is where the card thinks it is. A press is only kept.
  const card = await open(result, ({ name, arguments: input }) => (name === "flows_open" ? Promise.resolve(result) : void (name === "flows_press" && sent.push(input))));
  return { card, sent };
}

test("a card has no boxes: a choice that needs values gets them from the chat", async () => {
  const fields = [{ name: "title", label: "Title", type: "string", value: "Hello" }, { name: "to_fix", label: "To fix", type: "text?" }];
  const change = { name: "change", label: "Save changes", fields: [{ name: "title", label: "Title", type: "string" }], final: false, blocked: false };
  const actions = [change, { name: "publish", label: "Publish", fields: [], final: false, blocked: false }];
  const before = await shown(fields, actions);
  assert.equal(before.card.typed(), 0);
  assert.equal(before.card.button("Edit"), null);
  assert.equal(before.card.button("Save changes").disabled, true);
  assert.deepEqual(before.card.asks(), [`"Save changes" needs: Title. Tell the assistant.`]);
  press(before.card, "Save changes");
  assert.deepEqual(before.sent, []);

  // The AI client proposed a value. The card shows it under the choice, and the press sends it.
  const { card, sent } = await shown(fields, actions, { action: "change", fields: [{ name: "title", label: "Title", type: "string", value: "Hello there" }] });
  assert.equal(card.typed(), 0);
  assert.match(card.text(), /Save changes, with:TitleHello there/);
  assert.deepEqual(card.asks(), []);
  press(card, "Save changes");
  assert.deepEqual(sent.map(({ action, data }) => ({ action, data })), [{ action: "change", data: { title: "Hello there" } }]);
});

test("values proposed through the real server show on the card, and the press sends them", async () => {
  const { card, first, call } = await setUp();
  const { run, step } = first.structuredContent.view;
  // The model is told how each value is written. "70 euros" is not 70.
  assert.match(first.content[0].text, /change: Change \(needs amount: money, as \{ "cents": 7000, "currency": "EUR" \} for 70 euros, which you pass with flows_propose\)/);
  assert.deepEqual(card.asks(), [`"Reject" needs: Reason. Tell the assistant.`, `"Change" needs: Amount. Tell the assistant.`]);
  const proposed = await call({ name: "flows_propose", arguments: { run, step, action: "change", data: { amount: { cents: 8000, currency: "EUR" } } } });
  assert.match(proposed.content[0].text, /Proposed for change: \{"amount":\{"cents":8000,"currency":"EUR"\}\}/);
  // A client draws a new card for that result.
  const next = await open(proposed, call);
  assert.match(next.text(), /Change, with:Amount80\.00 EUR/);
  assert.deepEqual(next.asks(), [`"Reject" needs: Reason. Tell the assistant.`]);
  press(next, "Change");
  await next.idle();
  assert.match(next.text(), /Amount80\.00 EUR/);
  assert.doesNotMatch(next.text(), /Change, with:/);
});

test("an empty proposed value is shown, a choice with only optional fields needs nothing, and a proposed tile gets a tick", async () => {
  const save = { name: "save", label: "Save", fields: [{ name: "title", label: "Title", type: "string" }, { name: "summary", label: "Summary", type: "string" }], final: false, blocked: false };
  const note = { name: "approve", label: "Approve", fields: [{ name: "note", label: "Note", type: "text?" }], final: false, blocked: false };
  const { card, sent } = await shown([], [save, note], { action: "save", fields: [{ name: "title", label: "Title", type: "string", value: "New" }, { name: "summary", label: "Summary", type: "string", value: "" }] });
  assert.match(card.text(), /Save, with:TitleNewSummary\(empty\)/);
  assert.equal(card.button("Approve").disabled, false);
  assert.deepEqual(card.asks(), []);
  press(card, "Approve");
  assert.deepEqual(sent.map(({ action }) => action), ["approve"]);

  const plan = { name: "choose", label: "Choose", fields: [{ name: "plan", label: "Plan", type: ["a", "b", "c"] }], final: false, blocked: false };
  const tiles = await shown([], [plan], { action: "choose", fields: [{ name: "plan", label: "Plan", type: ["a", "b", "c"], value: "b" }] });
  assert.deepEqual(["a", "b", "c"].map((word) => tiles.card.button(word).classes.has("proposed")), [false, true, false]);
  press(tiles.card, "c");
  assert.deepEqual(tiles.sent.map(({ data }) => data), [{ plan: "c" }]);
});

test("a part of what a choice needs is shown, and the button waits for the rest", async () => {
  const fields = [{ name: "order_id", label: "Order", type: "string" }, { name: "amount", label: "Amount", type: "money" }, { name: "reason", label: "Why", type: "text" }];
  const send = { name: "send", label: "Ask for this refund", fields, final: false, blocked: false };
  const { card, sent } = await shown([], [send], { action: "send", fields: [{ ...fields[0], value: "1004" }], missing: [{ name: "amount", label: "Amount" }, { name: "reason", label: "Why" }] });
  assert.match(card.text(), /Ask for this refund, with:Order1004/);
  assert.equal(card.button("Ask for this refund").disabled, true);
  assert.deepEqual(card.asks(), [`"Ask for this refund" still needs: Amount, Why. Tell the assistant.`]);
  press(card, "Ask for this refund");
  assert.deepEqual(sent, []);
});

test("someone the run doesn't wait for reads who it waits for, in plain words", async () => {
  const view = { run: "r-1", step: 1, flow: "Refund", state: "review", title: "Approve the refund", status: "waiting", group: "started", waits_for: ["refunds:approve", "refunds:reject"], waits_for_words: ["approve a refund", "say no to a refund"], fields: [], problem: null, actions: [], draft: null };
  const result = { content: [], structuredContent: { view } };
  const card = await open(result, ({ name }) => (name === "flows_open" ? Promise.resolve(result) : undefined));
  assert.match(card.text(), /Waiting for someone who may approve a refund or say no to a refund\./);
  assert.doesNotMatch(card.text(), /refunds:approve/);
  // The person it waits for isn't told that.
  const theirs = { content: [], structuredContent: { view: { ...view, group: "for_you" } } };
  assert.doesNotMatch((await open(theirs, ({ name }) => (name === "flows_open" ? Promise.resolve(theirs) : undefined))).text(), /Waiting for/);
});

test("a button that is switched off says why", async () => {
  const actions = [{ name: "approve", label: "Approve", fields: [], final: false, blocked: true }, { name: "reject", label: "Reject", fields: [], final: false, blocked: false }];
  const { card, sent } = await shown([], actions);
  assert.equal(card.button("Approve").disabled, true);
  assert.equal(card.button("Approve").title, "Not possible as things stand.");
  assert.equal(card.button("Reject").title, "");
  assert.equal(card.note(), `"Approve" isn't possible as things stand.`);
  press(card, "Approve");
  assert.deepEqual(sent, []);
});

test("a card that is shown again asks where the run is, and its buttons wait for the answer", async () => {
  const { first, call, card: before } = await setUp();
  // The person approves on the card. The chat is told, in their name, so the assistant answers.
  press(before, "Approve", HOLD);
  await before.idle();
  assert.deepEqual(before.said.map(([method]) => method), ["ui/update-model-context", "ui/message"]);
  assert.deepEqual(before.said[1][1], { role: "user", content: { type: "text", text: 'I pressed "Approve" on the card.' } });

  // Later the client shows the old chat again, with the first answer it kept. The run has ended,
  // so the card draws that and offers nothing to press.
  const again = await open(first, call);
  assert.equal(again.button("Approve"), null);

  // A client that can't reach the server: the old buttons are drawn, switched off, with the reason.
  const cut = await open(first, ({ name }) => (name === "flows_open" ? Promise.reject(new Error("no")) : undefined));
  assert.equal(cut.button("Approve").disabled, true);
  assert.match(cut.text(), /couldn't check where the run is now/);
  // And one that never answers: the buttons stay off while the card waits.
  const silent = await open(first, () => undefined);
  assert.equal(silent.button("Approve").disabled, true);
});
