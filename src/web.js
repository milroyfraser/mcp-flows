// The web page: the second door to the same runs, for a person with no AI client. It lists the
// runs, shows a run's view and history, and sends the view's buttons to the engine.
//
// There's no model on this side, so the view's code may go to the page. A person signs in
// here with their key, in the browser (login.js), so nothing an AI client holds opens it.
//
// These come after /flows:
//
//   GET  /                  the page
//   GET  /view              the view's page, which the page puts in a frame
//   GET  /runs              the newest runs
//   GET  /runs/<run>        a run: its view, the view's code and its history
//   POST /runs/<run>        a press: { step, action, data, code }
//   GET  /flows         the flows this person may start
//   POST /flows/<name>  starts one: { input }

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readView } from "./view.js";
import { press } from "./engine.js";
import { newestOf } from "./manifest.js";
import { Refusal } from "./refusal.js";

const MOST_RUNS = 100;
const read = (name) => readFileSync(join(import.meta.dirname, name), "utf8");

export const readPage = () => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Flows</title>
<style>
${read("view/page.css")}${read("web/page.css")}</style>
</head>
<body>
<main id="page"></main>
<script>
${read("web/page.js")}</script>
</body>
</html>
`;

// Only the scripts and the styles of these pages themselves may run, and nothing from outside.
// The view's frame is filled by the page, so the page's rules count there too.
const marks = (pages, tag) => pages.flatMap((html) => [...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map(([, text]) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`)).join(" ");
export const policyOf = (...pages) => `default-src 'none'; script-src ${marks(pages, "script")}; style-src ${marks(pages, "style")}; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

const words = (name) => name[0].toUpperCase() + name.slice(1).replaceAll("_", " ");

// One step of the history, in a sentence.
// A choice is named by the words on its button, not by its name in the file.
// A move that forgot steps says which, and whether a handover ended with it.
function lineOf({ kind, who, name, from_state: from, to_state: to, problem, model, via, input }, placeOf, labelOf, namesOf) {
  if (kind === "start") return `${who} started it${name ? `, on ${name}` : ""}.`;
  if (kind === "action" && who === "system") return `Chose "${labelOf(from, name)}" by itself, because the run was handed over.`;
  if (kind === "action") return `${who} chose "${labelOf(from, name)}", ${via === "view" ? "on the view" : "as text passed on by a model"}.`;
  if (kind === "move" && to === "cancelled") return `${who} cancelled it.`;
  if (kind === "move") {
    const forgot = Array.isArray(input?.forgot) && input.forgot.length ? ` What ${namesOf(input.forgot)} gave before no longer counts.` : "";
    // An older line only says `true`: then what was forgotten tells which of the two it was.
    const why = input?.handover_ended === true ? (forgot ? "forgot" : "came_back") : input?.handover_ended;
    const over = !why ? "" : why === "forgot" ? " The run no longer goes on without a person: the handover covered what was forgotten." : " The run no longer goes on without a person: it came back to a step the handover had let pass once.";
    return `${name === "on_timeout" ? "Nobody answered in time, so it went" : "Went"} ${placeOf(to)}.${forgot}${over}`;
  }
  if (kind === "tool" && !problem) return `${name} did its work${model ? `, with ${model}` : ""}.`;
  // A run that needs a person no longer goes on without one.
  return kind === "problem" && input?.handover_ended ? `${problem} The handover is over: the run needed a person.` : problem;
}

export function createWeb({ engine, onProblem = () => {} }) {
  const page = readPage();
  const viewPage = readView();
  const policy = policyOf(page, viewPage);
  const html = (text) => ({ status: 200, type: "text/html; charset=utf-8", text, policy });
  const json = (status, value) => ({ status, type: "application/json", text: JSON.stringify(value) });

  const startable = (user) => [...newestOf(engine.flows()).values()].filter(({ manifest }) => manifest.starts?.some((permission) => user.permissions.includes(permission)));

  function listed({ run, group }, user) {
    const { id, started_by, started_at, changed_at, ended_at } = run;
    const base = { id, group, started_by, started_at, changed_at, ended_at };
    try {
      const { view } = engine.show(id, user);
      return { ...base, flow: view.flow, title: view.title, status: view.status, about: view.about, waits_for: view.waits_for, waits_for_words: view.waits_for_words };
    } catch {
      return { ...base, flow: run.flow, title: "Its flow version isn't loaded", status: "unknown", about: [], waits_for: [], waits_for_words: [] };
    }
  }

  function opened(id, user) {
    const run = engine.run(id);
    const definition = engine.flows().find(({ manifest }) => manifest.flow === run.flow && manifest.version === run.version);
    const states = definition?.manifest.states ?? {};
    // The words of a choice at a step: the view's own label, or the name with spaces. The three
    // choices every run has keep the words their buttons have.
    const own = (from, name) => (from && Object.hasOwn(from, name) ? from[name] : undefined);
    const labelOf = (state, action) => own(definition?.views[own(states, state)?.view]?.labels, action) ?? own({ try_again: "Try again", hand_over: "Let it run without me" }, action) ?? words(action);
    const titleOf = (state) => own(states, state)?.title ?? own({ needs_person: "Needs a person", cancelled: "Cancelled" }, state) ?? state;
    // Where a move went. A step that waits for someone else is a question to that person, so
    // whoever can't answer it reads who the run waited for, as the open step tells them too.
    const placeOf = (full) => (state) => {
      const { type } = own(states, state) ?? {};
      const whos = [...new Set(definition?.manifest.lines.filter((line) => line.from === state && line.action !== undefined).map(({ permission }) => permission) ?? [])];
      // A step that waits for nobody, only for its time, is nobody's question.
      if (full || type !== "wait" || !whos.length || whos.some((permission) => user.permissions.includes(permission))) return `to "${titleOf(state)}"`;
      return `on to wait for someone who may ${whos.map((permission) => definition.manifest.permissions[permission]).join(" or ")}`;
    };
    // The steps a move forgot, by their titles. Someone who doesn't see the steps reads only that there were some.
    const namesOf = (full) => (steps) => (full ? steps.map((step) => `"${titleOf(step)}"`).join(", ") : "earlier steps");
    // What went in and out of each step is for the people who see the step itself.
    // `seen` is the last line this person saw in full when they made a choice. See `seen_to`.
    const historyFor = (all, seen = null) =>
      engine.history(id).map((entry) => {
        const full = all || (seen !== null && entry.id <= seen);
        const { id: number, at, kind, input, output, model, cost, ms } = entry;
        // What went wrong can quote what a tool was given, so it's part of the step.
        const line = { id: number, at, kind, text: !full && entry.problem ? `Something went wrong at this step.${input?.handover_ended ? " The handover is over: the run needed a person." : ""}` : lineOf(entry, placeOf(full), labelOf, namesOf(full)) };
        return full ? { ...line, input, output, model, cost, ms } : line;
      });
    try {
      const shown = engine.show(id, user);
      const { detailed, seen_to: seen, ...rest } = shown;
      return { ...rest, history: historyFor(detailed, seen) };
    } catch (error) {
      if (error instanceof Refusal && error.code === "version_missing") return { view: null, message: error.message, history: historyFor(false) };
      throw error;
    }
  }

  async function answer(method, path, body, user) {
    if (method === "GET" && (path === "" || path === "/")) return html(page);
    if (method === "GET" && path === "/view") return html(viewPage);
    const [, kind, name] = /^\/(runs|flows)(?:\/([^/]+))?$/.exec(path) ?? [];
    if (!kind || (method === "POST" && !name)) throw new Refusal(404, "not_found", "There's no such page.");
    const id = name && decodeURIComponent(name);

    if (method === "GET" && kind === "flows" && !id) {
      const fields = (shape) => Object.entries(shape).map(([field, type]) => ({ name: field, label: words(field), type }));
      return json(200, { you: user.id, flows: startable(user).map(({ manifest: { flow, title, description, input } }) => ({ flow, title, description, fields: fields(input) })) });
    }
    if (method === "GET" && kind === "runs" && !id) {
      const all = engine.runsOf(user);
      return json(200, { runs: all.slice(0, MOST_RUNS).map((one) => listed(one, user)), more: Math.max(0, all.length - MOST_RUNS) });
    }
    if (method === "GET" && kind === "runs") return json(200, opened(id, user));
    if (method !== "POST") throw new Refusal(404, "not_found", "There's no such page.");

    let sent;
    try {
      sent = JSON.parse(body);
    } catch {
      sent = null;
    }
    if (sent === null || typeof sent !== "object" || Array.isArray(sent)) throw new Refusal(400, "bad_request", "The request must be JSON.");
    if (kind === "flows") {
      const definition = startable(user).find(({ manifest }) => manifest.flow === id);
      if (!definition) throw new Refusal(404, "no_flow", "There's no such flow.");
      const { flow, version } = definition.manifest;
      const run = await engine.start({ flow, version, input: sent.input ?? {}, user });
      return json(200, opened(run.id, user));
    }
    const { step, action, data, code } = sent;
    await press(engine, { run: id, step, action, data, code, user });
    return json(200, opened(id, user));
  }

  // Gives { status, type, text, policy }. `path` is what comes after /flows, `body` is text
  // and `user` is who is signed in. What went wrong is said in words a person can use, and
  // the rest stays here.
  return async function web({ method, path, body, user }) {
    try {
      return await answer(method, path, body, user);
    } catch (error) {
      if (error instanceof URIError) return json(404, { refused: "not_found", message: "There's no such page." });
      if (error instanceof Refusal) return json(error.status, { refused: error.code, message: error.message });
      onProblem(error);
      return json(500, { refused: "failed", message: "Something went wrong on the server." });
    }
  };
}
