// Puts a version of a flow live. Its files are copied first, the copy is tested in the
// sandbox, and that same copy is what runs live. So nothing can change between the test and the
// real thing, and a later change to the flow's own folder never reaches a published version.

import { createHash, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { loadFlow } from "./manifest.js";
import { handedLimits, limitExceptions } from "./map.js";
import { Refusal } from "./refusal.js";
import { liveProblems, scoreTool } from "./score.js";
import { readWalks, walkFlow } from "./walk.js";

// Each file in the folder, by its path in it. Hidden files are left out, such as .DS_Store.
function filesOf(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((one) => !one.isDirectory())
    .map((one) => {
      const path = relative(folder, join(one.parentPath, one.name));
      if (!one.isFile()) throw new Refusal(422, "odd_file", `${path} isn't a plain file, so it can't be published.`);
      return path.split(sep).join("/");
    })
    .filter((path) => !path.split("/").some((part) => part.startsWith(".")))
    .sort();
}

// One short text for all of the files: if it's the same, so are they.
export function fingerprint(folder) {
  const all = createHash("sha256");
  for (const path of filesOf(folder)) all.update(`${path}\0${createHash("sha256").update(readFileSync(join(folder, path))).digest("hex")}\n`);
  return all.digest("hex");
}

// A published version has to stand on its own. Code from outside its folder could change later.
function outsideImports(folder) {
  const problems = [];
  for (const path of filesOf(folder).filter((one) => /\.[cm]?js$/.test(one))) {
    for (const [, name] of readFileSync(join(folder, path), "utf8").matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g)) {
      const inside = name.startsWith(".") && !relative(resolve(folder), resolve(folder, dirname(path), name)).startsWith("..");
      if (!inside && !name.startsWith("node:")) problems.push(`${path} uses ${name}, which is outside the flow's folder.`);
    }
  }
  return problems;
}

const placeOf = (home, { flow, version }) => join(home, flow, version);

// `home` is the folder for the copies, and `store` the live database. `acceptLimits` says that
// the person has seen each automatic way to something that can't be undone. `ask` and `ollama`
// are for prompt tools, as in score.js. `live` names the connections live can have: a version
// that needs another one would stop live from starting, and nothing takes a version back.
export async function publish({ folder, home, store, connections, user, acceptLimits = false, ask, ollama, live }) {
  if (isAbsolute(relative(folder, home)) || !relative(folder, home).startsWith("..")) throw new Refusal(422, "bad_place", "Published versions can't be kept inside the flow's own folder.");
  const copy = join(home, `.new-${randomUUID()}`);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  try {
    for (const path of filesOf(folder)) cpSync(join(folder, path), join(copy, path));
    const print = fingerprint(copy);
    const outside = outsideImports(copy);
    if (outside.length) throw new Refusal(422, "not_whole", outside.join("\n"));
    const definition = await loadFlow(copy);
    const { flow, version } = definition.manifest;

    const held = store.published().find((one) => one.flow === flow && one.version === version);
    if (held?.fingerprint === print) return { flow, version, already: true };
    if (held) throw new Refusal(409, "version_taken", `${flow} ${version} is published already, and these files are different. Give them a new version.`);
    const needs = [...new Set([...Object.values(definition.tools).flatMap((tool) => tool.connections ?? []), ...(definition.manifest.starts_on ? [definition.manifest.starts_on.connection] : [])])];
    const missing = live ? needs.filter((name) => !live.includes(name)) : [];
    if (missing.length) throw new Refusal(422, "no_live_connection", `${flow} needs ${missing.join(" and ")}, and there's no real service for that yet. It can't run live.`);
    const prompts = Object.entries(definition.tools).filter(([, { deterministic }]) => !deterministic).map(([name]) => name);
    const notReady = prompts.flatMap((name) => liveProblems(name, definition.tools[name]));
    if (notReady.length) throw new Refusal(422, "prompts_not_ready", notReady.join("\n"));

    const result = await walkFlow({ definition, walks: readWalks(copy), connections });
    if (!result.passed) throw Object.assign(new Refusal(422, "walks_failed", result.problems.join("\n")), { problems: result.problems });
    for (const name of prompts) {
      const tool = definition.tools[name];
      const { right, total, wrong } = await scoreTool(name, tool, { ask, address: ollama });
      if (right / total < tool.passMark) throw new Refusal(422, "score_too_low", `${name} has ${right} of ${total} examples right with ${tool.model}, and needs ${tool.passMark * 100}%. Wrong: ${wrong.map(({ example }) => example).join(", ")}.`);
    }
    // Also what a run may do by itself once a person has handed it over.
    const limits = [...limitExceptions(definition), ...handedLimits(definition)];
    if (limits.length && !acceptLimits) {
      throw Object.assign(new Refusal(409, "limits_not_accepted", `This does something that can't be undone without asking anyone. Accept it first:\n${limits.map(({ from, to, rule, handed_over }) => `From ${from} to ${to}, when ${rule} says yes${handed_over ? ", on a run that was handed over" : ""}.`).join("\n")}`), { limits });
    }

    const place = placeOf(home, { flow, version });
    // A folder with no record is from a publish that was cut off. Nothing ever ran from it.
    rmSync(place, { recursive: true, force: true });
    mkdirSync(dirname(place), { recursive: true });
    // The walks run the flow's own code, so look once more that it left the copy alone.
    if (fingerprint(copy) !== print) throw new Refusal(422, "files_changed", "The files changed while they were tested, so nothing was published.");
    renameSync(copy, place);
    store.addPublished({ flow, version, fingerprint: print, published_by: user.id, limits });
    return { flow, version, already: false };
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

// Every published version, for the live engine. Old ones too, because their runs may not have
// ended. Refuses to start when a file isn't what was tested.
export async function loadPublished({ home, store }) {
  const definitions = [];
  for (const one of store.published()) {
    const place = placeOf(home, one);
    if (!existsSync(place) || fingerprint(place) !== one.fingerprint) throw new Refusal(409, "published_changed", `The files of ${one.flow} ${one.version} aren't the ones that were tested.`);
    try {
      definitions.push(await loadFlow(place));
    } catch (error) {
      // A copy from before the flow file changed. It can't be edited or published again, so the
      // only way on is a fresh start.
      throw new Refusal(409, "published_outdated", `${one.flow} ${one.version} was published in an older form of the flow file:\n${error.message}\nSet the data folder aside to start fresh, then publish again.`);
    }
  }
  return definitions;
}
