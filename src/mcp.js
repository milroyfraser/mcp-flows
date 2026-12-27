// The MCP address. Each flow is one tool that starts a run and gives the first view. A
// button on the view calls flows_press, which gives the next one.
//
// A tool's result has three parts, for three readers:
//   content            words, for the model and for a client that can't show views
//   structuredContent  what the view shows
//   _meta              the view's code. It's the part the spec keeps from the model
// So the code may only ever be put in _meta. See engine.js for what it's for.

import { createMcpHandler, fromJsonSchema, McpServer } from "@modelcontextprotocol/server";
import { press as pressOn } from "./engine.js";
import { flowsExtension, flowsOf, refusalFor } from "./extension.js";
import { newestOf } from "./manifest.js";
import { firstChoices, limitExceptions } from "./map.js";
import { Refusal } from "./refusal.js";
import { jsonSchemaOf } from "./shape.js";

export const VIEW = "ui://mcp-flows/view.html";
export const CODE = "mcp-flows/code";
const VIEW_TYPE = "text/html;profile=mcp-app";
const NAME = "mcp-flows";
const VERSION = "0.1.0";

// "post.publish" as "start_post_publish", because clients allow no dots in a tool's name.
// The kinds of run a person has, as the list says them. See `partOf` in engine.js.
const MOST_RUNS = 50;
const GROUPS = { for_you: "Waits for you", started: "Started by you", acted: "You acted on", finished: "Finished", watching: "Watching" };

// How a value of a type is written, for the model. Money is the one it gets wrong by itself:
// "70 euros" is not 70.
const formOf = (type) => (type.replace("?", "") === "money" ? `money, as { "cents": 7000, "currency": "EUR" } for 70 euros` : type.replace("?", "")) + (type.endsWith("?") ? ", may be left out" : "");

export const toolNameOf = (flow) => `start_${flow.replaceAll(/[.-]/g, "_")}`;

// `page` is the view's HTML. `userOf` gives the person behind a request, from what the tool was called with.
// MCP asks a server to give its structured content as text too, for a client that passes on
// only the text. Some clients give a view just that, so the view reads it from here.
const inText = (structured) => ({ type: "text", text: JSON.stringify(structured) });

export function createMcp({ engine, page, userOf, onProblem = () => {} }) {
  // A flow only an event can start gets no tool.
  const offered = [...newestOf(engine.flows()).values()].filter(({ manifest }) => manifest.starts);
  const names = offered.map(({ manifest }) => toolNameOf(manifest.flow));
  if (new Set(names).size !== names.length) throw new Refusal(422, "names_clash", "Two flows would get the same tool name.");

  // What a run is about, in a few words: "order 1004". Money is said as an amount.
  const said = (value) => (value !== null && typeof value === "object" ? (Number.isInteger(value.cents) && typeof value.currency === "string" ? `${(value.cents / 100).toFixed(2)} ${value.currency}` : JSON.stringify(value)) : String(value));
  const aboutWords = (about = []) => about.map(({ label, value }) => `, ${label[0].toLowerCase()}${label.slice(1)} ${said(value)}`).join("");

  // A client that names the flows extension but doesn't say it keeps the proof from the model
  // gets no proof here either. See section 3 of spec/flows.md.
  // `unused` says why values that came with a start were not proposed on the open run.
  function shown(id, user, context, already = false, unused = null) {
    const said = flowsOf(context);
    const { view, code } = engine.show(id, user);
    const typed = (fields) => fields.map(({ name: field, type }) => (Array.isArray(type) ? `${field}: ${type.join(" or ")}` : `${field}: ${formOf(type)}`)).join(", ");
    const choices = view.actions.map(({ name, label, fields, needs, has = [], final, blocked }) => {
      // Only what nobody has given yet is needed. What the step already has can be changed, and
      // a field that may stay empty is only offered.
      // What is proposed for this choice already isn't asked for again.
      const drafted = view.draft?.action === name ? view.draft.fields.map(({ name: field }) => field) : [];
      const offered = fields.filter((field) => drafted.includes(field.name));
      const missing = fields.filter(({ name: field }) => (!needs || needs.includes(field)) && !drafted.includes(field));
      const there = fields.filter((field) => !missing.includes(field) && !offered.includes(field) && has.includes(field.name));
      const free = fields.filter((field) => !missing.includes(field) && !offered.includes(field) && !there.includes(field));
      const notes = [offered.length && `${offered.map(({ name: field }) => field).join(", ")} already proposed, so don't propose ${offered.length > 1 ? "them" : "it"} again`, missing.length && `needs ${typed(missing)}, which you pass with flows_propose`, there.length && `already has ${typed(there)}, which flows_propose can change`, free.length && `can take ${typed(free)}, with flows_propose`, final && "only on the view", blocked && "not possible now"].filter(Boolean);
      return `- ${name}: ${label}${notes.length ? ` (${notes.join("; ")})` : ""}`;
    });
    const proposed = view.draft && `Proposed for ${view.draft.action}: ${JSON.stringify(Object.fromEntries(view.draft.fields.map(({ name, value }) => [name, value])))}. The view shows this, so don't repeat the values in your answer. ${view.draft.missing.length ? `Still needed: ${view.draft.missing.map(({ name }) => name).join(", ")}. Ask the person, then propose those too.` : "Nothing is chosen yet: the person confirms it with their own press there."}`;
    // The step's title is a question to the person the run waits for. For anyone else it would
    // read as their own, so they get who the run waits for, which is all their `text` says.
    const theirs = view.group !== "for_you" && view.status === "waiting";
    const waits = view.waits_for_words.length ? `waits for someone who may ${view.waits_for_words.join(" or ")}` : "waiting";
    const words = [already && "The person already has an open run for this. No new one was started: this is the open one, where it was left. Tell them so.", unused && `The values you passed were not proposed on it: ${unused}`, theirs ? `${view.flow}: ${waits}.` : `${view.flow}: ${view.title}`, (!theirs || !view.waits_for_words.length) && view.text, choices.length && `The person can choose:\n${choices.join("\n")}\nWait for them. Don't choose for them.`, proposed, "A view that is drawn shows all of this, also when the person only asked what is happening. Say in one line where the run stands and what they can do next. Never restate a value the view shows.", `Run ${view.run}, step ${view.step}.`];
    return { content: [{ type: "text", text: words.filter(Boolean).join("\n\n") }, inText({ view })], structuredContent: { view }, ...(said && said.proof !== true ? {} : { _meta: { [CODE]: code } }) };
  }

  // What went wrong, in words a person can use. Anything unexpected stays on the server.
  const answer = (work) => async (input, context) => {
    try {
      return await work(input, userOf(context), context);
    } catch (error) {
      if (!(error instanceof Refusal)) onProblem(error);
      const { code, message } = error instanceof Refusal ? { code: error.code, message: refusalFor(error, context) } : { code: "failed", message: "Something went wrong on the server." };
      return { isError: true, content: [{ type: "text", text: message }, inText({ refused: code, message })], structuredContent: { refused: code, message } };
    }
  };

  async function press({ run, step, action, data, code }, user, context) {
    await pressOn(engine, { run, step, action, data, code, user });
    return shown(run, user, context);
  }

  const RUN = { run: { type: "string", description: "The run's ID." }, step: { type: "integer", description: "The step the view was made for." }, action: { type: "string", description: "The choice, by its name." }, data: { type: "object", description: "What the choice needs, by field." } };
  const ui = { ui: { resourceUri: VIEW } };

  // A server is made for each request, so each person is offered only the flows they may start,
  // the same way the web page lists them. Someone who can't be told gets none.
  function serverFor({ authInfo } = {}) {
    let permissions = [];
    try {
      permissions = userOf({ http: { authInfo } }).permissions;
    } catch {
      // Nobody is signed in on this request. The tools that need a run still say so themselves.
    }
    const server = new McpServer(
      { name: NAME, version: VERSION },
      { instructions: "These tools run flows: fixed steps that an AI client follows. Some steps need a person. A run stops at a view when a person has to decide. Never decide for the person. A client that draws the view already shows them its values and its choices. The view is the answer, also when they ask what is happening with a run: say in one short line where the run stands and what they can do next, and never restate a value the view shows. Only where no view is drawn, tell them what it says and what they can choose. A view has no boxes to type in. When a choice needs values, ask the person in the chat, pass what they said with flows_propose, and let them confirm on the view. Never make values up. Choices marked \"only on the view\" can't be passed on as text." , extensions: [flowsExtension({ engine, userOf, onProblem })] },
    );
    server.registerResource("view", VIEW, { mimeType: VIEW_TYPE, description: "Shows the view of a run." }, async () => ({ contents: [{ uri: VIEW, mimeType: VIEW_TYPE, text: page, _meta: { ui: { prefersBorder: true } } }] }));

    for (const definition of offered.filter(({ manifest }) => manifest.starts.some((permission) => permissions.includes(permission)))) {
      const { flow, version, title, description, input } = definition.manifest;
      const tools = Object.values(definition.tools);
      // A flow that starts at a person's step takes what the person already said for it in the
      // same call, under `propose` and the choice's name. So the start input and a choice can
      // have a field of the same name. A flow whose own input has `propose` doesn't get this.
      const first = Object.hasOwn(input, "propose") ? null : firstChoices(definition, permissions);
      const schema = jsonSchemaOf(input);
      if (first) schema.properties.propose = { type: "object", description: "What the person already said for one choice of the first step. Give one choice, with only the values they said.", properties: Object.fromEntries(Object.entries(first).map(([name, shape]) => [name, { ...jsonSchemaOf(shape), required: [] }])), additionalProperties: false, maxProperties: 1 };
      server.registerTool(
        toolNameOf(flow),
        {
          title,
          description: first ? `${description} Pass the values the person already gave for the first step in \`propose\`, in this same call, and don't call flows_propose after it.` : description,
          inputSchema: fromJsonSchema(schema),
          // Starting one changes nothing that can't be undone, unless the file has an automatic way there.
          annotations: { readOnlyHint: false, destructiveHint: limitExceptions(definition).length > 0, idempotentHint: false, openWorldHint: tools.some(({ labels }) => labels.openWorldHint) },
          _meta: ui,
        },
        answer(async (given, user, context) => {
          const { propose: offered, ...rest } = given;
          // A choice with no values is no proposal.
          const [action, data] = first ? (Object.entries(offered ?? {}).find(([, values]) => Object.keys(values ?? {}).length) ?? []) : [];
          const run = await engine.start(first ? { flow, version, input: rest, user, ...(action ? { propose: { action, data } } : {}) } : { flow, version, input: given, user });
          return shown(run.id, user, context, run.already === true, run.proposed === false ? run.why : null);
        }),
      );
    }

    server.registerTool(
      "flows_runs",
      {
        title: "List runs",
        description: "Lists this person's runs, newest first: the ones that wait for them, the ones they started, the ones they made a choice on, and the ones they watch as a flow's owner. Give `group` to get only one kind. A line says what its run is about where the flow names that. Open only the run the person asked about, not every run in the list.",
        inputSchema: fromJsonSchema({ type: "object", properties: { group: { enum: Object.keys(GROUPS) } }, additionalProperties: false }),
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      answer(async ({ group }, user) => {
        const all = engine.runsOf(user, { group });
        const lines = all.slice(0, MOST_RUNS).map(({ run: { id }, group: kind }) => {
          try {
            const { view } = engine.show(id, user);
            const waits = kind !== "for_you" && view.waits_for_words.length ? ` Waits for someone who may ${view.waits_for_words.join(" or ")}.` : "";
            // Someone the run doesn't wait for isn't given the question of the step.
            return `- ${GROUPS[kind]}: ${view.flow}${aboutWords(view.about)}${kind !== "for_you" && view.status === "waiting" ? "" : `: ${view.title}`}.${waits} Run ${id}`;
          } catch {
            return `- ${GROUPS[kind]}: a run whose flow version isn't loaded. Run ${id}`;
          }
        });
        if (all.length > MOST_RUNS) lines.push(`${all.length - MOST_RUNS} older runs aren't listed.`);
        return { content: [{ type: "text", text: lines.join("\n") || "There are no runs." }] };
      }),
    );
    server.registerTool(
      "flows_open",
      { title: "Open a run", description: "Shows the view of a run.", inputSchema: fromJsonSchema({ type: "object", properties: { run: RUN.run }, required: ["run"], additionalProperties: false }), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, _meta: ui },
      answer(async ({ run }, user, context) => shown(run, user, context)),
    );
    server.registerTool(
      "flows_propose",
      {
        title: "Propose values for a choice",
        description: "Passes on the values the person gave in the chat for one choice of a view, such as a reason or a new amount. It chooses nothing: the view shows the values, and the person confirms them there. A value you leave out stays as the view shows it, so pass what you have and add the rest when the person says it. Only pass what the person said.",
        inputSchema: fromJsonSchema({ type: "object", properties: RUN, required: ["run", "step", "action", "data"], additionalProperties: false }),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        _meta: ui,
      },
      answer(({ run, step, action, data }, user, context) => (engine.propose({ run, step, action, data, user }), shown(run, user, context))),
    );
    server.registerTool(
      "flows_answer",
      {
        title: "Pass on an answer",
        description: "Passes on what the person chose, for a client that can't show views. Only use it after the person said their choice. Choices that can't be undone are refused here.",
        inputSchema: fromJsonSchema({ type: "object", properties: RUN, required: ["run", "step", "action"], additionalProperties: false }),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
        _meta: ui,
      },
      answer(({ run, step, action, data }, user, context) => press({ run, step, action, data }, user, context)),
    );
    server.registerTool(
      "flows_press",
      {
        title: "Press a button on a view",
        description: "Used by the view itself.",
        inputSchema: fromJsonSchema({ type: "object", properties: { ...RUN, code: { type: "string" } }, required: ["run", "step", "action", "code"], additionalProperties: false }),
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
        // Keeps it out of the model's list. That's only tidy: the code is what protects it.
        _meta: { ui: { resourceUri: VIEW, visibility: ["app"] } },
      },
      answer(press),
    );
    return server;
  }

  return createMcpHandler(serverFor, { onerror: onProblem, maxRequestBodySize: 1_000_000 });
}
