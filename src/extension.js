// Flows as their own part of MCP: the methods of spec/flows.md, for a client that names the
// extension. A client that doesn't gets the tools in mcp.js, which do the same work.
//
// The methods are flows/list, flows/get, flows/start, flows/step, flows/propose, flows/act and
// flows/runs/list.
// Every one answers for the person behind the request, by the same rules as the tools.

import { fromJsonSchema, ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import { press } from "./engine.js";
import { isPersons, limitExceptions } from "./map.js";
import { newestOf, publicPart } from "./manifest.js";
import { Refusal } from "./refusal.js";
import { jsonSchemaOf } from "./shape.js";

export const FLOWS = "io.github.milroyfraser/flows";
export const REVISION = "0.1";
// The code of a refused call. JSON-RPC keeps -32768 to -32000 for itself and for MCP, so this
// is outside it. The word that says why is in `data.reason`.
export const REFUSED = -31000;

const CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
const VERSION = "io.modelcontextprotocol/protocolVersion";
// The revision of MCP in which a client says what it can do on each request.
const PER_REQUEST = "2026-07-28";

// What the client said it can do with flows on this request. Null when it didn't name them, named
// a revision this server doesn't know, or speaks an older MCP, where nothing is said per request.
export function flowsOf(context) {
  const envelope = context?.mcpReq?.envelope;
  const said = envelope?.[VERSION] === PER_REQUEST ? envelope[CAPABILITIES]?.extensions?.[FLOWS] : null;
  return said?.revision === REVISION ? said : null;
}
const MOST = 50;
const object = (properties, required = []) => fromJsonSchema({ type: "object", properties, required, additionalProperties: false });
const TEXT = { type: "string", minLength: 1, maxLength: 200 };
const CURSOR = { type: "string", maxLength: 200 };
const GROUPS = ["for_you", "started", "acted", "finished", "watching"];

// What a client that said it can't keep the proof from the model is told, when a choice needs one.
// The general words would send the person to a view that can't take the choice either.
const NO_PROOF_HERE = "This can't be undone, and this client said it can't keep the proof from the model. Open the run on the server's own page to choose.";
export function refusalFor(error, context) {
  const said = flowsOf(context);
  return error.code === "needs_view" && said && said.proof !== true ? NO_PROOF_HERE : error.message;
}

// `userOf` gives the person behind a request, as for the tools.
export function flowsExtension({ engine, userOf, onProblem = () => {} }) {
  const newest = () => [...newestOf(engine.flows()).values()];
  const mayStart = (user) => newest().filter(({ manifest }) => manifest.starts?.some((permission) => user.permissions.includes(permission)));
  // Someone has to do with a flow when one of their permissions is named in it.
  const permissionsOf = ({ manifest }) => new Set([...(manifest.starts ?? []), manifest.owner, ...manifest.lines.filter(isPersons).map(({ permission }) => permission)]);

  const listed = (definition) => {
    const { flow, version, title, description, input, states } = definition.manifest;
    return {
      name: flow,
      version,
      title,
      description,
      inputSchema: jsonSchemaOf(input),
      canEndInFinal: Object.values(states).some(({ type, tool }) => type === "work" && definition.tools[tool].labels.destructiveHint),
      automaticFinal: limitExceptions(definition).length > 0,
    };
  };

  const named = flowsOf;

  // A step, as section 7 has it. The proof goes only to a client that said it keeps it from the model.
  function stepOf(id, user, context) {
    const { view, code } = engine.show(id, user);
    const { waits_for: waitsFor, waits_for_words: waitsForWords, handed_over: handedOver, ...rest } = view;
    // Handing over is an experiment of this engine, and no part of the spec. A step only has
    // the key on a run that was handed over.
    return { step: { ...rest, waitsFor, waitsForWords, ...(handedOver ? { handedOver } : {}) }, ...(named(context)?.proof === true ? { _meta: { [FLOWS]: { proof: code } } } : {}) };
  }

  const answer = (work) => async (params, context) => {
    try {
      return await work(params, userOf(context), context);
    } catch (error) {
      if (error instanceof Refusal) throw new ProtocolError(REFUSED, refusalFor(error, context), { reason: error.code });
      onProblem(error);
      throw new ProtocolError(REFUSED, "Something went wrong on the server.", { reason: "failed" });
    }
  };

  return {
    id: FLOWS,
    setup(server) {
      server.capability({ revision: REVISION });
      // A client that didn't name the extension on this request is told there's no such method,
      // before anything it sent is looked at.
      const add = (method, schemas, handler) => {
        server.use(method, (request, context, next) => {
          if (!named(context)) throw new ProtocolError(ProtocolErrorCode.MethodNotFound, "Method not found");
          return next(request, context);
        });
        server.setRequestHandler(method, schemas, handler);
      };

      add(
        "flows/list",
        { params: object({ cursor: CURSOR }) },
        answer((_, user) => ({ flows: mayStart(user).map(listed) })),
      );

      add(
        "flows/get",
        { params: object({ name: TEXT, version: TEXT }, ["name"]) },
        answer(({ name, version }, user) => {
          const latest = newest().find(({ manifest }) => manifest.flow === name);
          const definition = version === undefined ? latest : engine.flows().find(({ manifest }) => manifest.flow === name && manifest.version === version);
          // A flow that has nothing to do with this person is not theirs to look at. The newest
          // version says who that is, also for an older map.
          if (!definition || ![...permissionsOf(latest)].some((permission) => user.permissions.includes(permission))) throw new Refusal(404, "no_flow", "There's no such flow.");
          return { flow: publicPart(definition) };
        }),
      );

      add(
        "flows/start",
        { params: object({ name: TEXT, input: { type: "object" }, propose: { type: "object", properties: { action: TEXT, data: { type: "object" } }, required: ["action", "data"], additionalProperties: false } }, ["name"]) },
        answer(async ({ name, input = {}, propose }, user, context) => {
          const definition = mayStart(user).find(({ manifest }) => manifest.flow === name);
          if (!definition) throw new Refusal(404, "no_flow", "There's no such flow.");
          const { flow, version } = definition.manifest;
          const run = await engine.start({ flow, version, input, user, ...(propose ? { propose } : {}) });
          // `already` says that no new run was made: this is the open one for the same thing.
          // `proposed` says whether the values that came with the start are now in the step's draft.
          return { ...stepOf(run.id, user, context), ...(run.already ? { already: true } : {}), ...(run.proposed === undefined ? {} : { proposed: run.proposed }), ...(run.why === undefined ? {} : { why: run.why }) };
        }),
      );

      add(
        "flows/step",
        { params: object({ run: TEXT }, ["run"]) },
        answer(({ run }, user, context) => stepOf(run, user, context)),
      );

      // Values the person gave in the conversation, for one action of the run's step. It chooses
      // nothing, so it needs no proof: the step then has them in `draft`, and a press sends them.
      add(
        "flows/propose",
        { params: object({ run: TEXT, step: { type: "integer" }, action: TEXT, data: { type: "object" } }, ["run", "step", "action", "data"]) },
        answer(({ run, step, action, data }, user, context) => {
          engine.propose({ run, step, action, data, user });
          return stepOf(run, user, context);
        }),
      );

      add(
        "flows/act",
        { params: object({ run: TEXT, step: { type: "integer" }, action: TEXT, data: { type: "object" }, proof: { type: "string", maxLength: 500 } }, ["run", "step", "action"]) },
        answer(async ({ run, step, action, data, proof }, user, context) => {
          await press(engine, { run, step, action, data, code: proof, user });
          return stepOf(run, user, context);
        }),
      );

      add(
        "flows/runs/list",
        { params: object({ group: { enum: GROUPS }, cursor: CURSOR }) },
        answer(({ group }, user) => {
          const all = engine.runsOf(user, { group });
          const runs = all.slice(0, MOST).map(({ run, group: kind }) => {
            const { id, started_by, started_at, changed_at, ended_at } = run;
            const base = { run: id, group: kind, startedBy: started_by, startedAt: started_at, changedAt: changed_at, endedAt: ended_at };
            try {
              const { view } = engine.show(id, user);
              return { ...base, flow: view.flow, title: view.title, status: view.status, about: view.about, waitsFor: view.waits_for, waitsForWords: view.waits_for_words };
            } catch (error) {
              if (!(error instanceof Refusal && error.code === "version_missing")) throw error;
              return { ...base, flow: run.flow, title: "Its flow version isn't loaded", status: "unknown", about: [], waitsFor: [], waitsForWords: [] };
            }
          });
          return { runs, more: Math.max(0, all.length - MOST) };
        }),
      );
    },
  };
}
