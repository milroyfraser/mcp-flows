// Runs flows. The map decides where a run can go, code rules decide which way it goes, and
// a person decides at a view. Every move is checked here, whatever a client shows.
//
// A tool is never repeated by itself. When one fails, or the program stops while one runs, the
// run goes to needs_person, because only a person can find out whether the work was done.
//
// Each view has a code for one person and one step. A press that leads to something that can't
// be undone needs it. The code goes to the view alone, so a model that passes on an answer as
// text can't make such a press.

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createCandidates } from "./candidates.js";
import { newestOf } from "./manifest.js";
import { duration, firstChoices, handedSteps, isFinal, isPersons, markOf } from "./map.js";
import { askModel } from "./model.js";
import { Refusal } from "./refusal.js";
import { cleaned, valueProblems } from "./shape.js";

const TOOL_LIMIT = 60_000;
const MOST_VISITS = 20;
// How much may happen without a person in an environment. Whoever installs picks one.
export const LEVELS = ["ask", "hand_over"];
export const limitOf = (tool) => (tool.time_limit ? duration(tool.time_limit) : TOOL_LIMIT);

// Anything can be thrown, also nothing at all.
const reasonOf = (error) => error?.message || (error == null ? "it gave no reason." : String(error));

// `environment` is { name, connections, longest_wait, ollama, level }. `longest_wait`, such as
// "10s", makes every wait short, for the sandbox. `ollama` is the address of the models on this
// computer. `level` says how much may happen without a person here: "ask", the default, asks at
// every step that waits, and "hand_over" lets a person hand a run over (see handOver). The flow
// file never changes between environments.
//
// `ask` puts one question to a model. Only a test or the sandbox gives another one.
export function createEngine({ store, environment, flows, now = Date.now, mostVisits = MOST_VISITS, ask = askModel }) {
  // Or sandbox runs could be carried out for real.
  if (store.environment !== environment.name) throw new Refusal(409, "wrong_environment", `The database belongs to the ${store.environment} environment, not ${environment.name}.`);
  const known = new Map();
  for (const definition of flows) {
    const { flow, version } = definition.manifest;
    if (known.has(`${flow}@${version}`)) throw new Refusal(422, "version_twice", `${flow} ${version} is there twice.`);
    for (const [name, tool] of Object.entries(definition.tools)) {
      for (const connection of tool.connections ?? []) if (!environment.connections?.[connection]) throw new Refusal(422, "no_connection", `${name} needs the connection ${connection}, which ${environment.name} doesn't have.`);
    }
    known.set(`${flow}@${version}`, definition);
  }
  // Which flow each event starts. One event starts one run, so only one flow can want it.
  const wanted = new Map();
  const eventKey = (connection, type) => JSON.stringify([connection, type]);
  for (const definition of newestOf(flows).values()) {
    const { flow, starts_on: on } = definition.manifest;
    if (!on) continue;
    if (typeof environment.connections?.[on.connection]?.readEvent !== "function") throw new Refusal(422, "no_connection", `${flow} starts on an event from ${on.connection}, which ${environment.name} can't get events from.`);
    const key = eventKey(on.connection, on.event);
    if (wanted.has(key)) throw new Refusal(422, "event_twice", `Two flows start on ${on.event} from ${on.connection}.`);
    wanted.set(key, definition);
  }
  const level = environment.level ?? "ask";
  if (!LEVELS.includes(level)) throw new Refusal(422, "bad_environment", `level must be one of: ${LEVELS.join(", ")}.`);
  // How a handover is proven and carried is not settled yet, so for now only a test environment has it.
  if (level !== "ask" && environment.name !== "sandbox") throw new Refusal(422, "bad_environment", `The level ${level} is only for the sandbox.`);
  const longest = environment.longest_wait === undefined ? Infinity : duration(environment.longest_wait);
  if (!longest) throw new Refusal(422, "bad_environment", "longest_wait must look like 10s.");

  const definitionOf = (run) => {
    const definition = known.get(`${run.flow}@${run.version}`);
    if (!definition) throw new Refusal(409, "version_missing", `This run needs ${run.flow} ${run.version}, which isn't loaded.`);
    return definition;
  };
  const candidates = createCandidates({ store, definitionOf, now });
  const find = (id) => {
    const run = store.run(id);
    if (!run) throw new Refusal(404, "no_run", "There's no such run.");
    return run;
  };
  const checkShape = (shape, value) => {
    const problems = valueProblems(shape, value);
    if (problems.length) throw Object.assign(new Refusal(422, "bad_data", problems.join(" ")), { problems });
  };

  // Keeps a new run in its first state, and gives its ID. Call it inside store.together.
  // What a run is about, from the values at hand, as one text. Null while the flow names nothing
  // or a named value isn't there yet. "1004", " 1004" and the same amount written in another
  // order are the same thing.
  const plain = (value) => (typeof value === "string" ? value.trim().toLowerCase() : value !== null && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, plain(value[key])])) : value);
  const aboutOf = ({ unique }, values) => (Array.isArray(unique) && unique.every((name) => Object.hasOwn(values, name) && values[name] !== undefined) ? JSON.stringify(unique.map((name) => plain(values[name]))) : null);
  // What a run is about, for a person to read: the fields its flow names in `unique`, each with
  // its label and its value as it was given. Empty while a value isn't there yet. `seen` is the
  // last line of the history a person saw, when they may read only what was given up to there.
  function aboutFor(run, { manifest, views }, seen = null) {
    const { unique } = manifest;
    if (!Array.isArray(unique) || !unique.length) return [];
    const inAll = (shape) => unique.every((name) => Object.hasOwn(shape ?? {}, name));
    const given = (values) => Boolean(values) && unique.every((name) => Object.hasOwn(values, name) && values[name] !== undefined);
    // The step whose view has the choice that gives them, when there is one. Its labels are
    // used whichever way the values came, so a run reads the same before and after that choice.
    const step = Object.keys(manifest.states).find((id) => Object.values(views[manifest.states[id].view]?.actions ?? {}).some(inAll));
    // A choice on a view may give them, or the flow's input. What a person chose last counts.
    const chosen = step !== undefined && given(run.data[step]);
    const values = chosen ? run.data[step] : run.data.input;
    if (!given(values)) return [];
    // What was chosen after the last line this person saw isn't theirs to read.
    if (chosen && seen !== null && store.history(run.id).findLast(({ kind, from_state, input }) => kind === "action" && from_state === step && given(input))?.id > seen) return [];
    const labels = step === undefined ? undefined : views[manifest.states[step].view].labels;
    const label = (name) => (labels && Object.hasOwn(labels, name) ? labels[name] : name[0].toUpperCase() + name.slice(1).replaceAll("_", " "));
    return unique.map((name) => ({ name, label: label(name), value: values[name] }));
  }
  // The last line of a run's history that this person saw with all that went in and out: the
  // last choice they made at a step that was theirs. Null when they made none. A cancel is no
  // such choice: whoever started a run may cancel it without seeing its steps.
  function seenTo(run, user, { manifest }) {
    const theirs = (state) => state === "needs_person" ? can(user, manifest.owner) : manifest.lines.some((line) => line.from === state && isPersons(line) && can(user, line.permission));
    return store.actionsBy(run.id, user.id).findLast(({ from_state }) => theirs(from_state))?.id ?? null;
  }
  // What an open run holds: what a person gave, and what is proposed at its step. It holds both
  // until a press settles it, so no two open runs can ever be about the same thing.
  const holds = (run, manifest, key) => run.unique_key === key || (run.draft?.step === run.step && aboutOf(manifest, run.draft.data) === key);
  // Another open run that this person started, of this flow, about the same thing. A run whose
  // version isn't loaded can't be opened, so it doesn't count. A run that an event started has
  // no person behind it, and the event's own ID keeps it single.
  function openAbout(flow, person, key, not = null) {
    if (key === null || person.startsWith("event:")) return null;
    return store.openBy(flow, person).find((run) => run.id !== not && known.has(`${run.flow}@${run.version}`) && holds(run, definitionOf(run).manifest, key)) ?? null;
  }
  // The same person can't have two open runs about the same thing. A run the asker has a part
  // in is named, so they can go on with it.
  function onlyOne(run, manifest, values, user) {
    const key = aboutOf(manifest, values);
    const other = openAbout(manifest.flow, run.started_by, key, run.id);
    if (!other) return run.started_by.startsWith("event:") ? null : key;
    const named = partOf(other, user) !== null;
    throw Object.assign(new Refusal(409, "already_open", named ? `There's already an open run for this: ${other.id}. Open that one and go on with it, or cancel one of the two.` : "There's already an open run for this."), named ? { run: other.id } : {});
  }

  function add({ manifest }, input, { who, name = null, about = null }) {
    const run = { id: randomUUID(), unique_key: about, flow: manifest.flow, version: manifest.version, state: manifest.start, step: 0, data: { input }, visits: {}, working: 0, started_by: who, started_at: now(), changed_at: now() };
    store.add(run);
    store.note(run.id, { kind: "start", who, name, input });
    enter({ ...run, state: null }, manifest.start, { who });
    return run.id;
  }

  // What a tool or a view is given: only the fields it names, from the places the file says.
  // What was proposed for one of this person's actions at the run's step now, as a step gives
  // it. `missing` names the fields that are still needed: the action can't be taken before
  // that list is empty.
  function draftOf(run, actions, defined) {
    const { step, action: name, data } = run.draft ?? {};
    const action = step === run.step && defined ? actions.find((one) => one.name === name) : null;
    if (!action || !Object.hasOwn(defined.actions, name)) return null;
    const shape = defined.actions[name];
    const missing = action.fields.filter((field) => (!Object.hasOwn(data, field.name) || data[field.name] === undefined) && valueProblems({ [field.name]: shape[field.name] }, {}).length).map(({ name: field, label }) => ({ name: field, label }));
    return { action: name, fields: action.fields.filter((field) => Object.hasOwn(data, field.name) && data[field.name] !== undefined).map((field) => ({ ...field, value: data[field.name] })), missing };
  }

  // Whether a fact the step shows can stand for the field of that name in a choice.
  const fitsField = (shape, shown, name) => Object.hasOwn(shown, name) && shown[name] !== undefined && !valueProblems({ [name]: shape[name] }, { [name]: shown[name] }).length;

  function taken(data, takes = {}) {
    const given = {};
    for (const [field, paths] of Object.entries(takes)) {
      for (const path of [paths].flat()) {
        const [head, name] = path.split(".");
        if (data[head]?.[name] === undefined) continue;
        given[field] = data[head][name];
        break;
      }
    }
    return given;
  }

  // Puts a run in a state. Call it inside store.together.
  // `input` is what the move's line in the history says besides where the run went.
  function enter(run, to, { who, name = null, fields = {}, fresh = false, input = null }) {
    const { states } = definitionOf(run).manifest;
    const visits = fresh ? {} : { ...run.visits };
    const state = states[to];
    visits[to] = (visits[to] ?? 0) + 1;
    // A handover lets each marked step pass once. Back at one, it is over, unless the person
    // who handed over brought the run there with their own choice on a view: they saw what
    // they chose. "Try again" is no such choice. It shows a problem, and none of the step.
    // A run that was just made has no handover yet.
    if (run.handed_by != null && fields.handed_by === undefined && (who !== run.handed_by || name === "try_again") && usedUp(run, to)) {
      fields = { ...fields, handed_by: null, handed_permissions: null, handed_note: null };
      input = { ...input, handover_ended: "came_back" };
    }
    if (state && visits[to] > mostVisits) return stop(run, { at: to, again: "enter", problem: `The run entered ${to} more than ${mostVisits} times.`, fields, input });
    // "Nobody was there" is about the last choice at a step. Back at that step, it is over.
    const data = fields.data ?? run.data;
    if (data?.[to]?.without_person !== undefined) {
      const { without_person: _over, ...rest } = data[to];
      fields = { ...fields, data: { ...data, [to]: rest } };
    }
    store.change(run.id, run.step, {
      state: to,
      step: run.step + 1,
      // What was proposed was for the step that is now over.
      draft: null,
      visits,
      working: 0,
      wait_until: state?.type === "wait" ? now() + Math.min(duration(state.time_limit), longest) : null,
      stuck_at: null,
      stuck_again: null,
      problem: null,
      ended_at: !state || state.type === "end" ? now() : null,
      ...fields,
    });
    store.note(run.id, { kind: "move", who, from_state: run.state, to_state: to, name, input });
  }

  // Hands a run to a person. `again` says what trying again means: enter the state once more,
  // or only look for a way on. See againAfter.
  // A run that needs a person no longer goes on without one, so a handover ends here.
  function stop(run, { at = run.state, again, problem, who = "system", name = null, fields = {}, input = null }) {
    if (run.handed_by != null) {
      fields = { ...fields, handed_by: null, handed_permissions: null, handed_note: null };
      input = { ...input, handover_ended: "needs_person" };
    }
    store.change(run.id, run.step, { state: "needs_person", step: run.step + 1, draft: null, working: 0, wait_until: null, stuck_at: at, stuck_again: again, problem, ...fields });
    store.note(run.id, { kind: "problem", who, from_state: run.state, to_state: "needs_person", name, problem, input });
  }

  // When a state did its work but nothing led on, trying again shows its view again, or asks a
  // read-only tool again, because the answer may have changed. A tool that changes something
  // has done that already, so it isn't repeated.
  function againAfter(run) {
    const { manifest, tools } = definitionOf(run);
    const state = manifest.states[run.state];
    return state.type === "work" && !tools[state.tool].labels.readOnlyHint ? "follow" : "enter";
  }

  // Follows the first of these lines whose rule says yes.
  function follow(run, lines, data, { who, fields = {} }) {
    const { rules } = definitionOf(run);
    let line;
    try {
      line = lines.find(({ rule }) => rule === undefined || rules[rule](structuredClone(data)) === true);
    } catch (error) {
      return stop(run, { again: againAfter(run), problem: `A rule failed after ${run.state}: ${reasonOf(error)}`, fields });
    }
    if (!line) return stop(run, { again: againAfter(run), problem: `No line fits after ${run.state}.`, fields });
    if (line.to === "needs_person") return stop(run, { again: againAfter(run), problem: `The flow asks for a person after ${run.state}.`, who, name: line.action ?? line.rule, fields });
    // A line can say which steps' results are over, so a second round doesn't read the first.
    let input = null;
    if (line.forgets?.length) {
      fields = { ...fields, data: Object.fromEntries(Object.entries(data).filter(([step]) => !line.forgets.includes(step))) };
      input = { forgot: line.forgets };
      // A handover covers what its person saw. When that is forgotten, the handover is over too.
      if (endsHandover(run, line.forgets)) {
        fields = { ...fields, handed_by: null, handed_permissions: null, handed_note: null };
        // The history says why a handover ended: "forgot", "came_back" or "needs_person".
        input.handover_ended = "forgot";
      }
    }
    enter(run, line.to, { who, name: line.action ?? line.rule, fields, input });
  }
  const systemLines = (run) => definitionOf(run).manifest.lines.filter((line) => line.from === run.state && !isPersons(line));

  // Does the work of each work state, until the run waits, ends or needs a person.
  async function work(id) {
    for (;;) {
      const run = find(id);
      const definition = definitionOf(run);
      const state = definition.manifest.states[run.state];
      if (state?.type === "wait" && choose(run, definition, state)) continue;
      if (state?.type !== "work" || run.working) return run;

      const tool = definition.tools[state.tool];
      const input = taken(run.data, state.takes);
      const problems = valueProblems(tool.input, input);
      if (problems.length) {
        store.together(() => stop(run, { again: "enter", problem: `${state.tool} couldn't start: ${problems.join(" ")}` }));
        continue;
      }

      // Kept before the tool starts, so a run that was cut off can be found. See recover.
      store.change(id, run.step, { working: 1 });
      const began = now();
      let output = null;
      let cost = null;
      let problem = null;
      try {
        ({ output, cost } = await callTool(tool, input));
        const wrong = valueProblems(tool.output, output);
        if (wrong.length) problem = `${state.tool} gave something unexpected: ${wrong.join(" ")}`;
      } catch (error) {
        problem = `${state.tool} failed: ${reasonOf(error)}`;
      }
      if (problem && tool.labels.destructiveHint) problem += " It may have done its work, so check before you try again.";

      store.together(() => {
        store.note(id, { kind: "tool", who: "system", from_state: run.state, name: state.tool, input, output: problem ? null : output, problem, model: tool.deterministic ? null : tool.model, cost, ms: now() - began });
        if (problem) return stop(run, { again: "enter", problem });
        const data = { ...run.data, [run.state]: output };
        follow(run, systemLines(run), data, { who: "system", fields: { data } });
      });
    }
  }

  // The runs a person may hand over: the level allows it, the flow marks steps for it, the run is
  // open and still theirs to wait for, and they hold the permission of every choice they give away.
  const marked = (definition) => handedSteps(definition);
  // The permissions whose marked choices were given away on this run, or null when it wasn't handed over.
  // What is final goes by this whatever the level is now: the level may change back, and a press
  // made without a proof in between must not be the last one before something that can't be undone.
  const givenOf = (run) => (run.handed_by !== null ? (run.handed_permissions ?? []) : null);
  // The same, but only while the level lets the run make those choices by itself.
  const handedOf = (run) => (level === "hand_over" ? givenOf(run) : null);
  // Whether forgetting these steps ends the handover of a run. It does when one of them is the
  // step the run was at when the person handed it over: what they saw there is gone. It also
  // does when one of them is a marked step the run has been at since then: the handover had its
  // round there, and what comes in its place is something nobody looked at.
  function endsHandover(run, forgets) {
    if (run.handed_by === null) return false;
    const history = store.history(run.id);
    // The line where it was handed over is kept on the run. A run from before that has none,
    // and its handover ends at the first line that forgets a marked step.
    const given = history.find(({ id }) => id === run.handed_note);
    const steps = marked(definitionOf(run)).map(({ state }) => state);
    if (given === undefined) return forgets.some((step) => steps.includes(step));
    return forgets.includes(given.from_state) || forgets.some((step) => steps.includes(step) && history.some(({ id, kind, to_state }) => id > given.id && kind === "move" && to_state === step));
  }
  // The one rule of a handover: it lets a marked step pass without the person only for a
  // request the person could see when they gave it, or changed themselves after, or for the
  // first round when none was there yet. So each marked step passes once: in the visit the handover was given in, or
  // else the first time the run comes to it after. This says whether a run that now enters a
  // marked step has had that one time. A flow can lead back to a step in many ways, with or
  // without `forgets`, and this holds for all of them.
  function usedUp(run, to) {
    if (!marked(definitionOf(run)).some(({ state }) => state === to)) return false;
    const history = store.history(run.id);
    const given = history.find(({ id }) => id === run.handed_note);
    return given === undefined || given.from_state === to || history.some(({ id, kind, to_state }) => id > given.id && kind === "move" && to_state === to);
  }
  // Who may hand a run over, and when. Before a run has come to a marked step there is no
  // request to see yet, and someone with a part in the run may let its first round go on
  // without them. Once it has come to one, a person hands over what they see: the run is at
  // a marked step and waits for them. At any other step they would give away a choice on
  // something that is still to come.
  function mayHandOver(run, user) {
    if (level !== "hand_over" || run.ended_at !== null || run.working || run.handed_by !== null || run.state === "needs_person") return false;
    const definition = definitionOf(run);
    const steps = marked(definition);
    const here = steps.some(({ state }) => state === run.state);
    const reached = () => here || store.history(run.id).some(({ kind, to_state }) => kind === "move" && steps.some(({ state }) => state === to_state));
    if (reached() && !(here && partOf(run, user) === "for_you")) return false;
    return steps.length > 0 && steps.every(({ state, action }) => definition.manifest.lines.some((line) => line.from === state && line.action === action && can(user, line.permission)));
  }

  // Makes the marked choice at a step of a run that was handed over. Says whether the run moved.
  // A rule still has the last word: when it says no, or fails, the step waits for a person.
  function choose(run, definition, state) {
    const handed = handedOf(run);
    const mark = markOf(state);
    if (handed === null || !mark || run.wait_until <= now()) return false;
    const { action, when } = mark;
    // Only the lines of the permissions that were given away, so nothing more happens than the person
    // who handed over could have done themselves.
    const lines = definition.manifest.lines.filter((line) => line.from === run.state && line.action === action && handed.includes(line.permission));
    // The step's data says that nobody was there, so a rule after it can be more careful.
    const changed = { ...run.data, [run.state]: { ...run.data[run.state], action, without_person: true } };
    let allowed = false;
    try {
      // The mark's own rule is asked first, and only here: a person's press doesn't go by it.
      allowed = (when === undefined || definition.rules[when](structuredClone(changed)) === true) && lines.some(({ rule }) => rule === undefined || definition.rules[rule](structuredClone(changed)) === true);
    } catch {
      return false;
    }
    if (!allowed) return false;
    store.together(() => {
      store.note(run.id, { kind: "action", who: "system", from_state: run.state, name: action, input: { handed_over_by: run.handed_by } });
      follow(run, lines, changed, { who: "system", fields: { data: changed } });
    });
    return true;
  }

  async function callTool(tool, input) {
    const limit = limitOf(tool);
    const stopped = new AbortController();
    const connections = Object.fromEntries((tool.connections ?? []).map((name) => [name, environment.connections[name]]));
    let timer;
    const late = new Promise((_, fail) => {
      timer = setTimeout(() => {
        stopped.abort();
        fail(new Error(`it took longer than ${limit / 1000} seconds.`));
      }, limit);
    });
    try {
      const given = { input: structuredClone(input), signal: stopped.signal };
      const work = async () => (tool.deterministic ? { output: await tool.run({ ...given, connections }) } : ask({ ...given, tool, address: environment.ollama }));
      const { output, cost = null } = await Promise.race([work(), late]);
      return { output: output === undefined ? output : JSON.parse(JSON.stringify(output)), cost };
    } finally {
      clearTimeout(timer);
    }
  }

  const codeOf = (run, user) => createHmac("sha256", store.viewKey).update(JSON.stringify([run.id, run.step, user.id])).digest("base64url");
  // How this press came in. Throws when it has to come from a view and didn't.
  function pressedBy(run, user, code, final) {
    const real = Buffer.from(codeOf(run, user));
    const given = Buffer.from(String(code ?? ""));
    const isView = given.length === real.length && timingSafeEqual(given, real);
    if (final && !isView) throw new Refusal(403, "needs_view", "This can't be undone, so it needs a press on the view itself.");
    return isView ? "view" : "text";
  }

  const can = (user, permission) => user.permissions.includes(permission);
  const mayHelp = (run, user) => can(user, definitionOf(run).manifest.owner);

  // The permissions a run waits for now. None while a tool works, and none once it has ended.
  function waitsFor(run) {
    if (run.ended_at !== null) return [];
    const { manifest } = definitionOf(run);
    if (run.state === "needs_person") return [manifest.owner];
    if (manifest.states[run.state]?.type !== "wait") return [];
    return [...new Set(manifest.lines.filter((line) => line.from === run.state && isPersons(line)).map(({ permission }) => permission))];
  }

  // A press on a run by someone with no part in it is refused before anything else is looked at,
  // so that the refusal says nothing of where the run is.
  function mayTouch(run, user) {
    if (partOf(run, user) === null) throw new Refusal(403, "not_allowed", "You can't do this here.");
  }

  // What a person has to do with a run: "for_you" when it waits for one of their permissions,
  // "started" and "finished" for the runs they started, "acted" for a run they made a choice on,
  // and null when they have no part in it. Who holds the flow's owner permission is "watching" the rest of its
  // runs: they can cancel any of them, and a run that an event started would otherwise be seen by
  // nobody until it's stuck.
  function partOf(run, user) {
    let waits = [];
    let owns = false;
    try {
      waits = waitsFor(run);
      owns = mayHelp(run, user);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      // Its version isn't loaded. The owner of the flow's loaded version still watches it.
      owns = [...known.values()].some(({ manifest }) => manifest.flow === run.flow && can(user, manifest.owner));
    }
    if (waits.some((permission) => can(user, permission))) return "for_you";
    if (run.started_by === user.id) return run.ended_at === null ? "started" : "finished";
    if (store.acted(run.id, user.id)) return "acted";
    return owns ? "watching" : null;
  }

  // What an AI client heard from the person, for one action of the step the run is at. A view
  // has no boxes to type in: the values come this way, the view shows them, and only a
  // person's press sends them. So this moves nothing, and anyone who may make the choice may
  // propose its values, the model included.
  function propose({ run: id, step, action, data = {}, user }) {
    const run = find(id);
    mayTouch(run, user);
    const { manifest, views } = definitionOf(run);
    const state = manifest.states[run.state];
    if (run.step !== step || state?.type !== "wait" || !state.view) throw new Refusal(409, "outdated_view", "This view is from an earlier step. Open the run again.");
    if (run.wait_until <= now()) throw new Refusal(409, "too_late", "The time for this view has passed.");
    const shape = Object.hasOwn(views[state.view].actions, action) ? views[state.view].actions[action] : null;
    if (!shape) throw new Refusal(422, "no_action", "This view has no such action.");
    if (!manifest.lines.some((line) => line.from === run.state && line.action === action && can(user, line.permission))) throw new Refusal(403, "not_allowed", "You can't do this here.");
    if (!Object.keys(shape).length) throw new Refusal(422, "nothing_to_propose", "This choice asks for nothing. The person makes it on the view.");
    // A value that isn't given stays as the view shows it, so "make it 60" changes one thing.
    // What the view shows is the last proposal for this choice, and under that the step's facts.
    const before = run.draft?.step === run.step && run.draft.action === action ? run.draft.data : {};
    const shown = { ...taken(run.data, state.takes), ...before };
    const given = data !== null && typeof data === "object" && !Array.isArray(data) ? cleaned(data) : {};
    if (!Object.keys(given).length) throw new Refusal(422, "bad_data", "Give at least one value.");
    // A shown fact is only taken over where it fits the field of that name.
    const fits = (name) => fitsField(shape, shown, name);
    const whole = { ...Object.fromEntries(Object.keys(shape).filter(fits).map((name) => [name, shown[name]])), ...given };
    // A part is kept too: "order 1004" now, the amount in the next message. So each value must
    // fit its field, and the choice can only be made once nothing is missing. See `show`.
    const unknown = Object.keys(whole).filter((name) => !Object.hasOwn(shape, name));
    if (unknown.length) throw new Refusal(422, "bad_data", unknown.map((name) => `"${name}" isn't expected here.`).join(" "));
    checkShape(Object.fromEntries(Object.keys(whole).map((name) => [name, shape[name]])), whole);
    // What the run would be about is checked now, and read from the proposal while it stands.
    onlyOne(run, manifest, whole, user);
    // The history keeps what was chosen, not what was proposed: the press writes the values.
    store.change(id, run.step, { draft: { step: run.step, action, data: whole } });
  }

  return {
    // `offer` is { action, data }: what the person already said for one choice of the first
    // step, when the flow starts at a step that waits for them. The run starts and keeps it as
    // a proposal in one go, so one sentence from a person gives one view. It is checked as any
    // proposal is, and chooses nothing. When it is refused, no run is started.
    async start({ flow, version, input, propose: offer = null, user }) {
      const definition = known.get(`${flow}@${version}`);
      if (!definition) throw new Refusal(404, "no_flow", "There's no such flow.");
      const { manifest } = definition;
      if (!manifest.starts?.some((permission) => can(user, permission))) throw new Refusal(403, "not_allowed", "You can't start this flow.");
      const clean = cleaned(input);
      checkShape(manifest.input, clean);
      if (offer !== null) {
        if (typeof offer !== "object" || Array.isArray(offer) || typeof offer.action !== "string") throw new Refusal(422, "bad_data", "A proposal names one action, and gives its values.");
        if (!firstChoices(definition, user.permissions)) throw new Refusal(422, "nothing_to_propose", "The first step of this flow takes no values from you. Start it without them.");
      }
      const values = offer !== null && offer.data !== null && typeof offer.data === "object" && !Array.isArray(offer.data) ? cleaned(offer.data) : {};
      // When the person already has an open run about the same thing, that run is the answer.
      // What it is about may come with the input, or only with the proposed values.
      const about = aboutOf(manifest, clean);
      const open = openAbout(manifest.flow, user.id, about) ?? (offer ? openAbout(manifest.flow, user.id, aboutOf(manifest, { ...clean, ...values })) : null);
      if (open) {
        if (offer === null) return { ...open, already: true };
        // A run that has left its first step is given back as it is: the values were for a
        // step that is over. Otherwise they go onto the open run as any proposal would, and
        // are refused as any proposal would be.
        if (open.state !== definitionOf(open).manifest.start) return { ...open, already: true, proposed: false, why: "The run has moved past its first step, so the values weren't proposed. Open the run to see where it is." };
        try {
          propose({ run: open.id, step: open.step, action: offer.action, data: offer.data, user });
        } catch (error) {
          // The step's time is up, and the clock hasn't moved the run yet. The run is still there.
          if (!(error instanceof Refusal) || error.code !== "too_late") throw error;
          return { ...open, already: true, proposed: false, why: "The time for the run's first step has passed, so the values weren't proposed. Open the run to see where it is." };
        }
        return { ...find(open.id), already: true, proposed: true };
      }
      const id = store.together(() => {
        const made = add(definition, clean, { who: user.id, about });
        if (offer !== null) propose({ run: made, step: find(made).step, action: offer.action, data: offer.data, user });
        return made;
      });
      return offer === null ? work(id) : { ...(await work(id)), proposed: true };
    },

    // An outside system says that something happened. `headers` have small letters, and `body` is
    // the bytes as they came in, because that's what the sender signed. Gives the ID of the run
    // it started, or null. The run is kept but hasn't done anything yet: call goOn for that,
    // after the sender has its answer.
    async receive({ connection, headers, body }) {
      const from = Object.hasOwn(environment.connections ?? {}, connection) ? environment.connections[connection] : null;
      if (typeof from?.readEvent !== "function") throw new Refusal(404, "no_connection", "There's no such connection.");
      let event;
      try {
        event = await from.readEvent({ headers, body });
      } catch (error) {
        throw new Refusal(400, "bad_event", `An event from ${connection} was refused: ${reasonOf(error)}`);
      }
      if (!event) throw new Refusal(400, "bad_event", `An event from ${connection} was refused: its signature is wrong or too old.`);
      const { id, type, data } = event;
      // Without an ID, the same event could start two runs.
      if (typeof id !== "string" || !id) throw new Refusal(422, "bad_event", `An event from ${connection} has no ID.`);
      const definition = wanted.get(eventKey(connection, type));
      if (!definition) return null;
      // Only the fields the flow asks for, so nothing else about a person is kept.
      const { input } = definition.manifest;
      const clean = cleaned(Object.fromEntries(Object.keys(input).filter((field) => data?.[field] !== undefined).map((field) => [field, data[field]])));
      checkShape(input, clean);
      // Nobody is behind it, so it runs under a name that has no permission and can't press anything.
      const who = `event:${connection}`;
      // The event and its run are kept together, so a crash can't lose it or start it twice.
      return store.together(() => {
        if (store.hasEvent(connection, id)) return null;
        const run = add(definition, clean, { who, name: type });
        store.addEvent(connection, id, run);
        return run;
      });
    },
    // Does the work of a run that receive started.
    goOn: work,

    // A person presses a button. `step` is the one the view was made for.
    async act({ run: id, step, action, data = {}, code, user }) {
      const run = find(id);
      mayTouch(run, user);
      const { manifest, views, rules } = definitionOf(run);
      const state = manifest.states[run.state];
      if (run.step !== step || state?.type !== "wait" || !state.view) throw new Refusal(409, "outdated_view", "This view is from an earlier step. Open the run again.");
      // The clock only looks now and then, so a view can be late before it has noticed.
      if (run.wait_until <= now()) throw new Refusal(409, "too_late", "The time for this view has passed.");
      const shape = Object.hasOwn(views[state.view].actions, action) ? views[state.view].actions[action] : null;
      if (!shape) throw new Refusal(422, "no_action", "This view has no such action.");
      const lines = manifest.lines.filter((line) => line.from === run.state && line.action === action && can(user, line.permission));
      if (!lines.length) throw new Refusal(403, "not_allowed", "You can't do this here.");
      const clean = cleaned(data);
      checkShape(shape, clean);
      // What a person gave on this view before still counts until they change it, so the view
      // and the next tool always read the same values.
      // A person is here now, whatever an earlier visit to this step was.
      const { without_person: _before, ...kept } = run.data[run.state] ?? {};
      const changed = { ...run.data, [run.state]: { ...kept, ...clean, action } };
      const allowed = lines.some(({ rule }) => {
        if (rule === undefined) return true;
        try {
          return rules[rule](structuredClone(changed)) === true;
        } catch (error) {
          // The reason is for whoever keeps the flow, not for the person at the view.
          store.note(id, { kind: "problem", who: user.id, from_state: run.state, name: rule, problem: `The rule ${rule} failed on ${action}: ${reasonOf(error)}` });
          throw new Refusal(500, "rule_failed", "Something in this flow failed, so nothing was changed.");
        }
      });
      if (!allowed) throw new Refusal(409, "not_now", "This can't be done now.");
      const via = pressedBy(run, user, code, isFinal(definitionOf(run), lines.map(({ to }) => to), givenOf(run)));
      // What the run is about may only be known now, from what this choice brings.
      const about = onlyOne(run, manifest, clean, user) ?? run.unique_key;
      store.together(() => {
        store.note(id, { kind: "action", who: user.id, from_state: run.state, name: action, input: clean, via });
        candidates.save(run, taken(run.data, state.takes), clean, user);
        follow(run, lines, changed, { who: user.id, fields: { data: changed, ...(about === null ? {} : { unique_key: about }) } });
      });
      return work(id);
    },

    propose,

    // The owner sends a stuck run on its way again.
    async tryAgain({ run: id, step, code, user }) {
      const run = find(id);
      mayTouch(run, user);
      if (run.state !== "needs_person" || run.step !== step) throw new Refusal(409, "outdated_view", "This run isn't waiting for help any more.");
      if (!mayHelp(run, user)) throw new Refusal(403, "not_allowed", "You can't help this run.");
      const via = pressedBy(run, user, code, isFinal(definitionOf(run), [run.stuck_at], givenOf(run)));
      store.together(() => {
        store.note(id, { kind: "action", who: user.id, from_state: run.state, name: "try_again", via });
        if (run.stuck_again === "enter") return enter(run, run.stuck_at, { who: user.id, name: "try_again", fresh: true });
        const from = { ...run, state: run.stuck_at };
        follow(from, systemLines(from), run.data, { who: user.id });
      });
      return work(id);
    },

    // A person lets a run go on without them, at the steps its flow marks for that. It is one
    // choice for one run, the person can't take it back, and it needs a press on the view itself.
    // It ends by itself when a line forgets the step it was given at. See endsHandover.
    async handOver({ run: id, step, code, user }) {
      const run = find(id);
      mayTouch(run, user);
      if (run.step !== step) throw new Refusal(409, "outdated_view", "This view is from an earlier step. Open the run again.");
      if (!mayHandOver(run, user)) throw new Refusal(403, "not_allowed", "You can't hand this run over.");
      const via = pressedBy(run, user, code, true);
      const definition = definitionOf(run);
      const steps = marked(definition);
      // The permissions this person holds on the marked choices, as they are now. Their others have
      // nothing to do with this run, and what they may do later doesn't change the handover.
      const permissions = [...new Set(steps.flatMap(({ state, action }) => definition.manifest.lines.filter((line) => line.from === state && line.action === action && can(user, line.permission)).map(({ permission }) => permission)))];
      store.together(() => {
        const note = store.note(id, { kind: "action", who: user.id, from_state: run.state, name: "hand_over", input: { steps, permissions }, via });
        store.change(id, run.step, { step: run.step + 1, draft: null, handed_by: user.id, handed_permissions: permissions, handed_note: note });
      });
      return work(id);
    },

    async cancel({ run: id, step, user }) {
      const run = find(id);
      mayTouch(run, user);
      if (run.ended_at !== null || run.working || run.step !== step) throw new Refusal(409, "outdated_view", "This run can't be cancelled now.");
      if (!mayHelp(run, user) && run.started_by !== user.id) throw new Refusal(403, "not_allowed", "You can't cancel this run.");
      store.together(() => enter(run, "cancelled", { who: user.id, name: "cancel" }));
      return find(id);
    },

    // Moves each run whose time is up. Gives the IDs it couldn't move, and goes on with the rest.
    async tick() {
      const failed = [];
      for (const id of store.overdue(now())) {
        try {
          const run = find(id);
          // It may have moved on while this loop was busy with the runs before it.
          if (run.working || run.wait_until === null || run.wait_until > now()) continue;
          const { on_timeout: to = "needs_person" } = definitionOf(run).manifest.states[run.state];
          store.together(() => {
            if (to === "needs_person") return stop(run, { again: "enter", problem: `Nobody acted on ${run.state} in time.` });
            enter(run, to, { who: "system", name: "on_timeout" });
          });
          await work(id);
        } catch {
          failed.push(id);
        }
      }
      return failed;
    },

    // Call once, when the program starts and before anything else. A tool that was running when
    // the program stopped may or may not have done its work, so a person has to look. Gives
    // the IDs of runs it couldn't continue, such as one whose version isn't loaded.
    async recover() {
      const failed = [];
      for (const id of store.working()) {
        const run = find(id);
        store.together(() => stop(run, { again: "enter", problem: `The program stopped during ${run.state}. Its work may be done, so check before you try again.` }));
      }
      // Cut off between two states: the next tool never started, so it's safe to go on.
      for (const { id, state, ended_at: ended } of store.runs()) {
        if (ended || state === "needs_person") continue;
        await work(id).catch(() => failed.push(id));
      }
      return failed;
    },

    run: find,
    runs: () => store.runs(),
    // The runs a person has a part in, each with its `group`: first the ones that wait for them,
    // then the rest, and newest first in both. See `partOf`.
    runsOf(user, { group } = {}) {
      const theirs = store
        .runs()
        .map((run) => ({ run, group: partOf(run, user) }))
        .filter((one) => one.group !== null && (group === undefined || one.group === group));
      // What waits for them comes first, so a long list never cuts it off.
      return [...theirs.filter((one) => one.group === "for_you"), ...theirs.filter((one) => one.group !== "for_you")];
    },
    history: (id) => store.history(find(id).id),
    flows: () => [...known.values()],
    // Examples from real runs: list(user), confirm(id, user) and drop(id, user).
    candidates: { list: candidates.list, confirm: candidates.confirm, drop: candidates.drop },

    // Refuses someone with no part in a run. See `mayTouch`.
    mayTouch: (id, user) => mayTouch(find(id), user),

    // Whether a person may hand a run over here at all. Where not, `hand_over` is no special name.
    handsOver: level === "hand_over",
    // Whether the view a run waits at has this action itself.
    hasAction(id, action) {
      const run = find(id);
      const { manifest, views } = definitionOf(run);
      const state = manifest.states[run.state];
      return state?.type === "wait" && Boolean(state.view) && Object.hasOwn(views[state.view].actions, action);
    },

    // What this person sees of a run now: `view`, and the `code` its final buttons need. The
    // code must only go to the view, never to a model.
    //
    // Someone with no part in a run is told there's no such run. While a run is open, someone
    // it doesn't wait for sees that it waits and for what permission, and nothing from the step.
    // How it ended is shown to the person who started it and to anyone who made a choice on it,
    // and `full` says which of the two views this is. `detailed` says whether this person may
    // also read what went in and out of every step. Someone who made a choice on a run they
    // didn't start may not, since most of those steps were never theirs: `seen_to` says up to
    // which line of the history they may.
    show(id, user) {
      const run = find(id);
      const group = partOf(run, user);
      if (group === null) throw new Refusal(404, "no_run", "There's no such run.");
      const full = group === "for_you" || (run.ended_at !== null && group !== "watching");
      const definition = definitionOf(run);
      const { manifest, views, rules } = definition;
      const state = manifest.states[run.state];
      // The view as the flow defines it. What this person sees of it is the `view` given back.
      const defined = state?.view ? views[state.view] : null;
      const data = defined ? taken(run.data, state.takes) : {};
      const words = (name) => (defined?.labels && Object.hasOwn(defined.labels, name) ? defined.labels[name] : name[0].toUpperCase() + name.slice(1).replaceAll("_", " "));
      const fields = (shape) => Object.entries(shape).map(([name, type]) => ({ name, label: words(name), type }));
      const actions = [];

      if (run.state === "needs_person" && mayHelp(run, user)) actions.push({ name: "try_again", label: "Try again", fields: [], final: isFinal(definition, [run.stuck_at], givenOf(run)), blocked: false });
      if (state?.type === "wait" && defined && run.wait_until > now()) {
        for (const [name, shape] of Object.entries(defined.actions)) {
          const lines = manifest.lines.filter((line) => line.from === run.state && line.action === name && can(user, line.permission));
          if (!lines.length) continue;
          // Only a button that sends nothing can be judged before it's pressed.
          const after = { ...run.data, [run.state]: { ...run.data[run.state], action: name } };
          const fits = ({ rule }) => {
            try {
              return rule === undefined || rules[rule](structuredClone(after)) === true;
            } catch {
              return false;
            }
          };
          // `needs` names the fields nobody has given yet. A field the step already shows a
          // value for isn't one of them: a proposal takes that value over. See `propose`.
          // `has` names the fields the step shows a fitting value for.
          const has = Object.keys(shape).filter((field) => fitsField(shape, data, field));
          const needs = Object.keys(shape).filter((field) => valueProblems({ [field]: shape[field] }, {}).length && !has.includes(field));
          actions.push({ name, label: words(name), fields: fields(shape), needs, has, final: isFinal(definition, lines.map(({ to }) => to), givenOf(run)), blocked: !Object.keys(shape).length && !lines.some(fits) });
        }
      }
      if (mayHandOver(run, user) && !actions.some(({ name }) => name === "hand_over")) actions.push({ name: "hand_over", label: "Let it run without me", fields: [], final: true, blocked: false });
      const canCancel = run.ended_at === null && !run.working && (mayHelp(run, user) || run.started_by === user.id);
      if (canCancel && !actions.some(({ name }) => name === "cancel")) actions.push({ name: "cancel", label: "Cancel", fields: [], final: false, blocked: false });

      // Who the run waits for: the permissions by name, and in the flow's own words for a person.
      const waits = waitsFor(run);
      const mays = waits.map((permission) => manifest.permissions[permission]);
      const detailed = group === "for_you" || (run.ended_at !== null && group === "finished");
      const seen = detailed ? null : seenTo(run, user, definition);
      const status = run.ended_at !== null ? "ended" : run.state === "needs_person" ? "needs_person" : state.type === "work" ? "working" : "waiting";
      // A waiting step's title is a question to the person it waits for. Anyone else gets the
      // flow's title in its place, so no door and no client shows them a question that isn't theirs.
      const title = status === "waiting" && !full && waits.length ? manifest.title : ({ needs_person: "Needs a person", cancelled: "Cancelled" }[run.state] ?? state.title);
      return {
        view: {
          run: id,
          step: run.step,
          flow: manifest.title,
          state: run.state,
          title,
          status,
          group,
          waits_for: waits,
          waits_for_words: mays,
          // What the run is about, for the people who gave it or saw it: the person who started
          // the run, the person it waits for, and anyone who made a choice at a step of theirs.
          about: run.started_by === user.id || detailed ? aboutFor(run, definition) : seen !== null ? aboutFor(run, definition, seen) : [],
          // Handing over is an experiment. A run that isn't handed over says nothing of it,
          // so no door does either.
          ...(handedOf(run) !== null ? { handed_over: true } : {}),
          // A fact with no value yet is listed without one, so a view can tell what could be filled in.
          fields: defined && full ? fields(defined.shows).map((field) => (data[field.name] === undefined ? field : { ...field, value: data[field.name] })) : [],
          problem: full ? run.problem : null,
          actions,
          // The values proposed for one of this person's actions, when they are for this step.
          draft: full ? draftOf(run, actions, defined) : null,
          text: full ? (defined ? defined.text(data) : (run.problem ?? title)) : mays.length ? `Waits for someone who may ${mays.join(" or ")}.` : title,
        },
        code: codeOf(run, user),
        full,
        detailed,
        // Someone who made a choice at a step of theirs keeps what they saw then: the history up
        // to that choice, with what went in and out. What came after it was never shown to them.
        seen_to: seen,
      };
    },
  };
}

// A press on a view, whichever kind, for both doors. "Try again" and "cancel" exist outside the
// map, so every run has them. A view's own "cancel" comes first.
export async function press(engine, { run, step, action, data, code, user }) {
  engine.mayTouch(run, user);
  if (engine.run(run).state === "needs_person" && action === "try_again") return engine.tryAgain({ run, step, code, user });
  if (action === "cancel" && !engine.hasAction(run, "cancel")) return engine.cancel({ run, step, user });
  if (action === "hand_over" && engine.handsOver && !engine.hasAction(run, "hand_over")) return engine.handOver({ run, step, code, user });
  return engine.act({ run, step, action, data, code, user });
}

// Looks for runs whose time is up, now and then. Gives a function that stops it.
export function startClock(engine, { every = 30_000, onProblem = () => {} } = {}) {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const failed = await engine.tick();
      if (failed.length) onProblem(failed);
    } catch (error) {
      onProblem(error);
    } finally {
      busy = false;
    }
  }, every);
  return () => clearInterval(timer);
}
