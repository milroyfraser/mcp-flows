// Draws the card of a run, and sends its buttons to the server. It holds no rules: the server
// says what to show and which buttons there are, and checks every press again.
//
// It talks to the client with JSON messages between windows, as the MCP Apps spec of
// 2026-01-26 says. Everything from a run is set as text, never as HTML.

(() => {
  const CODE = "mcp-flows/code";
  const root = document.getElementById("card");
  // `checking` is true until the server has said where the run is now: until then the buttons are off.
  const held = { view: null, code: null, phase: "loading", notice: "", busy: false, checking: false, host: {} };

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
  const call = (name, input) => ask("tools/call", { name, arguments: input });

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.data?.jsonrpc !== "2.0") return;
    const { id, method, params, result, error } = event.data;
    if (method === undefined) {
      const { done, fail } = waiting.get(id) ?? {};
      waiting.delete(id);
      if (error) fail?.(new Error(error.message));
      else done?.(result);
    } else if (id !== undefined) {
      // The client may ask whether the card is there, and say that it's about to go.
      if (method === "ping" || method === "ui/resource-teardown") send({ id, result: {} });
      else send({ id, error: { code: -32601, message: "Not supported" } });
    } else if (method === "ui/notifications/tool-result") {
      first(params);
    } else if (method === "ui/notifications/tool-cancelled") {
      fail("This was stopped before the card was ready.");
    } else if (method === "ui/notifications/host-context-changed") {
      dress(params);
    }
  });

  function dress({ theme, styles } = {}) {
    if (theme === "light" || theme === "dark") document.documentElement.style.setProperty("color-scheme", theme);
    for (const [name, value] of Object.entries(styles?.variables ?? {})) if (name.startsWith("--") && typeof value === "string") document.documentElement.style.setProperty(name, value);
  }

  /* ---------- What the card holds ---------- */

  function fail(message) {
    held.notice = message;
    if (!held.view) held.phase = "error";
    draw();
  }

  // Gives true when the result is a card, and false when the server refused.
  function take(result) {
    const view = result?.structuredContent?.view;
    if (!view || result.isError) return false;
    const moved = held.view?.run !== view.run || held.view?.step !== view.step;
    Object.assign(held, { view, code: result._meta?.[CODE] ?? (moved ? null : held.code), phase: view.status === "ended" ? "done" : "ready" });
    return true;
  }
  // The run went on, and this person has no part in it any more. What the card held of it goes,
  // with its buttons. Gives true when that's what the server said.
  function left(result) {
    if (result?.structuredContent?.refused !== "no_run" || !held.view) return false;
    Object.assign(held, { view: { ...held.view, fields: [], actions: [], problem: null, waits_for: [], waits_for_words: [], text: "" }, code: null, notice: "This run has moved on. It's no longer with you." });
    draw();
    return true;
  }
  const refusal = (result) => result?.structuredContent?.message ?? result?.content?.find(({ type }) => type === "text")?.text ?? "Something went wrong.";

  // The first result can be old: a client shows it again when someone opens an old chat. So the
  // card always asks where the run is now.
  async function first(result) {
    if (!take(result)) return left(result) || fail(refusal(result));
    held.checking = true;
    draw();
    await refresh();
  }
  async function refresh() {
    try {
      const { run, step } = held.view;
      const result = await call("flows_open", { run });
      // Someone pressed a button while this was on its way.
      if (held.busy || held.view.run !== run || held.view.step !== step) return;
      if (held.checking) Object.assign(held, { checking: false, notice: "" });
      if (take(result)) draw();
      else if (!left(result)) draw();
    } catch {
      // Nobody can say where the run is, so a button here may be an old one. They stay off.
      if (held.checking) held.notice = "This card couldn't check where the run is now. Ask the assistant to open it again.";
      draw();
    }
  }

  async function press(action, data) {
    if (held.busy) return;
    Object.assign(held, { busy: true, notice: "" });
    draw();
    const { run, step } = held.view;
    let outdated = false;
    try {
      const result = await call("flows_press", { run, step, action: action.name, ...(Object.keys(data).length ? { data } : {}), code: held.code ?? "" });
      if (take(result)) tell(result, action);
      else {
        held.notice = refusal(result);
        outdated = ["outdated_card", "run_moved", "too_late"].includes(result?.structuredContent?.refused);
      }
    } catch {
      held.notice = "The answer didn't come back. Check where the run is before you press again.";
      outdated = true;
    }
    held.busy = false;
    draw();
    // A card that came in while the press was on its way still has to be checked.
    if (outdated || held.checking) await refresh();
  }

  // Lets the model know what happened, in the words meant for it. The code stays here.
  // Then it says in the chat what the person did, so the assistant answers without being asked.
  // A client that knows neither says no, and the card goes on.
  function tell(result, action) {
    const said = { type: "text", text: `I pressed "${action.label}" on the card.` };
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

  // The action that changes what the card shows: each of its fields is on the card.

  // A step that can't be undone asks for more than a tap. The person presses and holds, and the
  // button fills while they do. Enter or the space bar, held down, does the same. Someone who
  // can't hold a button presses it twice: the first press only makes it ready, and `say` puts
  // that on the card. A slip of the finger does nothing, and a double click is one press.
  // A button doesn't stay ready for long, so two slips far apart do nothing either.
  // Everything else is a plain tap.
  function onHold(button, work, say) {
    const label = button.textContent;
    let timer = null;
    // When the first of two presses came, and the clock that ends the wait for the second.
    let ready = null;
    let wait = null;
    const stop = () => (clearTimeout(timer), (timer = null), button.classList.remove("holding"));
    // Drawing the card again replaces the button, and nothing counts on a button that is gone,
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

  function draw() {
    const { view, phase } = held;
    if (!view) {
      root.className = phase;
      root.replaceChildren(phase === "error" ? make("p", { class: "alert", role: "alert", text: held.notice }) : make("p", { class: "over", text: "Opening the card" }));
      return;
    }
    root.className = view.status;

    // A card has no boxes to type in. What a choice needs comes from the chat: the AI client
    // proposes the values, the card shows them here, and the person's press sends them.
    const draft = view.draft ?? null;
    const proposed = draft ? (view.actions.find(({ name }) => name === draft.action) ?? null) : null;
    const onward = view.actions.filter((action) => action.name !== "cancel");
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
        button.disabled = held.busy || held.checking || action.blocked || !ready(action) || (action.final && !held.code);
        // A button that is switched off says why, in its own tip and in the note.
        button.title = action.blocked ? "Not possible as things stand." : !ready(action) ? "Needs something from you first. Tell the assistant." : "";
      }
      const quoted = (actions, word) => actions.map(({ label }) => `"${label}"`).join(` ${word} `);
      const final = onward.filter((action) => action.final && !action.blocked && ready(action) && held.code);
      const closed = view.actions.filter((action) => action.blocked);
      const why = closed.length ? `${quoted(closed, "and")} ${closed.length > 1 ? "aren't" : "isn't"} possible as things stand.` : "";
      note.textContent = waits ? waits.text : [final.length ? `${quoted(final, "and")} can't be undone. Press and hold, or press twice.` : "", why].filter(Boolean).join(" ");
      note.hidden = !note.textContent;
    };

    const fields = view.fields.map(plain);
    const main = (proposed !== quick && proposed && ready(proposed) && proposed) || onward.find(({ final }) => final) || onward.find((action) => !action.fields.length || onward.length === 1) || null;
    if (quick) fields.push(picks(quick.fields[0], (choice) => press(quick, { [quick.fields[0].name]: choice }), "more", buttons, quick, say, proposed === quick ? draft.fields[0]?.value : undefined));
    const row = view.actions
      .filter((action) => action !== quick)
      .map((action) => {
        // The press sends exactly the values the card shows for this choice.
        const work = () => press(action, action === proposed ? Object.fromEntries(draft.fields.map(({ name, value }) => [name, value])) : {});
        const button = make("button", { type: "button", class: action === main ? "main" : undefined, text: action.label, on: action.final ? {} : { click: work } });
        if (action.final) onHold(button, work, say);
        buttons.push({ button, action });
        return button;
      });
    // A choice that still needs something says what, one line each. It comes through the chat.
    const asks = view.actions.filter((action) => !action.blocked && !ready(action)).map((action) => make("p", { class: "note ask", text: `"${action.label}" ${action === proposed ? "still needs" : "needs"}: ${(action === proposed ? draft.missing : action.fields).map(({ label }) => label).join(", ")}. Tell the assistant.` }));
    // What was proposed in the chat, under the name of the choice it is for.
    const more = proposed && proposed !== quick ? make("div", { class: "more" }, make("p", { class: "label", text: `${proposed.label}, with:` }), make("div", { class: "fields" }, ...draft.fields.map((field) => plain(field) ?? make("div", { class: "field" }, make("span", { class: "label", text: field.label }), make("p", { class: "value", text: "(empty)" }))))) : null;

    settle();
    root.replaceChildren(
      ...[
        make("p", { class: "over", text: view.flow }),
        make("h1", { text: view.title }),
        // Someone the run doesn't wait for is told who it waits for, and nothing of the step.
        view.group !== "for_you" && view.waits_for_words?.length && make("p", { class: "note", text: `Waiting for someone who may ${view.waits_for_words.join(" or ")}.` }),
        view.problem && make("p", { class: "alert", text: view.problem }),
        fields.some(Boolean) && make("div", { class: "fields" }, ...fields),
        held.notice && make("p", { class: "alert", role: "alert", text: held.notice }),
        more,
        row.length && make("div", { class: "actions" }, ...row),
        note,
        ...asks,
        held.busy && make("p", { class: "note", text: "Working on it" }),
      ].filter(Boolean),
    );
  }

  /* ---------- Start ---------- */

  draw();
  ask("ui/initialize", { appInfo: { name: "mcp-flows-card", version: "0.1.0" }, appCapabilities: { availableDisplayModes: ["inline"] }, protocolVersion: "2026-01-26" })
    .then((result) => {
      held.host = result?.hostCapabilities ?? {};
      dress(result?.hostContext);
      send({ method: "ui/notifications/initialized", params: {} });
      new ResizeObserver(() => {
        const { width, height } = document.documentElement.getBoundingClientRect();
        send({ method: "ui/notifications/size-changed", params: { width: Math.ceil(width), height: Math.ceil(height) } });
      }).observe(document.documentElement);
    })
    .catch(() => fail("This client couldn't open the card."));
})();
