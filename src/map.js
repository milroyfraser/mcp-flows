// Checks a flow without running it. Each line it gives is something to fix, in plain
// words. None means the map is sound: every state can be reached and can end, every name
// points to something real, and nothing that can't be undone happens without a person.

import { baseType, fits, isOptional, shapeProblems } from "./shape.js";
import { looksLikeSecret } from "./text.js";

const UNITS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
// "3d" as milliseconds, or null when it isn't a time.
export function duration(text) {
  const [, count, unit] = /^([1-9]\d{0,3})([smhd])$/.exec(typeof text === "string" ? text : "") ?? [];
  return count ? Number(count) * UNITS[unit] : null;
}

// In every flow. A file can lead to needs_person, but can't define either.
export const BUILT_IN = ["needs_person", "cancelled"];

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value.trim() !== "";
const ID = /^[a-z][a-z0-9_]{0,39}$/;
const FLOW = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)*$/;
const VERSION = /^\d+\.\d+\.\d+$/;
// A permission is named like an OAuth scope: a thing, a colon and what may be done with it.
const PERMISSION = /^[a-z][a-z0-9_]*(?:[.:-][a-z0-9_]+)*$/;
export const isPermission = (name) => typeof name === "string" && name.length <= 60 && name.includes(":") && PERMISSION.test(name);
const LABELS = ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"];

// What each part of the file can hold. Anything else is refused, so a misspelled word is
// found here and not at run time.
const PARTS = {
  file: ["format", "flow", "version", "title", "description", "input", "permissions", "starts", "starts_on", "unique", "owner", "start", "states", "lines"],
  starts_on: ["connection", "event"],
  work: ["type", "title", "tool", "takes"],
  wait: ["type", "title", "view", "takes", "time_limit", "on_timeout", "without_person"],
  end: ["type", "title", "view", "takes"],
  line: ["from", "to", "permission", "action", "rule", "limit_exception", "forgets"],
  tool: ["description", "labels", "deterministic", "data", "model", "examplesOwner", "examples", "passMark", "connections", "input", "output", "time_limit", "run", "prompt"],
  view: ["shows", "actions", "labels", "text"],
};
const extras = (value, part, where) => Object.keys(value).filter((key) => !PARTS[part].includes(key)).map((key) => `${where}: "${key}" isn't a part of the format.`);
const own = (object, key) => (isObject(object) && typeof key === "string" && Object.hasOwn(object, key) ? object[key] : undefined);

// A person's line has an action: the choice they press. It names the permission it needs. A
// line with no action is the engine's own.
export const isPersons = (line) => line.action !== undefined;

export const isLocalModel = (model) => typeof model === "string" && /^ollama\/.+/.test(model) && !/[:-]cloud$/.test(model);

function toolProblems(name, tool) {
  const where = `The tool ${name}`;
  if (!isObject(tool)) return [`${where} must be an object.`];
  const problems = [...extras(tool, "tool", where), ...shapeProblems(tool.input, `${where}, input`), ...shapeProblems(tool.output, `${where}, output`)];
  if (!isText(tool.description)) problems.push(`${where} needs a description.`);
  for (const label of LABELS) if (typeof own(tool.labels, label) !== "boolean") problems.push(`${where} must set ${label} to true or false.`);
  if (tool.labels?.readOnlyHint && tool.labels?.destructiveHint) problems.push(`${where} can't be both read-only and destructive.`);
  if (typeof tool.deterministic !== "boolean") problems.push(`${where} must set deterministic to true or false.`);
  if (tool.data !== undefined && !["local_only", "anywhere"].includes(tool.data)) problems.push(`${where}: data is "local_only" or "anywhere".`);
  if (tool.connections !== undefined && !(Array.isArray(tool.connections) && tool.connections.every(isText))) problems.push(`${where}: connections must be a list of names.`);
  if (tool.time_limit !== undefined && !duration(tool.time_limit)) problems.push(`${where}: its time limit must look like 30s or 2m.`);
  if (tool.deterministic === true && typeof tool.run !== "function") problems.push(`${where} needs a run function.`);
  if (tool.deterministic === false) {
    if (!isText(tool.prompt)) problems.push(`${where} needs a prompt.`);
    if (tool.run !== undefined) problems.push(`${where} is a prompt, so it can't have a run function.`);
    if (tool.labels?.readOnlyHint !== true) problems.push(`${where} is a prompt, so it must be read-only.`);
    if (tool.connections?.length) problems.push(`${where} is a prompt, so it can't use a connection.`);
    // Words of its own could carry a stranger's text further, and can't be scored as right or wrong.
    const given = isObject(tool.output) ? Object.values(tool.output) : [];
    if (!given.length || !given.every((type) => Array.isArray(type) || ["boolean", "integer", "number"].includes(baseType(type)))) problems.push(`${where} is a prompt, so each field it gives must be a fixed set, true or false, or a number.`);
    if (!isText(tool.examplesOwner)) problems.push(`${where} needs an owner for its examples.`);
    if (!Array.isArray(tool.examples) || !tool.examples.length) problems.push(`${where} needs checked examples.`);
    if (tool.passMark !== undefined && !(typeof tool.passMark === "number" && tool.passMark > 0 && tool.passMark <= 1)) problems.push(`${where}: passMark is the part of the examples that must be right, such as 0.9.`);
    if (!isText(tool.model)) problems.push(`${where} needs a model.`);
    else if (tool.data !== "anywhere" && !isLocalModel(tool.model)) problems.push(`${where} is local only, so its model must be a local one.`);
  }
  return problems;
}

function viewProblems(name, view) {
  const where = `The view ${name}`;
  if (!isObject(view)) return [`${where} must be an object.`];
  const problems = [...extras(view, "view", where), ...shapeProblems(view.shows, `${where}, what it shows`)];
  if (typeof view.text !== "function") problems.push(`${where} needs a text version.`);
  if (!isObject(view.actions)) return [...problems, `${where} needs a list of actions. It can be empty on an end state.`];
  for (const [action, shape] of Object.entries(view.actions)) {
    if (!ID.test(action)) problems.push(`${where}: "${action}" isn't a name for an action.`);
    problems.push(...shapeProblems(shape, `${where}, ${action}`));
    if (action === "on_timeout") problems.push(`${where}: "on_timeout" is taken.`);
    // The engine writes these two names into a step's data itself.
    for (const taken of ["action", "without_person"]) if (isObject(shape) && Object.hasOwn(shape, taken)) problems.push(`${where}, ${action}: "${taken}" is taken.`);
  }
  if (view.labels !== undefined) {
    const named = new Set([view.shows, view.actions, ...Object.values(view.actions)].filter(isObject).flatMap(Object.keys));
    if (!isObject(view.labels) || !Object.values(view.labels).every(isText)) problems.push(`${where}: labels must be a list of names and their words.`);
    else for (const name of Object.keys(view.labels)) if (!named.has(name)) problems.push(`${where} has a label for ${name}, which isn't on it.`);
  }
  return problems;
}

// Every string in the file, to look for keys that shouldn't be there.
const strings = (value) => (typeof value === "string" ? [value] : value !== null && typeof value === "object" ? Object.values(value).flatMap(strings) : []);

export function mapProblems({ manifest, tools, rules, views }) {
  if (!isObject(manifest)) return ["The flow file must be an object."];
  const problems = extras(manifest, "file", "The file");
  if (manifest.format !== "0.1") problems.push('The format must be "0.1".');
  if (!FLOW.test(manifest.flow ?? "")) problems.push("The flow needs a name, such as refund.request.");
  if (!VERSION.test(manifest.version ?? "")) problems.push("The flow needs a version, such as 1.0.0.");
  if (!isText(manifest.title)) problems.push("The flow needs a title.");
  if (!isText(manifest.description)) problems.push("The flow needs a description.");
  if (!isText(manifest.owner) || manifest.owner === "system") problems.push("The flow needs an owner: the permission to help a run that's stuck.");
  problems.push(...permissionProblems(manifest, tools));
  problems.push(...uniqueProblems(manifest, views));
  // When an event starts it, there may be no person who can.
  if (!(manifest.starts === undefined && manifest.starts_on !== undefined) && (!Array.isArray(manifest.starts) || !manifest.starts.length || !manifest.starts.every(isText))) problems.push("The flow needs a list of the permissions that can start it, or starts_on.");
  if (manifest.starts_on !== undefined) {
    if (!isObject(manifest.starts_on)) problems.push("starts_on must name a connection and an event.");
    else {
      problems.push(...extras(manifest.starts_on, "starts_on", "starts_on"));
      // It's the last part of the address events come in at, so it can't be just any text.
      if (!isText(manifest.starts_on.connection) || !ID.test(manifest.starts_on.connection)) problems.push("starts_on needs the name of a connection, such as payments.");
      if (!isText(manifest.starts_on.event)) problems.push("starts_on needs the name of an event, such as payment.failed.");
    }
  }
  problems.push(...shapeProblems(manifest.input, "The input"));
  if (strings(manifest).some(looksLikeSecret)) problems.push("The file seems to hold a key or a token. Keep those in the environment.");
  if (!isObject(manifest.states) || !Object.keys(manifest.states).length || !Array.isArray(manifest.lines) || !manifest.lines.every(isObject)) return [...problems, "A flow needs states and lines."];

  const { states, lines } = manifest;
  const at = (id) => own(states, id);
  const from = (id) => lines.filter((line) => line.from === id);

  for (const [id, state] of Object.entries(states)) {
    if (!ID.test(id) || id === "input") problems.push(`"${id}" isn't a name for a state.`);
    if (BUILT_IN.includes(id)) problems.push(`"${id}" is built in, so a file can't define it.`);
    if (!isObject(state) || !["work", "wait", "end"].includes(state.type)) {
      problems.push(`${id} must be a work, wait or end state.`);
      continue;
    }
    problems.push(...extras(state, state.type, id));
    if (!isText(state.title)) problems.push(`${id} needs a title.`);
    if (state.type === "work" && !own(tools, state.tool)) problems.push(`${id} calls a tool that isn't there: ${state.tool}.`);
    if (state.type !== "work" && state.view !== undefined) {
      const view = own(views, state.view);
      const count = isObject(view?.actions) ? Object.keys(view.actions).length : 0;
      if (!view) problems.push(`${id} shows a view that isn't there: ${state.view}.`);
      else if (state.type === "wait" && !count) problems.push(`${id} waits for a person, so its view needs at least one action.`);
      else if (state.type === "end" && count) problems.push(`${id} is an end state, so its view can't have actions.`);
    }
    if (state.type === "wait") {
      if (!duration(state.time_limit)) problems.push(`${id} needs a time limit, such as 3d.`);
      if (state.view === undefined && state.on_timeout === undefined) problems.push(`${id} only waits, so it needs on_timeout.`);
      if (state.on_timeout !== undefined && state.on_timeout !== "needs_person" && !at(state.on_timeout)) problems.push(`${id}: on_timeout leads to a state that isn't there.`);
    }
  }
  for (const [name, tool] of Object.entries(tools)) problems.push(...toolProblems(name, tool));
  for (const [name, view] of Object.entries(views)) problems.push(...viewProblems(name, view));
  if (!at(manifest.start)) problems.push("start must name one of the states.");

  for (const line of lines) {
    const where = `The line from ${line.from} to ${line.to}`;
    // The key was "who" once, with "system" for the engine's own lines.
    const { who: before, ...parts } = line;
    problems.push(...extras(parts, "line", where));
    if (before !== undefined) problems.push(`${where} has "who". That key is now "permission" on a person's line, and the engine's own line leaves it out.`);
    if (!at(line.from) || (!at(line.to) && line.to !== "needs_person")) {
      problems.push(`${where} must join two states.`);
      continue;
    }
    if (at(line.from).type === "end") problems.push(`${where} leaves an end state.`);
    if (line.rule !== undefined && typeof own(rules, line.rule) !== "function") problems.push(`${where} names a rule that isn't there: ${line.rule}.`);
    if (line.limit_exception !== undefined && typeof line.limit_exception !== "boolean") problems.push(`${where}: limit_exception is true or false.`);
    if (line.forgets !== undefined && !(Array.isArray(line.forgets) && line.forgets.length && line.forgets.every((id) => isText(id) && at(id)))) problems.push(`${where}: forgets must be a list of states.`);
    if (!isPersons(line)) {
      if (line.permission !== undefined) problems.push(`${where} has a permission, so it needs an action. A line with no action is the engine's own.`);
      else if (at(line.from).type === "wait") problems.push(`${where}: only a person or on_timeout can leave a wait state.`);
      if (line.rule === undefined) problems.push(`${where} needs a rule.`);
    } else {
      if (!isText(line.permission)) problems.push(`${where} has an action, so it must name the permission it needs.`);
      const actions = at(line.from).type === "wait" ? own(views, at(line.from).view)?.actions : null;
      if (!actions) problems.push(`${where}: a person can only move a run from a state with a view.`);
      else if (!own(actions, line.action)) problems.push(`${where} needs an action its view has.`);
    }
  }
  // A step that may go on without a person names the one choice that is made then. It has to be
  // a choice with nothing to fill in, because nobody is there to fill it in.
  // It may carry a rule of its own, `when`, that is only asked when nobody is there.
  for (const [id, state] of Object.entries(states)) {
    if (!isObject(state) || state.type !== "wait" || state.without_person === undefined) continue;
    const mark = markOf(state);
    if (!mark) {
      problems.push(`${id}: without_person is an action's name, or { action, when }.`);
      continue;
    }
    const shape = own(own(views, state.view)?.actions, mark.action);
    if (!isObject(shape)) problems.push(`${id}: without_person must name an action of its view.`);
    else if (Object.keys(shape).length) problems.push(`${id}: without_person needs an action with nothing to fill in.`);
    if (mark.when !== undefined && typeof own(rules, mark.when) !== "function") problems.push(`${id}: without_person names a rule that isn't there: ${mark.when}.`);
    else if (mark.when === "always") problems.push(`${id}: without_person needs a real rule in when. "always" isn't one.`);
  }
  if (problems.length) return problems;

  for (const [id, state] of Object.entries(states)) {
    if (state.type === "work" && !from(id).length) problems.push(`Nothing leads on from ${id}.`);
    const sure = from(id).findIndex((line) => !isPersons(line) && line.rule === "always");
    if (sure >= 0 && sure < from(id).length - 1) problems.push(`The first line from ${id} that fits is followed, so nothing can come after "always".`);
    if (state.view) for (const action of Object.keys(views[state.view].actions)) if (!from(id).some((line) => line.action === action)) problems.push(`The action ${action} on ${id} leads nowhere.`);
  }

  // Every state can be reached, and can reach an end.
  const timeouts = Object.entries(states).filter(([, { on_timeout: to }]) => to && to !== "needs_person").map(([id, { on_timeout: to }]) => [id, to]);
  const edges = [...lines.filter(({ to }) => to !== "needs_person").map(({ from: a, to: b }) => [a, b]), ...timeouts];
  const reached = reach([manifest.start], edges);
  for (const id of Object.keys(states)) problems.push(...takesProblems({ manifest, tools, views }, id));
  const ends = Object.keys(states).filter((id) => states[id].type === "end");
  const canEnd = reach(ends, edges.map(([a, b]) => [b, a]));
  if (!ends.length) problems.push("The flow needs an end state.");
  for (const id of Object.keys(states)) {
    if (!reached.has(id)) problems.push(`Nothing leads to ${id}.`);
    else if (ends.length && !canEnd.has(id)) problems.push(`A run in ${id} could never end.`);
  }

  // What can't be undone needs a person right before it, or a limit the file declares.
  for (const [id, state] of Object.entries(states)) {
    if (state.type !== "work" || !tools[state.tool].labels.destructiveHint) continue;
    if (manifest.start === id) problems.push(`${id} can't be undone, so a run can't start there.`);
    if (timeouts.some(([, to]) => to === id)) problems.push(`${id} can't be undone, so it can't follow from time running out.`);
    for (const line of lines) {
      if (line.to !== id || isPersons(line)) continue;
      if (!line.limit_exception) problems.push(`${id} can't be undone, so the line from ${line.from} needs a person, or limit_exception with a rule.`);
      else if (line.rule === "always") problems.push(`The line from ${line.from} to ${id} needs a real limit. "always" isn't one.`);
    }
  }
  // A marked choice is made by nobody, so where it can lead to something that can't be undone it
  // needs a limit of its own too.
  for (const { state, action, when } of handedSteps({ manifest })) {
    if (when === undefined && isFinal({ manifest, tools }, lines.filter((line) => line.from === state && line.action === action).map(({ to }) => to))) problems.push(`${state}: ${action} can lead to something that can't be undone, so without_person needs a rule: { action, when }.`);
  }
  return problems;
}

// The steps that go on without a person once a run is handed over, each with the choice made there.
// The mark of a step that may go on without a person, as { action, when }: the one choice made
// then, and the rule that is asked only then. `when` is undefined when the mark has none. Null
// when there is no mark, or it isn't written right.
export function markOf(state) {
  const mark = state?.without_person;
  if (typeof mark === "string") return { action: mark, when: undefined };
  if (!isObject(mark) || typeof mark.action !== "string" || Object.keys(mark).some((key) => key !== "action" && key !== "when")) return null;
  if (mark.when !== undefined && typeof mark.when !== "string") return null;
  return { action: mark.action, when: mark.when };
}

export const handedSteps = ({ manifest }) => Object.entries(manifest.states).filter(([, state]) => markOf(state)).map(([id, state]) => ({ state: id, ...markOf(state) }));

// The choices of a flow's first step that take values, by name, when the flow starts at a step
// that waits for a person. A start may carry values for one of them. Only the choices someone
// with these permissions may make are given. Null when there is none, and for any other flow.
export function firstChoices({ manifest, views }, permissions) {
  const state = manifest.states[manifest.start];
  if (state?.type !== "wait" || !state.view) return null;
  const takes = Object.entries(views[state.view].actions).filter(([name, shape]) => Object.keys(shape).length && manifest.lines.some((line) => line.from === manifest.start && line.action === name && permissions.includes(line.permission)));
  return takes.length ? Object.fromEntries(takes) : null;
}

// The automatic ways to something that can't be undone. The person who publishes accepts them.
// The same for a run that was handed over: the marked choices that can lead to something that
// can't be undone, each with the rule that limits it.
export const handedLimits = ({ manifest, tools }) =>
  handedSteps({ manifest }).flatMap(({ state, action, when }) => [...new Set(manifest.lines.filter((line) => line.from === state && line.action === action).map(({ to }) => to))].filter((to) => isFinal({ manifest, tools }, [to])).map((to) => ({ from: state, to, rule: when, handed_over: true })));

export const limitExceptions = ({ manifest }) => manifest.lines.filter(({ limit_exception }) => limit_exception).map(({ from, to, rule }) => ({ from, to, rule }));

// Whether moving on from one of these states can lead to something that can't be undone before
// another person looks. Such a move needs a press on a real view. See engine.js.
// On a run that was handed over, a marked step is no stop either: `handed` holds the permissions whose
// choices were given away, and the lines of those permissions are followed from each marked step.
export function isFinal({ manifest, tools }, ids, handed = null) {
  const marks = handed === null ? [] : Object.entries(manifest.states).filter(([, state]) => markOf(state));
  const edges = [
    ...marks.flatMap(([id, state]) => manifest.lines.filter((line) => line.from === id && line.action === markOf(state).action && handed.includes(line.permission)).map(({ from, to }) => [from, to])),
    ...manifest.lines.filter((line) => !isPersons(line)).map(({ from, to }) => [from, to]),
    ...Object.entries(manifest.states).filter(([, { on_timeout }]) => on_timeout).map(([from, { on_timeout }]) => [from, on_timeout]),
  ];
  return [...reach(ids, edges)].some((id) => manifest.states[id]?.type === "work" && tools[manifest.states[id].tool].labels.destructiveHint);
}

function reach(starts, edges) {
  const seen = new Set(starts);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [from, to] of edges) {
      if (seen.has(from) && !seen.has(to)) {
        seen.add(to);
        grew = true;
      }
    }
  }
  return seen;
}

// The type a path such as "input.amount" or "classify.reason" holds, or undefined.
function typesAt({ manifest, tools, views }, path) {
  const [head, field, ...more] = String(path).split(".");
  if (more.length || !field) return [];
  if (head === "input") return [own(manifest.input, field)].filter(Boolean);
  const state = own(manifest.states, head);
  if (state?.type === "work") return [own(tools[state.tool].output, field)].filter(Boolean);
  if (!state?.view) return [];
  const { actions } = views[state.view];
  if (field === "action") return [Object.keys(actions)];
  return Object.values(actions).map((shape) => own(shape, field)).filter(Boolean);
}

// Whether a run can get to a state while none of these places has a value. Follows every way
// through the flow and keeps, for each state, which of the places surely have a value there:
// a line out of a step gives that step's places a value, and a line that forgets a step takes
// them away again, until the run has passed that step once more.
function canMiss({ manifest, tools, views }, paths, id) {
  const places = paths.map((path) => path.split("."));
  const given = (shape, field) => Object.hasOwn(shape, field) && !isOptional(shape[field]);
  const gives = ([head, field], from, action) => {
    if (head !== from) return false;
    const { type, tool, view } = manifest.states[from];
    if (type === "work") return given(tools[tool].output, field);
    return action !== undefined && (field === "action" || given(views[view].actions[action], field));
  };
  const after = (sure, { from, action, forgets }) => places.map((place, at) => (sure[at] === "1" || gives(place, from, action)) && !(Array.isArray(forgets) && forgets.includes(place[0])) ? "1" : "0").join("");
  const start = places.map(([head, field]) => (head === "input" && given(manifest.input, field) ? "1" : "0")).join("");
  const seen = new Set([`${start} ${manifest.start}`]);
  for (const one of seen) {
    const [sure, at] = [one.slice(0, places.length), one.slice(places.length + 1)];
    for (const line of manifest.lines) if (line.from === at) seen.add(`${after(sure, line)} ${line.to}`);
    // Time running out gives nothing.
    const { on_timeout: late } = manifest.states[at] ?? {};
    if (late) seen.add(`${sure} ${late}`);
  }
  return seen.has(`${"0".repeat(places.length)} ${id}`);
}

// `permissions` says each permission the flow names in plain words, such as "approve a refund".
// A person reads those words, so every permission that is used has them, and none is there for
// nothing.
function permissionProblems(manifest, tools) {
  const { permissions } = manifest;
  if (!isObject(permissions)) return ['The flow needs permissions: what each permission lets someone do, such as { "refunds:approve": "approve a refund" }.'];
  const lines = Array.isArray(manifest.lines) ? manifest.lines.filter(isObject) : [];
  const owners = Object.values(isObject(tools) ? tools : {}).map((tool) => tool?.examplesOwner);
  const used = new Set([...(Array.isArray(manifest.starts) ? manifest.starts : []), manifest.owner, ...lines.map(({ permission }) => permission), ...owners].filter((name) => isText(name)));
  const problems = [];
  for (const name of new Set([...used, ...Object.keys(permissions)])) if (!isPermission(name)) problems.push(`"${name}" can't be a permission. A permission is in small letters, with a colon, such as refunds:approve.`);
  for (const name of used) if (!isText(own(permissions, name))) problems.push(`The permission "${name}" needs a line in permissions that says what it lets someone do.`);
  for (const name of Object.keys(permissions)) if (!used.has(name)) problems.push(`The permission "${name}" is in permissions, but nothing in the flow uses it.`);
  return problems;
}

// `takes` says where each field of a tool or a view comes from. A list of places means the
// first one that has a value.
// `unique` names what a run is about, so a person has one open run for it. The names are fields
// that arrive together: all in the flow's input, or all in one action of one view. An empty
// list means one open run for each person.
function uniqueProblems(manifest, views) {
  const { unique } = manifest;
  if (unique === undefined) return [];
  if (!Array.isArray(unique) || !unique.every((name) => typeof name === "string" && ID.test(name)) || new Set(unique).size !== unique.length) return ["unique must be a list of field names, each once."];
  if (!unique.length) return [];
  const inAll = (fields) => isObject(fields) && unique.every((name) => Object.hasOwn(fields, name));
  const actions = Object.values(isObject(views) ? views : {}).flatMap((view) => Object.values(isObject(view?.actions) ? view.actions : {}));
  // In the input, they are known at the start. An action that also has them all changes them.
  // Outside the input it must be one action, so it is plain which choice says what the run is about.
  return inAll(manifest.input) || actions.filter(inAll).length === 1 ? [] : [`unique: ${unique.join(", ")} must all be fields of the flow's input, or all of one action of a view.`];
}

function takesProblems(definition, id) {
  const state = definition.manifest.states[id];
  const wanted = state.type === "work" ? definition.tools[state.tool].input : state.view ? definition.views[state.view].shows : null;
  if (!wanted) return state.takes === undefined ? [] : [`${id} has no use for takes.`];
  const takes = state.takes ?? {};
  if (!isObject(takes)) return [`${id}: takes must be an object.`];
  const problems = Object.keys(takes).filter((field) => !Object.hasOwn(wanted, field)).map((field) => `${id} takes "${field}", which nothing there asks for.`);
  for (const [field, type] of Object.entries(wanted)) {
    const paths = own(takes, field);
    if (paths === undefined) {
      if (!isOptional(type)) problems.push(`${id} doesn't say where "${field}" comes from.`);
      continue;
    }
    const before = problems.length;
    for (const path of [paths].flat()) {
      const types = typesAt(definition, path);
      if (!types.length) problems.push(`${id}: "${field}" comes from ${path}, which isn't there.`);
      else if (!types.every((one) => fits(one, type))) problems.push(`${id}: "${field}" comes from ${path}, which has another type.`);
    }
    if (problems.length === before && !isOptional(type) && canMiss(definition, [paths].flat(), id)) problems.push(`${id} needs "${field}", but a run can get there without it.`);
  }
  return problems;
}
