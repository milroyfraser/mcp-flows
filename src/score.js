// Scores a prompt tool on its examples: for each one, the answer is the same or it isn't. And
// says whether a set of examples is good enough for real use.
//
// An example is { input, answer, checked, hidden, note }. `checked` is { by, permission } once a
// person has said that the answer is right, and null until then. Hidden ones are never shown to
// the improving loop, so it can't fit a prompt to them. `note` says why the example is there.

import { isDeepStrictEqual } from "node:util";
import { limitOf } from "./engine.js";
import { askModel } from "./model.js";
import { Refusal } from "./refusal.js";
import { valueProblems } from "./shape.js";

const PARTS = ["input", "answer", "checked", "hidden", "note"];

// What's wrong with the examples themselves.
export function exampleProblems(name, { input, output, examples }) {
  return examples.flatMap((example, index) => {
    const where = `${name}, example ${index + 1}`;
    return [
      ...Object.keys(example).filter((key) => !PARTS.includes(key)).map((key) => `${where}: "${key}" isn't a part of an example.`),
      ...valueProblems(input, example.input).map((problem) => `${where}, input: ${problem}`),
      ...valueProblems(output, example.answer).map((problem) => `${where}, answer: ${problem}`),
      ...(example.hidden === undefined || typeof example.hidden === "boolean" ? [] : [`${where}: hidden is true or false.`]),
    ];
  });
}

// Why a prompt tool can't go live yet. Nothing in the list means that a person with the owner's
// permission checked every example, and that it has a pass mark. It doesn't say how well the model does: scoreTool does.
export function liveProblems(name, tool) {
  if (!tool.examples.length) return [`${name} has no examples.`];
  const unchecked = tool.examples.filter(({ checked }) => !checked?.by).length;
  const others = tool.examples.filter(({ checked }) => checked?.by && checked.permission !== tool.examplesOwner).length;
  return [
    ...exampleProblems(name, tool),
    ...(tool.passMark === undefined ? [`${name} has no passMark: the part of its examples that must be right.`] : []),
    ...(unchecked ? [`${name}: ${unchecked} of ${tool.examples.length} examples aren't checked by a person yet.`] : []),
    ...(others ? [`${name}: ${others} of ${tool.examples.length} examples were checked by someone without the permission ${tool.examplesOwner}.`] : []),
  ];
}

// Gives { model, right, total, wrong }. A bad answer counts as wrong. When the model can't be
// asked at all there's no score, because a zero would say something about the model.
export async function scoreTool(name, tool, { address, ask = askModel, examples = tool.examples } = {}) {
  const problems = exampleProblems(name, { ...tool, examples });
  if (problems.length) throw Object.assign(new Refusal(422, "bad_examples", problems.join("\n")), { problems });
  const wrong = [];
  for (const [index, { input, answer, hidden = false }] of examples.entries()) {
    let given = null;
    let problem = null;
    try {
      given = (await ask({ tool, input, address, signal: AbortSignal.timeout(limitOf(tool)) })).output;
      problem = valueProblems(tool.output, given).join(" ") || null;
    } catch (error) {
      if (error instanceof Refusal) throw error;
      problem = error.name === "TimeoutError" || error.name === "AbortError" ? `It took longer than ${limitOf(tool) / 1000} seconds.` : error.message;
    }
    if (problem || !isDeepStrictEqual(given, { ...answer })) wrong.push({ example: index + 1, input, answer, given, problem, hidden });
  }
  return { model: tool.model, right: examples.length - wrong.length, total: examples.length, wrong };
}
