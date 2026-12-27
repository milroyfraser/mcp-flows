// Walks a flow through the sandbox, and plays each person in it. A flow keeps its walks
// in walks.json, next to its map:
//
//   { "name": "Approved", "input": { ... }, "steps": [{ "action": "approve" }], "ends": "done" }
//
// A step is a press on a view, with `data` when it needs some and `as` when more than one permission
// could press it, or { "timeout": true }, to let the time of a wait run out. `gives` makes a tool
// answer something the sandbox wouldn't, such as a payment that isn't in yet:
//
//   "gives": { "payments.check": [{ "status": "open" }] }
//
// Those answers are used up first, and then the tool itself is asked. `"handed_over": true` hands
// the run over right after it starts, so its marked steps go on without a person (see handOver in
// engine.js). The walks pass when each one ends where it says, and together they walked every
// line, used every tool for real, and let every marked step go on without a person once.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createEngine } from "./engine.js";
import { handedSteps } from "./map.js";
import { Refusal } from "./refusal.js";
import { openStore } from "./store.js";

const PARTS = ["name", "input", "steps", "ends", "gives", "handed_over"];
const STEP_PARTS = ["action", "data", "as", "timeout"];
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export function readWalks(folder) {
  try {
    return JSON.parse(readFileSync(join(folder, "walks.json"), "utf8"));
  } catch (error) {
    throw new Refusal(422, "walks_unreadable", error.code === "ENOENT" ? "There's no walks.json, so nothing shows that this flow works." : `walks.json couldn't be read: ${error.message}`);
  }
}

// What's wrong with the walks as they're written. A misspelled word is found here, so a walk
// can't pass by leaving something out.
function writtenProblems({ manifest, tools }, walks) {
  if (!Array.isArray(walks) || !walks.length) return ["walks.json must be a list of walks."];
  const names = new Set();
  return walks.flatMap((walk, at) => {
    if (!isObject(walk) || typeof walk.name !== "string" || !walk.name) return [`Walk ${at + 1} needs a name.`];
    const where = `"${walk.name}"`;
    const problems = Object.keys(walk).filter((part) => !PARTS.includes(part)).map((part) => `${where}: "${part}" isn't a part of a walk.`);
    if (names.has(walk.name)) problems.push(`${where} is there twice.`);
    names.add(walk.name);
    if (walk.ends !== "needs_person" && manifest.states[walk.ends]?.type !== "end") problems.push(`${where} must end in an end state or needs_person.`);
    if (!Array.isArray(walk.steps) || !walk.steps.every((step) => isObject(step) && (step.timeout === true) !== (typeof step.action === "string") && Object.keys(step).every((part) => STEP_PARTS.includes(part)))) problems.push(`${where}: each step is an action or a timeout.`);
    if (walk.handed_over !== undefined && typeof walk.handed_over !== "boolean") problems.push(`${where}: handed_over is true or false.`);
    if (walk.gives !== undefined && !isObject(walk.gives)) problems.push(`${where}: gives must be a list of tools and their answers.`);
    else for (const [tool, answers] of Object.entries(walk.gives ?? {})) if (!Object.hasOwn(tools, tool) || !Array.isArray(answers)) problems.push(`${where}: gives needs a tool of this flow, with a list of answers.`);
    return problems;
  });
}

// The same flow, with some answers ready before its tools are asked.
function withAnswers(definition, gives = {}) {
  const left = structuredClone(gives);
  const used = new Set();
  const tools = Object.fromEntries(
    Object.entries(definition.tools).map(([name, tool]) => {
      const run = (call) => {
        if (left[name]?.length) return left[name].shift();
        used.add(name);
        return tool.run(call);
      };
      // A prompt with answers ready never asks a model. Its examples are what test it.
      return [name, tool.deterministic ? { ...tool, run } : left[name] ? { ...tool, deterministic: true, run: () => left[name].shift() } : tool];
    }),
  );
  return { definition: { ...definition, tools }, used, left };
}

async function walkOnce(definition, walk, connections) {
  const { manifest } = definition;
  const { flow, version } = manifest;
  const world = { time: Date.now() };
  const now = () => world.time;
  const ready = withAnswers(definition, walk.gives);
  const store = openStore({ environment: "sandbox", now });
  // When only an event can start it, the walk's input comes in as that event. The signature is
  // the connection's work, and its own tests cover that.
  const on = manifest.starts ? null : manifest.starts_on;
  const event = { readEvent: { value: () => ({ id: "walk", type: on.event, data: walk.input }) } };
  const given = on && connections[on.connection] ? { ...connections, [on.connection]: Object.create(connections[on.connection], event) } : connections;
  const engine = createEngine({ store, flows: [ready.definition], environment: { name: "sandbox", connections: given, level: walk.handed_over ? "hand_over" : "ask" }, now });
  // Each person is named after their one permission, so the history says which line was theirs.
  const person = (permission) => ({ id: permission, permissions: [permission] });
  let run;
  let problem = null;
  try {
    if (on) run = await engine.goOn(await engine.receive({ connection: on.connection, headers: {}, body: Buffer.alloc(0) }));
    else run = await engine.start({ flow, version, input: walk.input, user: person(manifest.starts[0]) });
    if (walk.handed_over) {
      // Whoever hands a run over holds the permission of every choice they give away.
      const giver = { id: "giver", permissions: [...new Set(handedSteps(definition).flatMap(({ state, action }) => manifest.lines.filter((line) => line.from === state && line.action === action).map(({ permission }) => permission)))] };
      // Someone has to have a part in the run to press on it, so the giver may also help it.
      giver.permissions.push(manifest.owner);
      try {
        run = await engine.handOver({ run: run.id, step: run.step, code: engine.show(run.id, giver).code, user: giver });
      } catch (error) {
        throw new Error(`it couldn't be handed over: ${error.message}`);
      }
    }
    for (const [at, step] of walk.steps.entries()) {
      try {
        if (step.timeout) {
          if (run.wait_until === null) throw new Error(`${run.state} isn't waiting.`);
          world.time = run.wait_until;
          if ((await engine.tick()).length) throw new Error("the run couldn't go on.");
          run = engine.run(run.id);
        } else {
          const permission = step.as ?? manifest.lines.find(({ from, action }) => from === run.state && action === step.action)?.permission;
          if (!permission) throw new Error(`${run.state} has no action ${step.action}.`);
          run = await engine.act({ run: run.id, step: run.step, action: step.action, data: step.data, code: engine.show(run.id, person(permission)).code, user: person(permission) });
        }
      } catch (error) {
        throw new Error(`step ${at + 1} failed: ${error.message}`);
      }
    }
    if (run.state !== walk.ends) problem = `it's in ${run.state}, not ${walk.ends}.${run.problem ? ` ${run.problem}` : ""}`;
    const unused = Object.keys(ready.left).filter((name) => ready.left[name].length);
    if (!problem && unused.length) problem = `nobody asked for all the answers of ${unused.join(", ")}.`;
  } catch (error) {
    problem = error.message;
  }
  const history = run ? engine.history(run.id) : [];
  const moves = history.filter(({ to_state }) => to_state !== null);
  // The choices the run made by itself after it was handed over.
  const chosen = history.filter(({ kind, who }) => kind === "action" && who === "system");
  store.close();
  return { name: walk.name, problem, moves, chosen, used: ready.used };
}

// Gives { passed, walks: [{ name, problem }], problems }. Only walks that passed count for which
// lines were walked.
export async function walkFlow({ definition, walks, connections }) {
  const { manifest, tools } = definition;
  const wrong = writtenProblems(definition, walks);
  if (wrong.length) return { passed: false, walks: [], problems: wrong };

  const done = [];
  for (const walk of walks) done.push(await walkOnce(definition, walk, connections));
  const good = done.filter(({ problem }) => !problem);
  const moves = good.flatMap((walk) => walk.moves);
  const marks = handedSteps(definition);
  // A person's line is also walked when a handed-over run took it by itself, as the marked choice.
  const walked = (from, to, who, name) =>
    moves.some((move) => move.from_state === from && move.to_state === to && move.name === name && (move.who === who || (who !== "system" && move.who === "system" && marks.some((mark) => mark.state === from && mark.action === name))));
  const problems = done.filter(({ problem }) => problem).map(({ name, problem }) => `"${name}": ${problem}`);
  // In the history the engine's own moves are made by "system", and a person's by the permission the walk's person is named after.
  for (const { from, to, permission, action, rule } of manifest.lines) if (!walked(from, to, permission ?? "system", action ?? rule)) problems.push(`No walk takes the line from ${from} to ${to} (${permission === undefined ? rule : `${permission}, ${action}`}).`);
  for (const [id, { on_timeout: to }] of Object.entries(manifest.states)) if (to && to !== "needs_person" && !walked(id, to, "system", "on_timeout")) problems.push(`No walk lets the time of ${id} run out.`);
  // The run's own choice walks the line, and a person's press is still another way through it.
  for (const { state, action } of marks) if (!moves.some((move) => move.from_state === state && move.name === action && move.who !== "system")) problems.push(`No walk has a person choose ${action} at ${state}.`);
  for (const { state, action } of marks) if (!good.some(({ chosen }) => chosen.some((one) => one.from_state === state && one.name === action))) problems.push(`No walk hands a run over and lets ${state} go on without a person.`);
  for (const [name, { deterministic }] of Object.entries(tools)) if (deterministic && !good.some(({ used }) => used.has(name))) problems.push(`No walk uses ${name} itself.`);
  return { passed: !problems.length, walks: done.map(({ name, problem }) => ({ name, problem })), problems };
}
