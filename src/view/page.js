// Draws one view, and sends its buttons to the server. A view is the view of one step of one
// run. It holds no rules: the server says what to show and which buttons there are, and checks
// every press again.
//
// A view is in one of five states. See `stateOf`.
//
//   checking           the step, greyed. Buttons are off until the server says where the run is
//   yours              the step and its choices
//   with_someone_else  who the run waits for, and the side choices this person still has
//   moved              the run went on without this view. It says where the run is, and stays so
//   finished           how the run ended
//
// One rule keeps a view fresh: a finished view never checks. Any other view checks once when
// it comes into view, and after a refused press.
//
// It talks to the client with JSON messages between windows, as the MCP Apps spec of
// 2026-01-26 says. Everything from a run is set as text, never as HTML.

(() => {
  const CODE = "mcp-flows/code";
  // How long a view waits before it looks again at a run whose server is still working, in
  // milliseconds. Each wait is twice the one before, up to the longest.
  const AGAIN = 2000;
  const LONGEST = 30000;
  // How many looks in a row may fail before the view says that it couldn't check.
  const MISSES = 3;
  // How long a view goes on looking at a working run, in all. Then it says so, and stops.
  const GIVE_UP = 600000;
  const root = document.getElementById("view");
  // `view` is the step this view is the view of, as the server gave it last.
  // `checked` is true once the server has said that the run is at that step now.
  // `now` is where the run is instead, once it went on without this view.
  // `seen` is whether the view is on the screen. A page that can't tell says yes.
  // `following` is true while the view waits for a working run to stop, after the person's own
  // press or after the server said the run is working at this step. Only then may the view
  // take the step where the run stops.
  // `timer`, `wait`, `since`, `misses` and `stopped` belong to looking again at a working run.
  const held = { view: null, code: null, checked: false, now: null, failed: false, notice: "", busy: false, seen: typeof IntersectionObserver !== "function", following: false, asking: null, timer: null, wait: AGAIN, since: null, misses: 0, stopped: false, host: {} };

  /* ---------- Talking to the client ---------- */

  let last = 0;
  const waiting = new Map();
  const send = (message) => window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  const ask = (method, params) =>
    new Promise((done, fail) => {
      const id = ++last;
      waiting.set(id, { done, fail });
      send({ id, method, params });
    });
  // The server gives what it found twice: as structured content, and as text in the last block.
  // Some clients pass on only the text, so the view reads it from there. The words meant for
  // the model are what's left.
  function whole(result) {
    const last = result?.content?.at?.(-1);
    let structured;
    try {
      structured = JSON.parse(last?.type === "text" ? last.text : "");
    } catch {
      return result;
    }
    if (typeof structured !== "object" || structured === null || Array.isArray(structured)) return result;
    return { ...result, content: result.content.slice(0, -1), structuredContent: result.structuredContent ?? structured };
  }
  const call = async (name, input) => whole(await ask("tools/call", { name, arguments: input }));

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.data?.jsonrpc !== "2.0") return;
    const { id, method, params, result, error } = event.data;
    if (method === undefined) {
      const { done, fail } = waiting.get(id) ?? {};
      waiting.delete(id);
      if (error) fail?.(new Error(error.message));
      else done?.(result);
    } else if (id !== undefined) {
      // The client may ask whether the view is there, and say that it's about to go.
      if (method === "ping" || method === "ui/resource-teardown") send({ id, result: {} });
      else send({ id, error: { code: -32601, message: "Not supported" } });
    } else if (method === "ui/notifications/tool-result") {
      given(whole(params));
    } else if (method === "ui/notifications/tool-cancelled") {
      fail("This was stopped before the view was ready.");
    } else if (method === "ui/notifications/host-context-changed") {
      dress(params);
    }
  });

  function dress({ theme, styles } = {}) {
    if (theme === "light" || theme === "dark") document.documentElement.style.setProperty("color-scheme", theme);
    for (const [name, value] of Object.entries(styles?.variables ?? {})) if (name.startsWith("--") && typeof value === "string") document.documentElement.style.setProperty(name, value);
  }

  /* ---------- What the view holds ---------- */

  const mine = (view) => (view.group ?? "for_you") === "for_you";
  // The step's title is a question to the person the run waits for. Anyone else would read
  // "Approve this refund?" as their own, or as done, so they get the flow's title instead.
  const theirs = (view) => !mine(view) && view.status === "waiting";
  // Values come from a chat. A host with no chat says so, and the view then doesn't send the
  // person to an assistant that isn't there.
  const chat = () => held.host.context?.["mcp-flows/chat"] !== false;

  // Which of the five states the view is in. A run whose server is working for a moment is not
  // a sixth one: the view stays in checking, and looks again until the run stops somewhere.
  function stateOf({ view, checked, now }) {
    if (view.status === "ended") return "finished";
    if (now) return "moved";
    if (!checked || view.status === "working") return "checking";
    return mine(view) ? "yours" : "with_someone_else";
  }

  function fail(message) {
    held.notice = message;
    draw();
  }

  // A tab that is in the background looks at nothing.
  const hidden = () => document.visibilityState === "hidden";
  // Looks again at a working run after a while, a little longer each time. It doesn't go on
  // for ever: after ten minutes in all it stops, and the view says so.
  function again() {
    clearTimeout(held.timer);
    held.since ??= performance.now();
    if (performance.now() - held.since >= GIVE_UP) return void (held.stopped = true);
    held.timer = setTimeout(() => held.seen && !hidden() && check(), held.wait);
    held.wait = Math.min(held.wait * 2, LONGEST);
  }
  // Nothing is looked at again.
  function rest() {
    clearTimeout(held.timer);
    Object.assign(held, { wait: AGAIN, since: null, misses: 0, stopped: false });
  }

  // Takes a step from the server as the step of this view. `checked` says whether the server
  // gave it just now. Gives false when the result is no step, because the server refused.
  function take(result, checked) {
    const view = result?.structuredContent?.view;
    if (!view || result.isError) return false;
    const other = held.view?.run !== view.run || held.view?.step !== view.step;
    // A step the server gave just now, with the run still working, is one the view may follow.
    Object.assign(held, { view, code: result._meta?.[CODE] ?? (other ? null : held.code), checked, now: null, failed: false, misses: 0, following: checked && view.status === "working" });
    if (held.following) again();
    else rest();
    return true;
  }
  // The run went on without this view. What the view held of the step goes, with its buttons
  // and its code. `now` is the step the run is at, or nothing when this person has no part in
  // the run any more.
  function moveOn(now) {
    rest();
    Object.assign(held, { following: false, view: { ...held.view, fields: [], actions: [], problem: null, draft: null, text: "" }, code: null, now: now ?? { gone: true }, failed: false, notice: "" });
  }
  const gone = (result) => result?.structuredContent?.refused === "no_run";
  const refusal = (result) => result?.structuredContent?.message ?? result?.content?.find(({ type }) => type === "text")?.text ?? "Something went wrong.";

  // What the client gives a view says which step of which run it is the view of. It can be
  // old: a client shows it again when someone opens an old chat. So the view checks it, when
  // it is on the screen.
  function given(result) {
    if (take(result, false)) held.notice = "";
    else if (held.view && gone(result)) moveOn();
    else return fail(refusal(result));
    draw();
    if (held.seen) check();
  }

  // The view came onto the screen.
  function look() {
    if (!held.view || held.busy || stateOf(held) === "finished") return;
    // Someone is here again, so a working run gets its ten minutes again.
    Object.assign(held, { checked: false, wait: AGAIN, since: null, stopped: false });
    draw();
    check();
  }

  // Asks the server where the run is now, once. A finished view never asks.
  async function check() {
    const asked = held.view;
    if (!asked || held.asking === asked || stateOf(held) === "finished") return;
    held.asking = asked;
    let result = null;
    try {
      result = await call("flows_open", { run: asked.run });
    } catch {
      // Nobody can say where the run is. Handled below.
    }
    if (held.asking === asked) held.asking = null;
    // A press, or a newer step from the client, came while this was on its way.
    if (held.busy || held.view !== asked) return;
    const view = result && !result.isError ? result.structuredContent?.view : null;
    const here = view && view.run === asked.run && view.step === asked.step;
    // A view that follows a working run has waited for it to stop, so the step where it
    // stopped is its step. Any other view the run went on without is moved.
    if (view && !held.now && (here || held.following)) take(result, true);
    else if (view || gone(result)) moveOn(view);
    // One look at a working run that fails is tried again. Otherwise a button here may be an
    // old one, so they all stay off, and the view says why.
    else if (!held.now && asked.status === "working" && held.misses < MISSES) (held.misses++, again());
    else if (!held.now) held.failed = true;
    draw();
  }

  // A view follows its run only through the person's own press on it.
  async function press(action, data) {
    if (held.busy) return;
    Object.assign(held, { busy: true, notice: "" });
    draw();
    const { run, step } = held.view;
    try {
      const result = await call("flows_press", { run, step, action: action.name, ...(Object.keys(data).length ? { data } : {}), code: held.code ?? "" });
      if (take(result, true)) tell(result, action);
      else Object.assign(held, { notice: refusal(result), checked: false });
    } catch {
      Object.assign(held, { notice: "The answer didn't come back.", checked: false });
    }
    held.busy = false;
    draw();
    // A refused press may mean the run is somewhere else. So may a step the client gave while
    // the press was on its way.
    if (!held.checked) await check();
  }

  // Lets the model know what happened, in the words meant for it. The code stays here.
  // Then it says in the chat what the person did, so the assistant answers without being asked.
  // A client that knows neither says no, and the view goes on.
  function tell(result, action) {
    const said = { type: "text", text: `I pressed "${action.label}" on the view.` };
    ask("ui/update-model-context", { content: result.content }).catch(() => {});
    // MCP Apps writes the content as one block. A client that wants a list gets a list.
    ask("ui/message", { role: "user", content: said }).catch(() => ask("ui/message", { role: "user", content: [said] }).catch(() => {}));
  }

  /* ---------- Values ---------- */

  const base = (type) => (typeof type === "string" ? type.replace("?", "") : "set");
  const digits = (currency) => {
    try {
      return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits;
    } catch {
      return 2;
    }
  };
  function shownValue(type, value) {
    if (base(type) === "money") return `${moneyText(value)} ${value.currency}`;
    if (base(type) === "boolean") return value ? "Yes" : "No";
    return String(value);
  }
  function moneyText({ cents, currency }) {
    const places = digits(currency);
    const text = String(Math.abs(cents)).padStart(places + 1, "0");
    return `${cents < 0 ? "-" : ""}${places ? `${text.slice(0, -places)}.${text.slice(-places)}` : text}`;
  }

  /* ---------- Drawing ---------- */

  const MOST_TILES = 4;
  const MOST_CHIPS = 10;
  // How long a button is held before it counts, in milliseconds. See `onHold`.
  const HOLD = 600;
  // How long a button that was pressed once waits for its second press. See `onHold`.
  const READY = 5000;

  function make(tag, { class: name, text, on = {}, ...rest } = {}, ...children) {
    const element = document.createElement(tag);
    if (name) element.className = name;
    if (text !== undefined) element.textContent = text;
    for (const [key, value] of Object.entries(rest)) if (value !== undefined && value !== false) element.setAttribute(key, value === true ? "" : value);
    for (const [event, work] of Object.entries(on)) element.addEventListener(event, work);
    element.append(...children.filter(Boolean));
    return element;
  }

  // The action that changes what the view shows: each of its fields is on the view.

  // A step that can't be undone asks for more than a tap. The person presses and holds, and the
  // button fills while they do. Enter or the space bar, held down, does the same. Someone who
  // can't hold a button presses it twice: the first press only makes it ready, and `say` puts
  // that on the view. A slip of the finger does nothing, and a double click is one press.
  // A button doesn't stay ready for long, so two slips far apart do nothing either.
  // Everything else is a plain tap.
  function onHold(button, work, say) {
    const label = button.textContent;
    let timer = null;
    // When the first of two presses came, and the clock that ends the wait for the second.
    let ready = null;
    let wait = null;
    const stop = () => (clearTimeout(timer), (timer = null), button.classList.remove("holding"));
    // Drawing the view again replaces the button, and nothing counts on a button that is gone,
    // or that was switched off meanwhile.
    const go = () => (stop(), button.isConnected && !button.disabled && work());
    // Only the main mouse button counts.
    const start = (event) => {
      if (timer || button.disabled || event.button) return;
      button.classList.add("holding");
      timer = setTimeout(go, HOLD);
    };
    // Moving on forgets the first press, and so does waiting too long.
    const forget = () => {
      stop();
      if (ready === null) return;
      clearTimeout(wait);
      ready = null;
      button.classList.remove("ready");
      say("");
    };
    // A click is a press that was let go, however it was made: a screen reader, voice control
    // and switch access send nothing else. The second one counts when it comes no sooner than
    // a hold would have.
    const press = () => {
      if (ready !== null) return performance.now() - ready >= HOLD && go();
      // Not every browser puts a pressed button in focus, and leaving it is how it forgets.
      button.focus({ preventScroll: true });
      ready = performance.now();
      wait = setTimeout(forget, READY);
      button.classList.add("ready");
      say(`Press "${label}" again to confirm.`, forget);
    };
    const key = (then) => (event) => (event.key === "Enter" || event.key === " ") && then(event);
    for (const [event, then] of Object.entries({ pointerdown: start, pointerup: stop, pointerleave: stop, pointercancel: stop, keydown: key(start), keyup: key(stop), click: press, blur: forget, contextmenu: (event) => event.preventDefault() })) button.addEventListener(event, then);
    button.classList.add("hold");
    button.replaceChildren(make("span", { text: label }));
    return button;
  }

  // When choosing one thing is the only way on, there's no second button: the choice itself
  // is pressed.
  // `proposed` is the choice the chat named, if any. It gets a tick, and still has to be pressed.
  function picks(field, chosen, id, buttons, action, say, proposed) {
    const one = (choice) => {
      const button = make("button", { type: "button", class: choice === proposed ? "choice proposed" : "choice", "aria-current": choice === proposed ? "true" : undefined, text: choice, on: action.final ? {} : { click: () => chosen(choice) } });
      if (action.final) onHold(button, () => chosen(choice), say);
      buttons.push({ button, action });
      return button;
    };
    const group = make("div", { class: field.type.length <= MOST_TILES ? "tiles" : "chips", role: "group", "aria-labelledby": `${id}-label` }, ...field.type.map(one));
    return make("div", { class: "field" }, make("span", { class: "label", id: `${id}-label`, text: field.label }), group);
  }

  function plain(field) {
    const kind = base(field.type);
    const value = field.value === undefined ? "" : shownValue(field.type, field.value);
    if (value === "") return null;
    const content =
      kind === "url" && /^https?:\/\//.test(value)
        ? make("p", { class: "value" }, make("a", { href: value, rel: "noopener", text: value, on: { click: (event) => (event.preventDefault(), ask("ui/open-link", { url: value }).catch(() => {})) } }))
        : make("p", { class: kind === "text" && value.length > 300 ? "value long" : "value", text: value });
    return make("div", { class: "field" }, make("span", { class: "label", text: field.label }), content);
  }

  // Where a run is now, for a view it went on without.
  function whereNow(now) {
    if (now.gone) return "The run has moved on, and it's no longer with you.";
    if (now.status === "ended") return `The run has ended: ${now.title}.`;
    if (mine(now) && now.status !== "working") return `The run now waits for you at "${now.title}". Open the run again to go on.`;
    if (now.waits_for_words?.length) return `The run now waits for someone who may ${now.waits_for_words.join(" or ")}.`;
    // A step that isn't this person's is not named by its question.
    return theirs(now) ? "The run has gone on." : `The run is now at "${now.title}".`;
  }

  function draw() {
    const { view } = held;
    if (!view) {
      root.className = held.notice ? "error" : "loading";
      root.replaceChildren(held.notice ? make("p", { class: "alert", role: "alert", text: held.notice }) : make("p", { class: "over", text: "Opening the view" }));
      return;
    }
    const state = stateOf(held);
    // What a moved view held of its step is gone, and so is that step's status.
    root.className = state === "moved" ? state : `${view.status} ${state}`;
    const head = theirs(view) ? [make("h1", { text: view.flow })] : [make("p", { class: "over", text: view.flow }), make("h1", { text: view.title })];
    // A view the run went on without says so, and where the run is now. It has no buttons.
    if (state === "moved") return root.replaceChildren(...head, make("p", { class: "note", text: `This step is done. ${whereNow(held.now)}` }));
    // A finished view has no buttons either, whatever the server says.
    const actions = state === "finished" ? [] : view.actions;

    // A view has no boxes to type in. What a choice needs comes from the chat: the AI client
    // proposes the values, the view shows them here, and the person's press sends them.
    const draft = view.draft ?? null;
    const proposed = draft ? (actions.find(({ name }) => name === draft.action) ?? null) : null;
    const onward = actions.filter((action) => action.name !== "cancel");
    // When choosing one thing is the only way on, the choices themselves are pressed. See `picks`.
    const quick = onward.length === 1 && onward[0].fields.length === 1 && base(onward[0].fields[0].type) === "set" && onward[0].fields[0].type.length <= MOST_CHIPS ? onward[0] : null;
    // A choice whose fields may all be left out needs nothing first.
    const ready = (action) => action.fields.every(({ type }) => typeof type === "string" && type.endsWith("?")) || action === quick || (action === proposed && !draft.missing?.length);

    const buttons = [];
    const note = make("p", { class: "note" });
    // The one button that waits for its second press: what the note says, and how it stops.
    let waits = null;
    const say = (text, forget) => {
      if (text) waits?.forget();
      waits = text ? { text, forget } : null;
      settle();
    };
    const settle = () => {
      for (const { button, action } of buttons) {
        button.disabled = held.busy || state === "checking" || action.blocked || !ready(action) || (action.final && !held.code);
        // A button that is switched off says why, in its own tip and in the note.
        button.title = action.blocked ? "Not possible as things stand." : !ready(action) ? (chat() ? "Needs something from you first. Tell the assistant." : "Needs values, which come from a chat with an assistant.") : "";
      }
      const quoted = (actions, word) => actions.map(({ label }) => `"${label}"`).join(` ${word} `);
      const final = onward.filter((action) => action.final && !action.blocked && ready(action) && held.code);
      const closed = actions.filter((action) => action.blocked);
      const why = closed.length ? `${quoted(closed, "and")} ${closed.length > 1 ? "aren't" : "isn't"} possible as things stand.` : "";
      note.textContent = waits ? waits.text : [final.length ? `${quoted(final, "and")} can't be undone. Press and hold, or press twice.` : "", why].filter(Boolean).join(" ");
      note.hidden = !note.textContent;
    };

    const fields = view.fields.map(plain);
    const main = (proposed !== quick && proposed && ready(proposed) && proposed) || onward.find(({ final }) => final) || onward.find((action) => !action.fields.length || onward.length === 1) || null;
    if (quick) fields.push(picks(quick.fields[0], (choice) => press(quick, { [quick.fields[0].name]: choice }), "more", buttons, quick, say, proposed === quick ? draft.fields[0]?.value : undefined));
    const row = actions
      .filter((action) => action !== quick)
      .map((action) => {
        // The press sends exactly the values the view shows for this choice.
        const work = () => press(action, action === proposed ? Object.fromEntries(draft.fields.map(({ name, value }) => [name, value])) : {});
        const button = make("button", { type: "button", class: action === main ? "main" : undefined, text: action.label, on: action.final ? {} : { click: work } });
        if (action.final) onHold(button, work, say);
        buttons.push({ button, action });
        return button;
      });
    // A choice that still needs something says what, one line each. It comes through the chat.
    // Only what is really missing is listed: a field the step already has a value for isn't.
    // A choice that has everything, and only changes what is shown, says that instead.
    const labels = (fields) => fields.map(({ label }) => label).join(", ");
    const asking = (action) => {
      if (!chat()) return `"${action.label}" needs values, which come from a chat with an assistant. Open this run there.`;
      if (action === proposed) return `"${action.label}" still needs: ${labels(draft.missing)}. Tell the assistant.`;
      const missing = action.needs ? action.fields.filter(({ name }) => action.needs.includes(name)) : action.fields;
      return missing.length ? `"${action.label}" needs: ${labels(missing)}. Tell the assistant.` : `"${action.label}" changes: ${labels(action.fields)}. Tell the assistant what to change.`;
    };
    const asks = actions.filter((action) => !action.blocked && !ready(action)).map((action) => make("p", { class: "note ask", text: asking(action) }));
    // What was proposed in the chat, under the name of the choice it is for.
    const more = proposed && proposed !== quick ? make("div", { class: "more" }, make("p", { class: "label", text: `${proposed.label}, with:` }), make("div", { class: "fields" }, ...draft.fields.map((field) => plain(field) ?? make("div", { class: "field" }, make("span", { class: "label", text: field.label }), make("p", { class: "value", text: "(empty)" }))))) : null;

    settle();
    root.replaceChildren(
      ...[
        ...head,
        // Someone the run doesn't wait for is told who it waits for, in the flow's words, and
        // nothing of the step.
        !mine(view) && view.waits_for_words?.length && make("p", { class: "note", text: `Waiting for someone who may ${view.waits_for_words.join(" or ")}.` }),
        view.problem && make("p", { class: "alert", text: view.problem }),
        fields.some(Boolean) && make("div", { class: "fields" }, ...fields),
        held.notice && make("p", { class: "alert", role: "alert", text: held.notice }),
        held.failed && make("p", { class: "alert", role: "alert", text: `This view couldn't check where the run is now. ${chat() ? "Ask the assistant to open it again." : "Open the run again."}` }),
        more,
        row.length && make("div", { class: "actions" }, ...row),
        note,
        ...asks,
        (held.busy || view.status === "working") && make("p", { class: "note", text: held.stopped && !held.busy ? "The run is still working. Open it again later." : "Working on it" }),
      ].filter(Boolean),
    );
  }

  /* ---------- Start ---------- */

  draw();
  // A view checks when it comes into view, so a long chat doesn't ask about all its views at
  // once. Where the page can't tell, the view counts as in view from the start.
  if (!held.seen)
    new IntersectionObserver((entries) => {
      const came = entries.at(-1).isIntersecting && !held.seen;
      held.seen = entries.at(-1).isIntersecting;
      if (came) look();
    }).observe(root);
  // A tab that comes back from the background looks at its working run again.
  document.addEventListener?.("visibilitychange", () => !hidden() && held.seen && held.following && check());
  ask("ui/initialize", { appInfo: { name: "mcp-flows-view", version: "0.1.0" }, appCapabilities: { availableDisplayModes: ["inline"] }, protocolVersion: "2026-01-26" })
    .then((result) => {
      held.host = { ...result?.hostCapabilities, context: result?.hostContext ?? {} };
      dress(result?.hostContext);
      send({ method: "ui/notifications/initialized", params: {} });
      new ResizeObserver(() => {
        const { width, height } = document.documentElement.getBoundingClientRect();
        send({ method: "ui/notifications/size-changed", params: { width: Math.ceil(width), height: Math.ceil(height) } });
      }).observe(document.documentElement);
    })
    .catch(() => fail("This client couldn't open the view."));
})();
