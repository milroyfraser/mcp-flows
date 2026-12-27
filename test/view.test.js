// The view's buttons, tried without a browser. The view's own script runs against a small
// stand-in for a page, which has only the parts of a browser that the view uses. What a
// browser does by itself, such as sending a click when a button is let go, a test does by hand.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readView } from "../src/view.js";
import { createEngine, createMcp, loadFlow, openStore } from "../src/index.js";
import { CODE } from "../src/mcp.js";

const refund = await loadFlow(`${import.meta.dirname}/fixtures/refund`);
const user = { id: "ana", permissions: ["refunds:request", "refunds:approve", "refunds:support"] };
const script = /<script>\n([\s\S]*)<\/script>/.exec(readView())[1];
// How long the view wants a button held, in milliseconds.
const HOLD = Number(/const HOLD = (\d+);/.exec(script)[1]);
// How long a button that was pressed once stays ready.
const READY = Number(/const READY = (\d+);/.exec(script)[1]);
// How long the view waits before it looks again at a run whose server is working.
const AGAIN = Number(/const AGAIN = (\d+);/.exec(script)[1]);
// How many looks in a row may fail, and how long the view goes on looking in all.
const MISSES = Number(/const MISSES = (\d+);/.exec(script)[1]);
const GIVE_UP = Number(/const GIVE_UP = (\d+);/.exec(script)[1]);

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

// The view's clock, which only moves when a test says so.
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

// Opens the view as a client does: answers its hello, gives it the first result, and passes
// each tool call on to `answer`, which plays the server. With no answer, the call stays open.
// With `scrolls`, the page can tell whether the view is on the screen, as a browser with an
// IntersectionObserver can. The view starts off the screen, and `show` moves it on and off.
// `context` is what the client says about itself, such as that it has no chat.
async function open(first, answer, { scrolls = false, context } = {}) {
  const page = {};
  page.root = new Element(page, "main");
  const time = clock();
  let hear = null;
  let busy = 0;
  const said = [];
  // The tools the view called, in order.
  const calls = [];
  let watch = null;
  const Observer = class {
    constructor(work) {
      watch = work;
    }
    observe() {}
  };
  const tell = (message) => hear({ source: window.parent, data: { jsonrpc: "2.0", ...message } });
  const window = {
    addEventListener: (_, work) => (hear = work),
    parent: {
      postMessage({ id, method, params }) {
        if (method === "ui/initialize") return queueMicrotask(() => tell({ id, result: { hostCapabilities: {}, ...(context ? { hostContext: context } : {}) } }));
        // What the view says to the model and in the chat is kept, and answered at once.
        if (method === "ui/update-model-context" || method === "ui/message") return void (said.push([method, params]), queueMicrotask(() => tell({ id, result: {} })));
        if (method === "tools/call") calls.push(params.name);
        const reply = method === "tools/call" && answer(params);
        if (reply) (busy++, reply.then((result) => tell({ id, result }), () => tell({ id, error: { code: -32000, message: "The server didn't answer." } })).finally(() => busy--));
      },
    },
  };
  let onVisibility = () => {};
  const document = { visibilityState: "visible", addEventListener: (type, work) => type === "visibilitychange" && (onVisibility = work), getElementById: () => page.root, createElement: (tag) => new Element(page, tag), documentElement: { style: { setProperty() {} }, getBoundingClientRect: () => ({ width: 0, height: 0 }) } };
  new Function("document", "window", "ResizeObserver", "IntersectionObserver", "setTimeout", "clearTimeout", "performance", script)(document, window, class { observe() {} }, scrolls ? Observer : undefined, time.setTimeout, time.clearTimeout, time.performance);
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
    calls,
    tell,
    idle,
    // Moves the view onto the screen, or off it.
    show: (seen = true) => (watch([{ isIntersecting: seen }]), idle()),
    // Puts the browser's tab in the background, or brings it back.
    background: (hidden = true) => ((document.visibilityState = hidden ? "hidden" : "visible"), onVisibility(), idle()),
    // Every class on the view, as the page's style sees it.
    classes: () => [...page.root.classes].join(" "),
    // Which of the five states the view says it is in.
    state: () => ["checking", "yours", "with_someone_else", "moved", "finished"].filter((name) => page.root.classes.has(name)).join(" "),
    buttons: () => page.root.all((one) => one.tag === "button"),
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
// go. When the view was drawn again meanwhile, the button isn't there to get the rest, and one
// that is switched off gets no click.
function press(view, label, time = 100) {
  const button = view.button(label);
  button.send("pointerdown", { button: 0 });
  view.time.pass(time);
  if (!button.isConnected) return;
  button.send("pointerup", { button: 0 });
  if (!button.disabled) button.send("click");
}

// A refund that waits for approval, on the real server. "Approve" and "Later" can't be undone.
async function setUp() {
  const paid = [];
  const connections = { database: { find: () => ({ known: true }) }, payments: { refund: (input) => (paid.push(input), { refund_id: "r-1" }) } };
  const engine = createEngine({ store: openStore({ environment: "sandbox" }), flows: [refund], environment: { name: "sandbox", connections } });
  const mcp = createMcp({ engine, page: "<p>view</p>", userOf: () => user });
  const call = async (params) => {
    const response = await mcp.fetch(new Request("http://localhost/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }) }));
    const text = await response.text();
    return JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text).result;
  };
  const first = await call({ name: "start_test_refund", arguments: { order_id: "o-1", amount: { cents: 9000, currency: "EUR" } } });
  return { paid, first, call, view: await open(first, call) };
}

test("on the view, a step that can't be undone needs a hold, and letting go early sends nothing", async () => {
  const { paid, view } = await setUp();
  press(view, "Approve", HOLD - 1);
  view.time.pass(HOLD);
  await view.idle();
  assert.deepEqual(paid, []);

  press(view, "Approve", HOLD);
  await view.idle();
  assert.equal(paid.length, 1);
  assert.equal(view.title(), "Refunded");
});

test("the space bar or Enter, held down, is a hold too", async () => {
  const { paid, view } = await setUp();
  view.button("Approve").send("keydown", { key: " " });
  view.time.pass(HOLD);
  await view.idle();
  assert.equal(paid.length, 1);
});

test("a hold doesn't count on a button that was replaced, with another mouse button, or with another key", async () => {
  const { paid, first, view } = await setUp();
  // A client can give the view its result again, and the view then draws itself again.
  const before = view.button("Approve");
  before.send("pointerdown", { button: 0 });
  view.time.pass(HOLD / 2);
  view.tell({ method: "ui/notifications/tool-result", params: first });
  await view.idle();
  assert.notEqual(view.button("Approve"), before);
  view.button("Approve").send("pointerup", { button: 0 });
  view.time.pass(HOLD);

  view.button("Approve").send("pointerdown", { button: 2 });
  view.time.pass(HOLD);
  view.button("Approve").send("keydown", { key: "Tab" });
  view.time.pass(HOLD);
  await view.idle();
  assert.deepEqual(paid, []);
});

test("someone who can't hold a button presses it twice, and the view says so", async () => {
  const { paid, view } = await setUp();
  assert.equal(view.note(), `"Approve" and "Later" can't be undone. Press and hold, or press twice.`);
  // A screen reader, voice control and switch access send a click and nothing else.
  view.button("Approve").send("click");
  assert.equal(view.note(), `Press "Approve" again to confirm.`);
  assert.deepEqual(paid, []);

  view.time.pass(HOLD);
  view.button("Approve").send("click");
  await view.idle();
  assert.equal(paid.length, 1);
});

test("a button doesn't stay ready for long", async () => {
  const { paid, view } = await setUp();
  press(view, "Approve");
  view.time.pass(READY - 1);
  assert.equal(view.note(), `Press "Approve" again to confirm.`);
  view.time.pass(1);
  assert.match(view.note(), /can't be undone/);

  press(view, "Approve");
  assert.equal(view.note(), `Press "Approve" again to confirm.`);
  await view.idle();
  assert.deepEqual(paid, []);
});

test("a double click is one press, and only the button that was pressed last waits for a second one", async () => {
  const { paid, view } = await setUp();
  press(view, "Approve");
  press(view, "Approve");
  assert.equal(view.note(), `Press "Approve" again to confirm.`);

  // Moving on, with the Tab key or a click somewhere else, takes the button out of focus.
  view.button("Approve").send("blur");
  assert.match(view.note(), /can't be undone/);
  view.time.pass(HOLD);
  press(view, "Approve");

  view.time.pass(HOLD);
  press(view, "Later");
  assert.equal(view.note(), `Press "Later" again to confirm.`);
  view.time.pass(HOLD);
  press(view, "Approve");
  assert.equal(view.note(), `Press "Approve" again to confirm.`);
  await view.idle();
  assert.deepEqual(paid, []);

  view.time.pass(HOLD);
  press(view, "Approve");
  await view.idle();
  assert.equal(paid.length, 1);
});

test("a choice that can't be undone is pressed the same way", async () => {
  const step = { run: "r-1", step: 1, flow: "Close an account", state: "pay_out", title: "How is the rest paid out?", status: "waiting", fields: [], problem: null };
  step.actions = [{ name: "pay_out", label: "Pay out", fields: [{ name: "way", label: "Way", type: ["Bank", "Voucher"] }], final: true, blocked: false }];
  const sent = [];
  const result = { content: [], structuredContent: { view: step }, _meta: { [CODE]: "code-1" } };
  const view = await open(result, ({ name, arguments: input }) => (name === "flows_open" ? Promise.resolve(result) : void (name === "flows_press" && sent.push(input))));
  assert.equal(view.note(), `"Pay out" can't be undone. Press and hold, or press twice.`);

  press(view, "Bank");
  assert.equal(view.note(), `Press "Bank" again to confirm.`);
  view.time.pass(HOLD);
  press(view, "Voucher");
  assert.deepEqual(sent, []);

  view.time.pass(HOLD);
  press(view, "Voucher");
  assert.deepEqual(sent, [{ run: "r-1", step: 1, action: "pay_out", data: { way: "Voucher" }, code: "code-1" }]);
});

test("a view reads what the server found from the text, when a client passes on only the text", async () => {
  const step = { run: "r-1", step: 1, flow: "Ask for a refund", state: "request", title: "What should be refunded?", status: "waiting", fields: [], problem: null };
  step.actions = [{ name: "ask", label: "Ask", fields: [], final: false, blocked: false }];
  const next = { ...step, step: 2, state: "review", title: "Approve this refund?", actions: [], group: "open", waits_for: ["refunds:approve"], waits_for_words: ["approve a refund"] };
  const onlyText = (words, structured) => ({ content: [{ type: "text", text: words }, { type: "text", text: JSON.stringify(structured) }] });
  const first = { content: [], structuredContent: { view: step }, _meta: { [CODE]: "code-1" } };
  const view = await open(first, ({ name }) => Promise.resolve(name === "flows_open" ? onlyText("Where it is.", { view: step }) : onlyText("For the model.", { view: next })));

  press(view, "Ask");
  await view.idle();
  // The step is someone else's now, so its question isn't shown as this person's.
  assert.equal(view.text(), "Ask for a refundWaiting for someone who may approve a refund.");
  // The model gets the words meant for it, not the data.
  assert.deepEqual(view.said.find(([method]) => method === "ui/update-model-context")[1], { content: [{ type: "text", text: "For the model." }] });
});

// A view made by hand: what it shows, what can be done, what was proposed, and what the presses sent.
async function shown(fields, actions, draft = null) {
  const step = { run: "r-1", step: 1, flow: "Write a post", state: "check", title: "Ready?", status: "waiting", fields, problem: null, actions, draft };
  const sent = [];
  const result = { content: [], structuredContent: { view: step } };
  // The server says the run is where the view thinks it is. A press is only kept.
  const view = await open(result, ({ name, arguments: input }) => (name === "flows_open" ? Promise.resolve(result) : void (name === "flows_press" && sent.push(input))));
  return { view, sent };
}

test("a view has no boxes: a choice that needs values gets them from the chat", async () => {
  const fields = [{ name: "title", label: "Title", type: "string", value: "Hello" }, { name: "to_fix", label: "To fix", type: "text?" }];
  const change = { name: "change", label: "Save changes", fields: [{ name: "title", label: "Title", type: "string" }], final: false, blocked: false };
  const actions = [change, { name: "publish", label: "Publish", fields: [], final: false, blocked: false }];
  const before = await shown(fields, actions);
  assert.equal(before.view.typed(), 0);
  assert.equal(before.view.button("Edit"), null);
  assert.equal(before.view.button("Save changes").disabled, true);
  assert.deepEqual(before.view.asks(), [`"Save changes" needs: Title. Tell the assistant.`]);
  press(before.view, "Save changes");
  assert.deepEqual(before.sent, []);

  // The AI client proposed a value. The view shows it under the choice, and the press sends it.
  const { view, sent } = await shown(fields, actions, { action: "change", fields: [{ name: "title", label: "Title", type: "string", value: "Hello there" }] });
  assert.equal(view.typed(), 0);
  assert.match(view.text(), /Save changes, with:TitleHello there/);
  assert.deepEqual(view.asks(), []);
  press(view, "Save changes");
  assert.deepEqual(sent.map(({ action, data }) => ({ action, data })), [{ action: "change", data: { title: "Hello there" } }]);
});

test("values proposed through the real server show on the view, and the press sends them", async () => {
  const { view, first, call } = await setUp();
  const { run, step } = first.structuredContent.view;
  // The model is told how each value is written. "70 euros" is not 70.
  // The step has an amount already, so "change" needs nothing: it changes what is there.
  assert.match(first.content[0].text, /reject: Reject \(needs reason: text, which you pass with flows_propose\)/);
  assert.match(first.content[0].text, /change: Change \(already has amount: money, as \{ "cents": 7000, "currency": "EUR" \} for 70 euros, which flows_propose can change\)/);
  assert.deepEqual(view.asks(), [`"Reject" needs: Reason. Tell the assistant.`, `"Change" changes: Amount. Tell the assistant what to change.`]);
  const proposed = await call({ name: "flows_propose", arguments: { run, step, action: "change", data: { amount: { cents: 8000, currency: "EUR" } } } });
  assert.match(proposed.content[0].text, /Proposed for change: \{"amount":\{"cents":8000,"currency":"EUR"\}\}/);
  // A client draws a new view for that result.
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
  const { view, sent } = await shown([], [save, note], { action: "save", fields: [{ name: "title", label: "Title", type: "string", value: "New" }, { name: "summary", label: "Summary", type: "string", value: "" }] });
  assert.match(view.text(), /Save, with:TitleNewSummary\(empty\)/);
  assert.equal(view.button("Approve").disabled, false);
  assert.deepEqual(view.asks(), []);
  press(view, "Approve");
  assert.deepEqual(sent.map(({ action }) => action), ["approve"]);

  const plan = { name: "choose", label: "Choose", fields: [{ name: "plan", label: "Plan", type: ["a", "b", "c"] }], final: false, blocked: false };
  const tiles = await shown([], [plan], { action: "choose", fields: [{ name: "plan", label: "Plan", type: ["a", "b", "c"], value: "b" }] });
  assert.deepEqual(["a", "b", "c"].map((word) => tiles.view.button(word).classes.has("proposed")), [false, true, false]);
  press(tiles.view, "c");
  assert.deepEqual(tiles.sent.map(({ data }) => data), [{ plan: "c" }]);
});

test("a part of what a choice needs is shown, and the button waits for the rest", async () => {
  const fields = [{ name: "order_id", label: "Order", type: "string" }, { name: "amount", label: "Amount", type: "money" }, { name: "reason", label: "Why", type: "text" }];
  const send = { name: "send", label: "Ask for this refund", fields, final: false, blocked: false };
  const { view, sent } = await shown([], [send], { action: "send", fields: [{ ...fields[0], value: "1004" }], missing: [{ name: "amount", label: "Amount" }, { name: "reason", label: "Why" }] });
  assert.match(view.text(), /Ask for this refund, with:Order1004/);
  assert.equal(view.button("Ask for this refund").disabled, true);
  assert.deepEqual(view.asks(), [`"Ask for this refund" still needs: Amount, Why. Tell the assistant.`]);
  press(view, "Ask for this refund");
  assert.deepEqual(sent, []);
});

test("someone the run doesn't wait for reads who it waits for, in plain words", async () => {
  const step = { run: "r-1", step: 1, flow: "Refund", state: "review", title: "Approve the refund", status: "waiting", group: "started", waits_for: ["refunds:approve", "refunds:reject"], waits_for_words: ["approve a refund", "say no to a refund"], fields: [], problem: null, actions: [], draft: null };
  const result = { content: [], structuredContent: { view: step } };
  const view = await open(result, ({ name }) => (name === "flows_open" ? Promise.resolve(result) : undefined));
  assert.match(view.text(), /Waiting for someone who may approve a refund or say no to a refund\./);
  assert.doesNotMatch(view.text(), /refunds:approve/);
  // The person it waits for isn't told that.
  const theirs = { content: [], structuredContent: { view: { ...step, group: "for_you" } } };
  assert.doesNotMatch((await open(theirs, ({ name }) => (name === "flows_open" ? Promise.resolve(theirs) : undefined))).text(), /Waiting for/);
});

test("a button that is switched off says why", async () => {
  const actions = [{ name: "approve", label: "Approve", fields: [], final: false, blocked: true }, { name: "reject", label: "Reject", fields: [], final: false, blocked: false }];
  const { view, sent } = await shown([], actions);
  assert.equal(view.button("Approve").disabled, true);
  assert.equal(view.button("Approve").title, "Not possible as things stand.");
  assert.equal(view.button("Reject").title, "");
  assert.equal(view.note(), `"Approve" isn't possible as things stand.`);
  press(view, "Approve");
  assert.deepEqual(sent, []);
});

test("a view that is shown again asks where the run is, and its buttons wait for the answer", async () => {
  const { first, call, view: before } = await setUp();
  // The person approves on the view. The chat is told, in their name, so the assistant answers.
  press(before, "Approve", HOLD);
  await before.idle();
  assert.deepEqual(before.said.map(([method]) => method), ["ui/update-model-context", "ui/message"]);
  assert.deepEqual(before.said[1][1], { role: "user", content: { type: "text", text: 'I pressed "Approve" on the view.' } });

  // Later the client shows the old chat again, with the first answer it kept. The run has ended,
  // so the view says that its step is done, and offers nothing to press.
  const again = await open(first, call);
  assert.equal(again.state(), "moved");
  assert.match(again.text(), /This step is done\. The run has ended: Refunded\./);
  assert.deepEqual(again.buttons(), []);

  // A client that can't reach the server: the old buttons are drawn, switched off, with the reason.
  const cut = await open(first, ({ name }) => (name === "flows_open" ? Promise.reject(new Error("no")) : undefined));
  assert.equal(cut.button("Approve").disabled, true);
  assert.match(cut.text(), /couldn't check where the run is now/);
  // And one that never answers: the buttons stay off while the view waits.
  const silent = await open(first, () => undefined);
  assert.equal(silent.button("Approve").disabled, true);
});

/* ---------- The five states, and when a view checks ---------- */

// A step made by hand, and a server that says the run is at `now`. `now` can be changed.
const stepOf = (more = {}) => ({ run: "r-1", step: 1, flow: "Refund", state: "review", title: "Approve this refund?", status: "waiting", group: "for_you", waits_for: ["refunds:approve"], waits_for_words: ["approve a refund"], fields: [{ name: "order", label: "Order", type: "string", value: "o-1" }], problem: null, draft: null, actions: [{ name: "approve", label: "Approve", fields: [], final: false, blocked: false }, { name: "cancel", label: "Cancel", fields: [], final: false, blocked: false }], ...more });
const resultOf = (step) => ({ content: [], structuredContent: { view: step }, _meta: { [CODE]: "code-1" } });
const refused = (code, message) => ({ isError: true, content: [{ type: "text", text: message }], structuredContent: { refused: code, message } });
const COULD_NOT = /This view couldn't check where the run is now\. Ask the assistant to open it again\./;

test("checking: the step is shown and every button is off until the server answers", async () => {
  const view = await open(resultOf(stepOf()), () => undefined);
  assert.equal(view.state(), "checking");
  assert.match(view.text(), /Approve this refund\?/);
  assert.deepEqual(view.buttons().map(({ disabled }) => disabled), [true, true]);
});

test("yours: the step and its choices, once the server says the run is at this step", async () => {
  const step = stepOf();
  const view = await open(resultOf(step), () => Promise.resolve(resultOf(step)));
  assert.equal(view.state(), "yours");
  assert.deepEqual(view.buttons().map(({ textContent, disabled }) => [textContent, disabled]), [["Approve", false], ["Cancel", false]]);
  assert.doesNotMatch(view.text(), /Waiting for/);
});

test("with someone else: who the run waits for, and only the side choices this person still has", async () => {
  const step = stepOf({ group: "started", fields: [], actions: [{ name: "cancel", label: "Cancel", fields: [], final: false, blocked: false }] });
  const view = await open(resultOf(step), () => Promise.resolve(resultOf(step)));
  assert.equal(view.state(), "with_someone_else");
  assert.match(view.text(), /Waiting for someone who may approve a refund\./);
  assert.deepEqual(view.buttons().map(({ textContent, disabled }) => [textContent, disabled]), [["Cancel", false]]);
});

test("moved: a view the run went on without says where the run is, has no buttons, and stays that way", async () => {
  let now = stepOf({ step: 2, state: "pay", title: "Pay it back", group: "acted", waits_for_words: ["pay a refund"], actions: [] });
  const view = await open(resultOf(stepOf()), ({ name }) => (name === "flows_open" ? Promise.resolve(resultOf(now)) : undefined), { scrolls: true });
  await view.show();
  assert.equal(view.state(), "moved");
  // What the view held of its step is gone, and its status with it.
  assert.equal(view.classes(), "moved");
  assert.match(view.text(), /Approve this refund\?This step is done\. The run now waits for someone who may pay a refund\./);
  // Nothing of the step is left, and nothing can be pressed.
  assert.doesNotMatch(view.text(), /o-1/);
  assert.deepEqual(view.buttons(), []);

  // Later the run waits for this person again, at another step. The view doesn't take that
  // step: it only says so.
  now = stepOf({ step: 3, title: "Check the receipt" });
  await view.show(false);
  await view.show();
  assert.equal(view.state(), "moved");
  assert.match(view.text(), /This step is done\. The run now waits for you at "Check the receipt"\. Open the run again to go on\./);
  // No host has an assistant for certain, so the view doesn't name one here.
  assert.doesNotMatch(view.text(), /assistant/);
  assert.deepEqual(view.buttons(), []);

  now = stepOf({ step: 4, status: "ended", title: "Refunded", group: "acted", waits_for_words: [], actions: [] });
  await view.show(false);
  await view.show();
  assert.equal(view.state(), "moved");
  assert.match(view.text(), /This step is done\. The run has ended: Refunded\./);
});

test("moved: a run that is no longer with this person says so", async () => {
  const view = await open(resultOf(stepOf()), () => Promise.resolve(refused("no_run", "There's no such run.")));
  assert.equal(view.state(), "moved");
  assert.match(view.text(), /This step is done\. The run has moved on, and it's no longer with you\./);
  assert.deepEqual(view.buttons(), []);
});

test("finished: how the run ended, with no buttons, and it never checks", async () => {
  // A server that still names a choice is not believed.
  const step = stepOf({ status: "ended", state: "done", title: "Refunded", group: "acted", waits_for_words: [] });
  const view = await open(resultOf(step), () => Promise.resolve(resultOf(step)), { scrolls: true });
  assert.equal(view.state(), "finished");
  await view.show();
  await view.show(false);
  await view.show();
  assert.equal(view.state(), "finished");
  assert.match(view.text(), /RefundedOrdero-1/);
  assert.deepEqual(view.buttons(), []);
  assert.deepEqual(view.calls, []);
  // The same on a page that can't tell what is on the screen.
  assert.deepEqual((await open(resultOf(step), () => Promise.resolve(resultOf(step)))).calls, []);
});

test("a view checks once each time it comes into view, and not before", async () => {
  const step = stepOf();
  const view = await open(resultOf(step), () => Promise.resolve(resultOf(step)), { scrolls: true });
  // Off the screen: nothing is asked, and nothing can be pressed.
  assert.deepEqual(view.calls, []);
  assert.equal(view.state(), "checking");
  assert.equal(view.button("Approve").disabled, true);

  await view.show();
  assert.deepEqual(view.calls, ["flows_open"]);
  assert.equal(view.state(), "yours");
  // Staying on the screen asks nothing more, however long.
  view.time.pass(60 * 60 * 1000);
  await view.show();
  assert.deepEqual(view.calls, ["flows_open"]);

  await view.show(false);
  assert.deepEqual(view.calls, ["flows_open"]);
  await view.show();
  assert.deepEqual(view.calls, ["flows_open", "flows_open"]);
  assert.equal(view.state(), "yours");
});

test("a page that can't tell what is on the screen checks at once", async () => {
  const step = stepOf();
  const view = await open(resultOf(step), () => Promise.resolve(resultOf(step)));
  assert.deepEqual(view.calls, ["flows_open"]);
});

test("a view checks after a refused press, and its buttons wait for the answer", async () => {
  const step = stepOf();
  let answer = () => Promise.resolve(resultOf(step));
  const view = await open(resultOf(step), ({ name }) => (name === "flows_press" ? Promise.resolve(refused("not_allowed", "You may not do this.")) : answer()));
  assert.deepEqual(view.calls, ["flows_open"]);
  // The check after the press stays open for now.
  answer = () => undefined;
  press(view, "Approve");
  await view.idle();
  assert.deepEqual(view.calls, ["flows_open", "flows_press", "flows_open"]);
  assert.equal(view.state(), "checking");
  assert.equal(view.button("Approve").disabled, true);
  assert.equal(view.alert(), "You may not do this.");
});

test("after a refused press, a view whose run is at the same step is yours again, and one whose run went on is moved", async () => {
  const step = stepOf();
  const same = await open(resultOf(step), ({ name }) => Promise.resolve(name === "flows_press" ? refused("not_allowed", "You may not do this.") : resultOf(step)));
  press(same, "Approve");
  await same.idle();
  assert.equal(same.state(), "yours");
  assert.equal(same.alert(), "You may not do this.");
  assert.equal(same.button("Approve").disabled, false);

  // The first check finds the run at this step. Then someone else moves it, and the press is late.
  let now = step;
  const late = await open(resultOf(step), ({ name }) => Promise.resolve(name === "flows_press" ? refused("outdated_view", "This view is from an earlier step. Open the run again.") : resultOf(now)));
  now = stepOf({ step: 2, status: "ended", state: "done", title: "Refunded", group: "started", waits_for_words: [], actions: [] });
  press(late, "Approve");
  await late.idle();
  assert.equal(late.state(), "moved");
  assert.match(late.text(), /This step is done\. The run has ended: Refunded\./);
  assert.deepEqual(late.buttons(), []);
  // The press wasn't told to the chat: it changed nothing.
  assert.deepEqual(late.said, []);
});

test("a view follows its run through the person's own press: to someone else, or to the end", async () => {
  const step = stepOf();
  const next = stepOf({ step: 2, state: "second", title: "A second look", group: "acted", waits_for_words: ["look again"], fields: [], actions: [] });
  const view = await open(resultOf(step), ({ name }) => Promise.resolve(resultOf(name === "flows_press" ? next : step)), { scrolls: true });
  await view.show();
  press(view, "Approve");
  await view.idle();
  assert.equal(view.state(), "with_someone_else");
  assert.equal(view.text(), "RefundWaiting for someone who may look again.");
  // What the press gave is fresh, so nothing more was asked.
  assert.deepEqual(view.calls, ["flows_open", "flows_press"]);

  const { view: real } = await setUp();
  press(real, "Approve", HOLD);
  await real.idle();
  assert.equal(real.state(), "finished");
  assert.equal(real.title(), "Refunded");
});

test("a run whose server is working keeps the view in checking, and the view looks again until the run stops", async () => {
  const working = stepOf({ step: 2, status: "working", state: "pay", title: "Pay it back", group: "acted", waits_for_words: [], fields: [], actions: [] });
  let now = working;
  const view = await open(resultOf(working), () => Promise.resolve(resultOf(now)));
  assert.equal(view.state(), "checking");
  assert.match(view.text(), /Pay it backWorking on it/);
  assert.deepEqual(view.calls, ["flows_open"]);

  // It doesn't ask in a loop: the next look comes after a wait, and each wait is longer.
  view.time.pass(AGAIN - 1);
  await view.idle();
  assert.deepEqual(view.calls, ["flows_open"]);
  view.time.pass(1);
  await view.idle();
  assert.deepEqual(view.calls, ["flows_open", "flows_open"]);
  view.time.pass(AGAIN);
  await view.idle();
  assert.equal(view.calls.length, 2);

  // The run stops at a step for this person. That step is the view's step now.
  now = stepOf({ step: 3, title: "Check the receipt" });
  view.time.pass(AGAIN);
  await view.idle();
  assert.equal(view.state(), "yours");
  assert.equal(view.title(), "Check the receipt");
  assert.equal(view.button("Approve").disabled, false);
  // And it stops looking.
  view.time.pass(60 * 60 * 1000);
  await view.idle();
  assert.equal(view.calls.length, 3);
});

test("a view off the screen doesn't look again at a working run", async () => {
  const working = stepOf({ status: "working", actions: [] });
  const view = await open(resultOf(working), () => Promise.resolve(resultOf(working)), { scrolls: true });
  view.time.pass(60 * 60 * 1000);
  await view.idle();
  assert.deepEqual(view.calls, []);
});

test("buttons stay off unless a check gave a step the view could read", async () => {
  const step = stepOf();
  const answers = {
    // A client that passes on only the text, and an answer with no data in it.
    "plain text only": () => Promise.resolve({ content: [{ type: "text", text: "Refund: Refunded\n\nRun r-1, step 2." }] }),
    "nothing at all": () => Promise.resolve({}),
    "a refusal": () => Promise.resolve(refused("version_missing", "This version of the flow isn't loaded.")),
    "a server that failed": () => Promise.resolve(refused("failed", "Something went wrong on the server.")),
    "no answer": () => Promise.reject(new Error("no")),
  };
  for (const [name, answer] of Object.entries(answers)) {
    const sent = [];
    const view = await open(resultOf(step), ({ name: tool, arguments: input }) => (tool === "flows_open" ? answer() : void sent.push(input)));
    assert.equal(view.state(), "checking", name);
    assert.deepEqual(view.buttons().map(({ disabled }) => disabled), [true, true], name);
    assert.match(view.text(), COULD_NOT, name);
    press(view, "Approve");
    assert.deepEqual(sent, [], name);
  }

  // The same when a view that was yours comes into view again and the check can't be read.
  let readable = true;
  const view = await open(resultOf(step), () => Promise.resolve(readable ? resultOf(step) : { content: [{ type: "text", text: "Refund: Refunded" }] }), { scrolls: true });
  await view.show();
  assert.equal(view.button("Approve").disabled, false);
  readable = false;
  await view.show(false);
  await view.show();
  assert.equal(view.state(), "checking");
  assert.equal(view.button("Approve").disabled, true);
  assert.match(view.text(), COULD_NOT);
  // A later check that can be read clears it.
  readable = true;
  await view.show(false);
  await view.show();
  assert.equal(view.state(), "yours");
  assert.doesNotMatch(view.text(), COULD_NOT);
});

test("a working step from the client that the run has left is moved, not taken over", async () => {
  // An old chat is opened again. The step it kept was one where the server worked. The run now
  // waits for this person at a later step, and only a new view may offer that.
  const old = stepOf({ step: 2, status: "working", state: "pay", title: "Pay it back", group: "acted", waits_for_words: [], fields: [], actions: [] });
  const now = stepOf({ step: 3, title: "Check the receipt" });
  const view = await open(resultOf(old), () => Promise.resolve(resultOf(now)));
  assert.equal(view.state(), "moved");
  assert.equal(view.classes(), "moved");
  assert.match(view.text(), /Pay it backThis step is done\. The run now waits for you at "Check the receipt"\. Open the run again to go on\./);
  assert.deepEqual(view.buttons(), []);
  // And it doesn't look again by a clock.
  view.time.pass(60 * 60 * 1000);
  await view.idle();
  assert.deepEqual(view.calls, ["flows_open"]);
});

test("a view follows a working run after its own press, to the step where the run stops", async () => {
  const step = stepOf();
  const working = stepOf({ step: 2, status: "working", state: "pay", title: "Pay it back", group: "acted", waits_for_words: [], fields: [], actions: [] });
  let now = step;
  const view = await open(resultOf(step), ({ name }) => Promise.resolve(resultOf(name === "flows_press" ? working : now)));
  press(view, "Approve");
  await view.idle();
  assert.equal(view.state(), "checking");
  assert.match(view.text(), /Pay it backWorking on it/);
  now = stepOf({ step: 3, status: "ended", state: "done", title: "Refunded", group: "acted", waits_for_words: [], actions: [] });
  view.time.pass(AGAIN);
  await view.idle();
  assert.equal(view.state(), "finished");
  assert.equal(view.title(), "Refunded");
});

test("one look at a working run that fails doesn't end the looking, and a few in a row do", async () => {
  const working = stepOf({ status: "working", actions: [] });
  let answer = () => Promise.resolve(resultOf(working));
  const view = await open(resultOf(working), () => answer());
  assert.equal(view.calls.length, 1);

  // The server is away for a moment: once with no answer, once with one that can't be read.
  answer = () => Promise.reject(new Error("no"));
  view.time.pass(AGAIN);
  await view.idle();
  assert.equal(view.calls.length, 2);
  assert.doesNotMatch(view.text(), COULD_NOT);
  answer = () => Promise.resolve({ content: [{ type: "text", text: "Refund: Pay it back" }] });
  view.time.pass(AGAIN * 2);
  await view.idle();
  assert.equal(view.calls.length, 3);
  assert.doesNotMatch(view.text(), COULD_NOT);
  assert.equal(view.state(), "checking");

  // It comes back, and the view goes on to where the run stopped.
  const stopped = stepOf({ step: 2, title: "Check the receipt" });
  answer = () => Promise.resolve(resultOf(stopped));
  view.time.pass(AGAIN * 4);
  await view.idle();
  assert.equal(view.calls.length, 4);
  assert.equal(view.state(), "yours");
  assert.equal(view.title(), "Check the receipt");

  // A server that stays away: after a few looks in a row the view says that it couldn't check.
  answer = () => Promise.resolve(resultOf(working));
  const away = await open(resultOf(working), () => answer());
  answer = () => Promise.reject(new Error("no"));
  for (let look = 0; look < MISSES; look++) {
    away.time.pass(60 * 1000);
    await away.idle();
    assert.doesNotMatch(away.text(), COULD_NOT, `look ${look + 1}`);
  }
  away.time.pass(60 * 1000);
  await away.idle();
  assert.match(away.text(), COULD_NOT);
  assert.equal(away.state(), "checking");
  // Then it stops looking.
  const looks = away.calls.length;
  assert.equal(looks, 1 + MISSES + 1);
  away.time.pass(60 * 60 * 1000);
  await away.idle();
  assert.equal(away.calls.length, looks);
});

test("a view doesn't look at a working run for ever", async () => {
  const working = stepOf({ status: "working", actions: [] });
  const view = await open(resultOf(working), () => Promise.resolve(resultOf(working)), { scrolls: true });
  await view.show();
  // Each wait is at most half a minute, so this is every look there will be.
  for (let passed = 0; passed < GIVE_UP * 2; passed += 1000) {
    view.time.pass(1000);
    await view.idle();
  }
  const looks = view.calls.length;
  assert.ok(looks > 10 && looks < 40, `${looks} looks`);
  assert.equal(view.state(), "checking");
  assert.match(view.text(), /The run is still working\. Open it again later\./);
  assert.doesNotMatch(view.text(), /Working on it/);
  view.time.pass(60 * 60 * 1000);
  await view.idle();
  assert.equal(view.calls.length, looks);

  // Someone who comes back to it starts it looking again.
  await view.show(false);
  await view.show();
  assert.equal(view.calls.length, looks + 1);
  assert.match(view.text(), /Working on it/);
  view.time.pass(AGAIN);
  await view.idle();
  assert.equal(view.calls.length, looks + 2);
});

test("a view in a background tab doesn't look at a working run, and looks when the tab comes back", async () => {
  const working = stepOf({ status: "working", actions: [] });
  let now = working;
  const view = await open(resultOf(working), () => Promise.resolve(resultOf(now)));
  assert.equal(view.calls.length, 1);
  await view.background();
  view.time.pass(60 * 60 * 1000);
  await view.idle();
  assert.equal(view.calls.length, 1);

  now = stepOf({ step: 2, title: "Check the receipt" });
  await view.background(false);
  assert.equal(view.calls.length, 2);
  assert.equal(view.state(), "yours");

  // A tab that comes back asks nothing of a view that follows no working run.
  await view.background();
  await view.background(false);
  assert.equal(view.calls.length, 2);
});

test("with someone else: the heading is the flow's title, not the question meant for the other person", async () => {
  // The person who asked must not read "Approve this refund?" as their own, or as "approved".
  const step = stepOf({ flow: "Ask for a refund", group: "started", fields: [], actions: [] });
  const view = await open(resultOf(step), () => Promise.resolve(resultOf(step)));
  assert.equal(view.state(), "with_someone_else");
  assert.equal(view.title(), "Ask for a refund");
  assert.equal(view.text(), "Ask for a refundWaiting for someone who may approve a refund.");
  // The same while the view still checks, and once the run went on without it.
  const checking = await open(resultOf(step), () => undefined);
  assert.equal(checking.title(), "Ask for a refund");
  const moved = await open(resultOf(step), () => Promise.resolve(resultOf(stepOf({ flow: "Ask for a refund", step: 2, title: "Wait for the bank", group: "started", waits_for_words: [], actions: [] }))));
  assert.equal(moved.text(), "Ask for a refundThis step is done. The run has gone on.");
  // How a run ended is for everyone who sees it.
  const ended = stepOf({ flow: "Ask for a refund", status: "ended", title: "Refunded", group: "started", waits_for_words: [], fields: [], actions: [] });
  assert.equal((await open(resultOf(ended), () => undefined)).title(), "Refunded");
});

test("a choice only lists what is still missing, and says so when it only changes what is there", async () => {
  const fields = [{ name: "order_id", label: "Order", type: "string" }, { name: "amount", label: "Amount", type: "money" }, { name: "reason", label: "Why", type: "text" }];
  const send = (needs) => [{ name: "send", label: "Ask for this refund", fields, needs, final: false, blocked: false }];
  // The order was given at the start, so it isn't asked for again.
  const some = await open(resultOf(stepOf({ actions: send(["amount", "reason"]) })), () => undefined);
  assert.deepEqual(some.asks(), [`"Ask for this refund" needs: Amount, Why. Tell the assistant.`]);
  const none = await open(resultOf(stepOf({ actions: send([]) })), () => undefined);
  assert.deepEqual(none.asks(), [`"Ask for this refund" changes: Order, Amount, Why. Tell the assistant what to change.`]);
  // The button still waits: a press sends only what was proposed and shown under the choice.
  assert.equal(none.button("Ask for this refund").disabled, true);
  // A server from before says nothing about it, and then every field is listed.
  const old = await open(resultOf(stepOf({ actions: send(undefined) })), () => undefined);
  assert.deepEqual(old.asks(), [`"Ask for this refund" needs: Order, Amount, Why. Tell the assistant.`]);
});

test("a client with no chat isn't told to ask an assistant", async () => {
  const context = { "mcp-flows/chat": false };
  const kind = { name: "correct", label: "Save the kind", fields: [{ name: "kind", label: "Kind", type: "string" }], needs: ["kind"], final: false, blocked: false };
  const step = stepOf({ actions: [kind] });
  const view = await open(resultOf(step), () => Promise.resolve(resultOf(step)), { context });
  assert.deepEqual(view.asks(), [`"Save the kind" needs values, which come from a chat with an assistant. Open this run there.`]);
  assert.equal(view.button("Save the kind").title, "Needs values, which come from a chat with an assistant.");
  assert.doesNotMatch(view.text(), /Tell the assistant/);
  // A check that fails doesn't name one either.
  const cut = await open(resultOf(step), () => Promise.reject(new Error("no")), { context });
  assert.match(cut.text(), /This view couldn't check where the run is now\. Open the run again\./);
  assert.doesNotMatch(cut.text(), /assistant to open/);
  // In a chat, the words stay as they were.
  const chat = await open(resultOf(step), () => Promise.resolve(resultOf(step)));
  assert.deepEqual(chat.asks(), [`"Save the kind" needs: Kind. Tell the assistant.`]);
});
