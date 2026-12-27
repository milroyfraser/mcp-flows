// Reads a flow from its folder: flow.json, the map, and index.js, the code it names.
//
//   export const tools = { "payments.refund": { ... } };
//   export const rules = { refundIsSmall: (data) => ... };
//   export const views = { "refund-approval": { ... } };
//
// The map holds names only. See docs/flow-file.md for every part.

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { mapProblems } from "./map.js";
import { Refusal } from "./refusal.js";

// One rule every flow has.
const always = () => true;

// Puts a map and its code together, checked and frozen. Throws with every problem at once.
export function defineFlow(manifest, { tools = {}, rules = {}, views = {} } = {}) {
  const definition = { manifest: structuredClone(manifest), tools, rules: { ...rules, always }, views };
  const problems = mapProblems(definition);
  if (Object.hasOwn(rules, "always")) problems.push('The rule "always" is built in. Give yours another name.');
  if (problems.length) throw Object.assign(new Refusal(422, "flow_has_problems", problems.join("\n")), { problems });
  return deepFreeze(definition);
}

export async function loadFlow(folder) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(folder, "flow.json"), "utf8"));
  } catch (error) {
    throw new Refusal(422, "flow_unreadable", `${join(folder, "flow.json")} couldn't be read: ${error.message}`);
  }
  return defineFlow(manifest, await import(pathToFileURL(resolve(folder, "index.js")).href));
}

const compare = (a, b) => {
  const [x, y] = [a, b].map((version) => version.split(".").map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};
// The newest version of each flow, by name. A new run gets that one. Older ones only
// finish what they started.
export function newestOf(definitions) {
  const newest = new Map();
  for (const definition of definitions) {
    const { flow, version } = definition.manifest;
    const held = newest.get(flow);
    if (!held || compare(version, held.manifest.version) > 0) newest.set(flow, definition);
  }
  return newest;
}

// The part a client may have: what it needs to show a step, and nothing about how the work is
// done. One function over one file, so the two parts can't drift apart.
export function publicPart({ manifest, views }) {
  const { flow, version, title, description, input, permissions, start, states, lines } = manifest;
  return structuredClone({
    flow,
    version,
    title,
    description,
    input,
    permissions,
    start,
    states: Object.fromEntries(
      Object.entries(states).map(([id, { type, title: name, time_limit, view }]) => [id, { type, title: name, ...(time_limit ? { time_limit } : {}), ...(view ? { view: { name: view, shows: views[view].shows, actions: views[view].actions } } : {}) }]),
    ),
    lines: lines.map(({ from, to, permission, action }) => ({ from, to, ...(action ? { permission, action } : {}) })),
  });
}

function deepFreeze(value) {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}
