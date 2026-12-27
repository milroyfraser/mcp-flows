// The web page: the list of runs, and one run with its view and history. It holds no rules.
// The view is the same page an AI client shows (src/view), in a frame, and this page plays
// the client for it: it passes the view's calls on to the server. See src/web.js.
//
// Everything from a run is set as text, never as HTML.

(() => {
  const CODE = "mcp-flows/code";
  const STATUS = { waiting: "Waiting", working: "Working", needs_person: "Needs a person", ended: "Finished", unknown: "Can't be shown" };
  const base = location.pathname.replace(/\/+$/, "");
  const root = document.getElementById("page");
  // What's open: a run, or the form that starts a flow (`start`). `frame` holds its view.
  let open = null;
  let viewPage = null;
  let list = { runs: null, flows: null, more: 0, problem: "", you: "" };

  /* ---------- Talking to the server ---------- */

  async function api(path, body) {
    const response = await fetch(base + path, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    // Signed out: opening the page again leads to the sign-in.
    if (response.status === 401) location.reload();
    return { ok: response.ok, ...(await response.json()) };
  }
  // An answer of the server, as the result of a tool that the view knows.
  const resultOf = ({ ok, view, code, refused, message }) => (ok && view ? { structuredContent: { view }, _meta: { [CODE]: code } } : { isError: true, structuredContent: { refused, message: message ?? "Something went wrong." } });
  // A flow's start, as a view with one button. The button only works for a flow that can start with nothing.
  const formOf = ({ flow, title, fields }) => ({ structuredContent: { view: { run: `new:${flow}`, step: 0, flow: "Start a flow", state: "new", title, status: "waiting", fields: [], problem: fields.some(({ type }) => Array.isArray(type) || !type.endsWith("?")) ? "This flow starts with values, and a view takes them from a chat. This page has no chat yet, so start it from an AI client." : null, actions: [{ name: "start", label: "Start", fields, final: false, blocked: false }], text: title } } });

  /* ---------- Playing the client for the view ---------- */

  const toView = (here, message) => here === open && here.frame?.contentWindow?.postMessage({ jsonrpc: "2.0", ...message }, "*");
  // Gives the view a step as a new result. A view never takes a newer step by itself: its
  // host opens the run again, and on this page that is this. `step` is the step the view has.
  function give(here, answer) {
    if (answer.view) here.step = answer.view.step;
    toView(here, { method: "ui/notifications/tool-result", params: resultOf(answer) });
  }

  window.addEventListener("message", async ({ data, source }) => {
    const here = open;
    if (!here?.frame || source !== here.frame.contentWindow || data?.jsonrpc !== "2.0" || data.method === undefined) return;
    const { id, method, params } = data;
    if (method === "ui/initialize") toView(here, { id, result: { protocolVersion: "2026-01-26", hostInfo: { name: "mcp-flows-web", version: "0.1.0" }, hostCapabilities: {}, hostContext: { "mcp-flows/chat": false } } });
    else if (method === "ui/notifications/initialized") toView(here, { method: "ui/notifications/tool-result", params: here.first });
    else if (method === "ui/notifications/size-changed") here.frame.style.height = `${Math.max(0, Number(params?.height) || 0)}px`;
    else if (method === "tools/call") {
      try {
        const { result, newer } = await called(here, params.name, params.arguments ?? {});
        toView(here, { id, result });
        // The view asked where the run is, and it is at another step than the view has. The
        // view now says that its step is done. This page has nobody to ask for the run, so it
        // gives the view the newer step itself.
        if (newer) give(here, newer);
      } catch {
        toView(here, { id, error: { code: -32000, message: "The server didn't answer." } });
      }
    } else if (method === "ui/open-link") {
      if (/^https?:\/\//.test(params?.url)) window.open(params.url, "_blank", "noopener,noreferrer");
      toView(here, { id, result: {} });
    } else if (id !== undefined) toView(here, { id, result: {} });
  });

  async function called(here, name, { step, action, data, code }) {
    const isPress = name === "flows_press";
    // The form has nothing to look up.
    if (here.start && !isPress) return { result: here.first };
    here.busy += isPress;
    here.lost.hidden = true;
    try {
      const answer = here.start ? await api(`/flows/${encodeURIComponent(here.start)}`, { input: data ?? {} }) : await api(`/runs/${encodeURIComponent(here.run)}`, isPress ? { step, action, data, code } : undefined);
      if (here.start && answer.ok) {
        Object.assign(here, { start: null, run: answer.view.run });
        if (here === open) window.history.replaceState(null, "", `#run/${here.run}`);
      }
      took(here, answer);
      const moved = Boolean(answer.ok && answer.view) && answer.view.step !== here.step;
      // A view follows its own press, so the step that press led to is the one it has.
      if (isPress && moved) here.step = answer.view.step;
      return { result: resultOf(answer), newer: !isPress && moved ? answer : null };
    } catch (error) {
      // The run may have started all the same, and the form can't know.
      if (here.start) here.lost.hidden = false;
      throw error;
    } finally {
      here.busy -= isPress;
    }
  }

  // Keeps what the server said about the open run.
  function took(here, { history }) {
    if (!history || here !== open) return;
    const grew = history.length !== here.history?.length;
    here.history = history;
    if (grew) drawHistory(here);
  }

  // The run may move without this page: a time limit, an event, or the other door.
  async function look() {
    const here = open;
    if (document.hidden) return;
    if (!here) return loadList();
    if (here.start || here.busy || !here.frame || here.left) return;
    const answer = await api(`/runs/${encodeURIComponent(here.run)}`).catch(() => null);
    if (here !== open || here.busy) return;
    // The run went on, and this person has no part in it any more: the view and the history go.
    if (answer?.refused === "no_run") {
      here.left = true;
      here.history = [];
      drawHistory(here);
      return give(here, answer);
    }
    if (!answer?.ok) return;
    took(here, answer);
    if (answer.view && answer.view.step !== here.step) give(here, answer);
  }

  /* ---------- Drawing ---------- */

  function make(tag, { class: name, text, ...rest } = {}, ...children) {
    const element = document.createElement(tag);
    if (name) element.className = name;
    if (text !== undefined) element.textContent = text;
    for (const [key, value] of Object.entries(rest)) if (value !== undefined && value !== false) element.setAttribute(key, value === true ? "" : value);
    element.append(...children.filter(Boolean));
    return element;
  }
  const when = (time) => new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const top = () => make("p", { class: "over" }, make("a", { href: "#", text: "Flows" }));

  // A person's runs, in the order they matter to them. See `partOf` in engine.js.
  const GROUPS = [
    ["for_you", "Waiting for you"],
    ["started", "Started by you"],
    ["acted", "You acted on"],
    ["watching", "Watching"],
    ["finished", "Finished"],
  ];
  // What a run is about, where its flow says so: ", order 1004".
  const saidOf = (value) => (value !== null && typeof value === "object" ? (Number.isInteger(value.cents) && typeof value.currency === "string" ? `${(value.cents / 100).toFixed(2)} ${value.currency}` : JSON.stringify(value)) : String(value));
  const aboutOf = (run) => (run.about ?? []).map(({ label, value }) => `, ${label[0].toLowerCase()}${label.slice(1)} ${saidOf(value)}`).join("");
  const rowOf = (run) => make("li", {}, make("a", { href: `#run/${encodeURIComponent(run.id)}` }, make("span", { class: "name", text: `${run.flow}${aboutOf(run)}${run.group !== "for_you" && run.status === "waiting" ? "" : `: ${run.title}`}` }), make("span", { class: `status ${run.status}`, text: STATUS[run.status] ?? run.status }), make("span", { class: "note", text: `Started ${when(run.started_at)} by ${run.started_by}${run.group !== "for_you" && run.waits_for_words?.length ? `. Waits for someone who may ${run.waits_for_words.join(" or ")}` : ""}` })));

  function drawList() {
    const { runs, flows, more, problem, you } = list;
    root.replaceChildren(
      ...[
        make("p", { class: "over", text: "Flows" }),
        make("h1", { text: "Runs" }),
        problem && make("p", { class: "alert", role: "alert", text: problem }),
        flows?.length && make("h2", { text: "Start a flow" }),
        flows?.length && make("ul", { class: "rows" }, ...flows.map(({ flow, title, description }) => make("li", {}, make("a", { href: `#new/${encodeURIComponent(flow)}` }, make("span", { class: "name", text: title }), make("span", { class: "note", text: description }))))),
        !runs && !problem && make("h2", { text: "Your runs" }),
        !runs && !problem && make("p", { class: "note", text: "Opening the list" }),
        runs && !runs.length && make("h2", { text: "Your runs" }),
        runs && !runs.length && make("p", { class: "note", text: "You have no runs yet." }),
        ...GROUPS.flatMap(([group, heading]) => {
          const these = (runs ?? []).filter((run) => run.group === group);
          return these.length ? [make("h2", { text: heading }), make("ul", { class: "rows" }, ...these.map(rowOf))] : [];
        }),
        more > 0 && make("p", { class: "note", text: `${more} older ${more === 1 ? "run isn't" : "runs aren't"} shown.` }),
        you && make("p", { class: "note" }, `You're signed in as ${you}. `, make("a", { href: "#sign-out", text: "Sign out" })),
      ].filter(Boolean),
    );
  }

  async function loadList() {
    const before = JSON.stringify(list);
    try {
      const [runs, flows] = await Promise.all([api("/runs"), list.flows ? { ok: true, flows: list.flows } : api("/flows")]);
      list = runs.ok && flows.ok ? { runs: runs.runs, more: runs.more, flows: flows.flows, problem: "", you: flows.you ?? list.you } : { ...list, problem: runs.message ?? flows.message ?? "Something went wrong." };
    } catch {
      list = { ...list, problem: "The server didn't answer." };
    }
    // Drawing it again would take the place of whoever is going through it with the keyboard.
    if (!open && JSON.stringify(list) !== before) drawList();
  }

  function drawHistory(here) {
    const steps = (here.history ?? []).map(({ at, text, input, output, model, cost, ms }) => {
      const more = Object.entries({ input, output, model, cost, ms }).filter(([, value]) => value !== null && value !== undefined && (typeof value !== "object" || Object.keys(value).length));
      const detail = more.length && make("details", {}, make("summary", { text: "Details" }), make("pre", { text: more.map(([name, value]) => `${name}: ${typeof value === "object" ? JSON.stringify(value, null, 2) : value}`).join("\n") }));
      return make("li", {}, make("span", { class: "note", text: when(at) }), make("p", { class: "value", text }), detail);
    });
    here.steps.replaceChildren(...steps);
    here.heading.hidden = !steps.length;
  }

  // Opens what the address names: #run/<run>, #new/<flow>, or the list.
  async function route() {
    if (location.hash === "#sign-out") {
      await fetch(`${base}/sign-out`, { method: "POST" }).catch(() => {});
      return location.replace(base);
    }
    const [, kind, name] = /^#(run|new)\/(.+)$/.exec(location.hash) ?? [];
    let named = null;
    try {
      named = kind ? decodeURIComponent(name) : null;
    } catch {
      // Not an address this page made.
    }
    if (!named) {
      open = null;
      drawList();
      return loadList();
    }
    // A run that couldn't be opened is tried again.
    if (kind === "run" && open?.run === named && open.frame) return;
    const here = (open = { run: kind === "run" ? named : null, start: kind === "new" ? named : null, busy: 0, frame: null, first: null, step: null, history: null, heading: make("h2", { text: "History", hidden: true }), steps: make("ol", { class: "history" }), lost: make("p", { class: "alert", role: "alert", hidden: true }, "The answer didn't come back, so it may have started. Look at ", make("a", { href: "#", text: "the list of runs" }), " before you start it again.") });
    const place = make("div", {}, make("p", { class: "note", text: "Opening" }));
    root.replaceChildren(top(), place, here.lost, here.heading, here.steps);

    let problem = "";
    try {
      if (here.start) {
        if (!list.flows) await loadList();
        const flow = list.flows?.find(({ flow: one }) => one === here.start);
        if (flow) here.first = formOf(flow);
        else problem = list.problem || "There's no such flow.";
      } else {
        const answer = await api(`/runs/${encodeURIComponent(here.run)}`);
        if (here !== open) return;
        took(here, answer);
        if (answer.ok && answer.view) Object.assign(here, { first: resultOf(answer), step: answer.view.step });
        else problem = answer.message ?? "Something went wrong.";
      }
    } catch {
      problem = "The server didn't answer.";
    }
    try {
      if (!problem) viewPage ??= await (await fetch(`${base}/view`)).text();
    } catch {
      problem = "The server didn't answer.";
    }
    if (here !== open) return;
    if (problem) return place.replaceChildren(make("p", { class: "alert", role: "alert", text: problem }));
    // The frame may run the view's script and nothing else, and it can't reach into this page.
    here.frame = make("iframe", { class: "view", title: "The view of this run", sandbox: "allow-scripts", srcdoc: viewPage });
    place.replaceChildren(here.frame);
  }

  window.addEventListener("hashchange", route);
  setInterval(() => look().catch(() => {}), 5000);
  route();
})();
