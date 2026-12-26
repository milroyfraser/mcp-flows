// Draws the card of a run, and sends its buttons to the server. It holds no rules: the server
// says what to show and which buttons there are, and checks every press again.
//
// It talks to the client with JSON messages between windows, as the MCP Apps spec of
// 2026-01-26 says. Everything from a run is set as text, never as HTML.

(() => {
  const CODE = "mcp-flows/code";
  const root = document.getElementById("card");
  const held = { view: null, code: null, phase: "loading", notice: "", edits: {}, open: null, more: {}, busy: false, host: {} };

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
    if (moved) Object.assign(held, { edits: {}, open: null, more: {}, editing: false });
    return true;
  }
  // The run went on, and this person has no part in it any more. What the card held of it goes,
  // with its buttons. Gives true when that's what the server said.
  function left(result) {
    if (result?.structuredContent?.refused !== "no_run" || !held.view) return false;
    Object.assign(held, { view: { ...held.view, fields: [], actions: [], problem: null, waits_for: [], text: "" }, code: null, notice: "This run has moved on. It's no longer with you.", edits: {}, open: null, more: {}, editing: false });
    draw();
    return true;
  }
  const refusal = (result) => result?.structuredContent?.message ?? result?.content?.find(({ type }) => type === "text")?.text ?? "Something went wrong.";

  // The first result can be old: a client shows it again when someone opens an old chat. So the
  // card always asks where the run is now.
  async function first(result) {
    if (!take(result)) return left(result) || fail(refusal(result));
    draw();
    await refresh();
  }
  async function refresh() {
    try {
      const { run, step } = held.view;
      const result = await call("flows_open", { run });
      // Someone pressed a button while this was on its way.
      if (held.busy || held.view.run !== run || held.view.step !== step) return;
      if (take(result)) draw();
      else left(result);
    } catch {
      // The card it has still works, or the server will say why not.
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
      if (take(result)) tell(result);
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
    if (outdated) await refresh();
  }

  // Lets the model know what happened, in the words meant for it. The code stays here.
  function tell(result) {
    if (held.host.updateModelContext) ask("ui/update-model-context", { content: result.content }).catch(() => {});
  }

  /* ---------- Values ---------- */

  const base = (type) => (typeof type === "string" ? type.replace("?", "") : "set");
  const optional = (type) => typeof type === "string" && type.endsWith("?");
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
  // What a field starts as, as the text in its box.
  const asInput = (type, value) => (value === undefined ? (base(type) === "boolean" ? false : "") : base(type) === "money" ? moneyText(value) : base(type) === "boolean" ? value : String(value));
  // What a box holds, as data, or null when it isn't a number and should be. An amount never
  // goes through a fraction, so cents stay exact.
  function asData(type, text, before) {
    const kind = base(type);
    if (kind === "boolean") return text;
    if (text === "" && (optional(type) || !["string", "text"].includes(kind))) return undefined;
    if (kind === "integer" || kind === "number") {
      const number = Number(text);
      return (kind === "integer" ? Number.isSafeInteger(number) : Number.isFinite(number)) ? number : null;
    }
    if (kind !== "money") return text;
    // "12.50" keeps the currency the card knows. "12.50 USD" names another one.
    const [, minus, whole, part = "", named] = /^(-?)(\d+)(?:[.,](\d+))?(?:\s*([A-Za-z]{3}))?$/.exec(text.trim()) ?? [];
    const currency = named?.toUpperCase() ?? before?.currency ?? "EUR";
    // Three letters are only a currency when they are the code of one.
    if (named && !Intl.supportedValuesOf("currency").includes(currency)) return null;
    const places = digits(currency);
    if (whole === undefined || part.length > places) return null;
    return { cents: Number(`${minus}${whole}${part.padEnd(places, "0")}`), currency };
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
  const editorOf = ({ fields, actions }, shape) => actions.find((action) => action.fields.length && action.fields.every(({ name }) => shape.has(name))) ?? null;

  function box(field, value, change, where, currency) {
    const id = `${where}-${field.name}`;
    const kind = base(field.type);
    const common = { id, disabled: held.busy, on: { input: (event) => change(kind === "boolean" ? event.target.checked : event.target.value) } };
    let input;
    if (kind === "text") input = make("textarea", { ...common, maxlength: 50000 });
    else if (kind === "set" && field.type.length <= MOST_CHIPS) return choices(field, value, change, id);
    else if (kind === "set") input = make("select", common, make("option", { value: "", text: "Choose" }), ...field.type.map((one) => make("option", { value: one, text: one })));
    else input = make("input", { ...common, type: { boolean: "checkbox", url: "url", date: "date" }[kind] ?? "text", ...(["integer", "number", "money"].includes(kind) ? { inputmode: "decimal" } : {}), ...(kind === "string" ? { maxlength: 500 } : {}) });
    if (kind === "boolean") input.checked = value;
    else input.value = value;
    return make("div", { class: "field" }, make("label", { class: "label", for: id, text: currency ? `${field.label} (${currency})` : field.label }), input);
  }

  // A few choices are tiles, some more are chips, and a long list is a drop-down (see `box`).
  // Each one is a radio button underneath, so the keyboard and a screen reader work as usual.
  function choices(field, value, change, id) {
    const one = (choice) => make("label", { class: "choice" }, make("input", { type: "radio", name: id, value: choice, checked: choice === value, disabled: held.busy, on: { change: () => change(choice) } }), make("span", { text: choice }));
    const group = make("div", { class: field.type.length <= MOST_TILES ? "tiles" : "chips", role: "radiogroup", "aria-labelledby": `${id}-label` }, ...field.type.map(one));
    return make("div", { class: "field" }, make("span", { class: "label", id: `${id}-label`, text: field.label }), group);
  }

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
  function picks(field, chosen, id, buttons, action, say) {
    const one = (choice) => {
      const button = make("button", { type: "button", class: "choice", text: choice, on: action.final ? {} : { click: () => chosen(choice) } });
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

    const now = new Map(view.fields.map((field) => [field.name, field.value]));
    // A new amount is in the currency the card already shows, and in EUR on a card with none.
    const usual = view.fields.find((field) => base(field.type) === "money" && field.value)?.value.currency ?? "EUR";
    const currencyOf = (field) => (base(field.type) === "money" ? (now.get(field.name)?.currency ?? usual) : undefined);
    const editor = editorOf(view, new Set(view.fields.map(({ name }) => name)));
    const edited = new Map(editor?.fields.map((field) => [field.name, field]) ?? []);
    const textOf = (field) => held.edits[field.name] ?? asInput(field.type, now.get(field.name));
    const isDirty = () => Object.entries(held.edits).some(([name, text]) => text !== asInput(edited.get(name).type, now.get(name)));
    const dataOf = (fields, texts) => Object.fromEntries(fields.map((field) => [field.name, asData(field.type, texts(field), { currency: currencyOf(field) })]).filter(([, value]) => value !== undefined));
    const sendIt = (action, all, texts) => {
      // While editing, a fact that had nothing in it and wasn't touched is not sent at all.
      const blank = ({ name }) => action === editor && now.get(name) === undefined && held.edits[name] === undefined;
      const fields = all.filter((field) => !(blank(field) && optional(field.type)));
      const data = dataOf(fields, texts);
      for (const field of fields) if (blank(field) && data[field.name] === "") delete data[field.name];
      const empty = fields.find(({ name, type }) => data[name] === undefined && !optional(type));
      const wrong = fields.find(({ name }) => data[name] === null);
      if (!empty && !wrong) return press(action, data);
      if (empty) held.notice = `${empty.label}: ${base(empty.type) === "set" ? "choose one" : "fill this in"}.`;
      else held.notice = `${wrong.label}: write ${{ integer: "a whole number, such as 12", money: "an amount, such as 12.50 or 12.50 USD" }[base(wrong.type)] ?? "a number, such as 12.50"}.`;
      draw();
    };

    // Typing only changes which buttons work. Drawing again would lose the place in the text.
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
      const dirty = isDirty();
      // A press sends what was saved, so with changes on the card only saving or stopping works.
      for (const { button, action } of buttons) button.disabled = held.busy || (action === editor ? !dirty : action.blocked || (dirty && action.name !== "cancel") || (action.final && !held.code));
      const quoted = (actions, word) => actions.map(({ label }) => `"${label}"`).join(` ${word} `);
      const next = view.actions.filter((action) => action !== editor && action.name !== "cancel" && !action.blocked);
      const final = next.filter((action) => action.final);
      // A button that is switched off says why, in its own tip and in the note.
      const closed = view.actions.filter((action) => action !== editor && action.blocked);
      const why = closed.length ? `${quoted(closed, "and")} ${closed.length > 1 ? "aren't" : "isn't"} possible as things stand.` : "";
      for (const { button, action } of buttons) button.title = action !== editor && action.blocked ? "Not possible as things stand." : "";
      note.textContent = waits ? waits.text : editing ? "" : dirty ? `Save your changes first${next.length ? `, then you can choose ${quoted(next, "or")}` : ""}.` : [final.length ? `${quoted(final, "and")} can't be undone. Press and hold, or press twice.` : "", why].filter(Boolean).join(" ");
      note.hidden = !note.textContent;
    };

    // The card shows what there is to read. The boxes only come when the person asks to edit.
    const editing = Boolean(editor) && held.editing === true;
    const fields = view.fields.map((field) => (editing && edited.has(field.name) ? box({ ...edited.get(field.name), label: field.label }, textOf(edited.get(field.name)), (text) => ((held.edits[field.name] = text), settle()), "edit", currencyOf(edited.get(field.name))) : plain(field)));
    const onward = view.actions.filter((action) => action !== editor && action.name !== "cancel");
    const main = onward.find(({ final }) => final) ?? onward.find((action) => !action.fields.length || onward.length === 1) ?? null;
    // When filling something in is the only way on, the card shows those boxes at once.
    const form = onward.length === 1 && onward[0].fields.length ? onward[0] : null;
    const filled = (field) => held.more[field.name] ?? asInput(field.type, now.get(field.name));
    const boxes = (action) => action.fields.map((field) => box(field, filled(field), (text) => (held.more[field.name] = text), "more", currencyOf(field)));
    // One choice out of a short list needs no button of its own. See `picks`.
    const quick = form && form.fields.length === 1 && base(form.fields[0].type) === "set" && form.fields[0].type.length <= MOST_CHIPS ? form : null;
    if (quick) fields.push(picks(quick.fields[0], (choice) => sendIt(quick, quick.fields, () => choice), "more", buttons, quick, say));
    else if (form) fields.push(...boxes(form));
    const row = view.actions.filter((action) => action !== quick && (!editing || action === editor)).map((action) => {
      if (action === editor && !editing) return make("button", { type: "button", disabled: held.busy, text: "Edit", on: { click: () => ((held.editing = true), draw()) } });
      const opens = action.fields.length > 0 && action !== editor && action !== form;
      const work = () => {
        if (action === form) return sendIt(form, form.fields, filled);
        if (opens) return Object.assign(held, { open: held.open === action.name ? null : action.name, more: {} }), draw();
        return action === editor ? sendIt(action, editor.fields, textOf) : press(action, {});
      };
      const button = make("button", { type: "button", class: action === main || (editing && action === editor) ? "main" : undefined, text: action.label, "aria-expanded": opens ? String(held.open === action.name) : undefined, on: action.final && !opens ? {} : { click: work } });
      if (action.final && !opens) onHold(button, work, say);
      buttons.push({ button, action });
      return button;
    });

    if (editing) row.push(make("button", { type: "button", disabled: held.busy, text: "Don't change", on: { click: () => (Object.assign(held, { editing: false, edits: {} }), draw()) } }));

    let more = null;
    const opened = !editing && view.actions.find(({ name }) => name === held.open);
    if (opened) {
      const go = make("button", { type: "button", class: "main", disabled: held.busy, text: opened.label, on: opened.final ? {} : { click: () => sendIt(opened, opened.fields, filled) } });
      if (opened.final) onHold(go, () => sendIt(opened, opened.fields, filled), say);
      more = make("div", { class: "more" }, make("div", { class: "fields" }, ...boxes(opened)), make("div", { class: "actions" }, go));
    }

    settle();
    root.replaceChildren(
      ...[
        make("p", { class: "over", text: view.flow }),
        make("h1", { text: view.title }),
        // Someone the run doesn't wait for is told who it waits for, and nothing of the step.
        view.group !== "for_you" && view.waits_for?.length && make("p", { class: "note", text: `Waiting for ${view.waits_for.join(" or ")}.` }),
        view.problem && make("p", { class: "alert", text: view.problem }),
        fields.some(Boolean) && make("div", { class: "fields" }, ...fields),
        held.notice && make("p", { class: "alert", role: "alert", text: held.notice }),
        row.length && make("div", { class: "actions" }, ...row),
        more,
        note,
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
