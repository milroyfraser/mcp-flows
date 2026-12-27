// Starts Flows: one process, one port, one database file.
//
//   FLOWS_ENVIRONMENT  sandbox (the default) or live
//   FLOWS_PORT         8170
//   FLOWS_DATA         the folder for the database, data/<environment> by default
//   FLOWS_OLLAMA       where Ollama is on this computer, http://127.0.0.1:11434 by default
//   FLOWS_ADDRESS      where people reach it, such as https://flows.example.com.
//                      http://localhost:<port> by default
//   FLOWS_PAYMENTS_SECRET  what payment events are signed with. Made on the first start if it isn't set
//   FLOWS_CRM_SECRET       the same, for events about leads
//   FLOWS_LONGEST_WAIT     such as 10s. Makes every wait that short, views too, to try things out
//   FLOWS_LEVEL            ask (the default) or hand_over. With hand_over, a person can let a run go on
//                          without them at the steps its flow marks for that. Only for the sandbox
//
// Live runs only what `npm run go-live` has published, with the real services whose settings
// are there. connections/live.js lists those settings.
//
// People sign in with a key. `npm run user` keeps the list of them. See login.js.

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { liveConnections } from "../connections/live.js";
import { sandboxConnections } from "../connections/sandbox.js";
import { readView } from "./view.js";
import { createEngine, startClock } from "./engine.js";
import { createHttp } from "./http.js";
import { createLogin, createUsers } from "./login.js";
import { loadFlow } from "./manifest.js";
import { createMcp } from "./mcp.js";
import { loadPublished } from "./publish.js";
import { Refusal } from "./refusal.js";
import { openStore } from "./store.js";
import { createWeb } from "./web.js";

const root = join(import.meta.dirname, "..");
const name = process.env.FLOWS_ENVIRONMENT ?? "sandbox";
const port = Number(process.env.FLOWS_PORT ?? 8170);
const data = process.env.FLOWS_DATA ?? join(root, "data", name);
const live = name === "live";
if (!live && name !== "sandbox") {
  console.error("FLOWS_ENVIRONMENT must be sandbox or live.");
  process.exit(1);
}
mkdirSync(data, { recursive: true, mode: 0o700 });

function secretOf(setting, called) {
  if (process.env[setting]) return process.env[setting];
  const file = join(data, called);
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString("base64url"), { mode: 0o600 });
  return readFileSync(file, "utf8").trim();
}

const onProblem = (problem) => console.error(new Date().toISOString(), problem);
const store = openStore({ path: join(data, "flows.sqlite"), environment: name });
// Says why it can't start, and stops.
const orStop = async (work) => {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof Refusal) && !live) throw error;
    console.error(`Flows can't start ${name}.\n${error.message}`);
    store.close();
    process.exit(1);
  }
};
// Short waits are for trying things out. Live, they would cut real time limits short.
if (live && process.env.FLOWS_LONGEST_WAIT) await orStop(() => Promise.reject(new Refusal(422, "bad_environment", "FLOWS_LONGEST_WAIT is only for the sandbox. Take it away to start live.")));
const sandboxFlows = () => Promise.all(readdirSync(join(root, "flows"), { withFileTypes: true }).filter((one) => one.isDirectory()).map((one) => loadFlow(join(root, "flows", one.name))));
const flows = await orStop(() => (live ? loadPublished({ home: join(data, "published"), store }) : sandboxFlows()));
if (!flows.length) await orStop(() => Promise.reject(new Refusal(409, "nothing_published", "Nothing is published yet. Publish a flow first, such as: npm run go-live -- flows/publish-post")));
const connections = await orStop(() => (live ? liveConnections(process.env) : sandboxConnections(data, { paymentsSecret: secretOf("FLOWS_PAYMENTS_SECRET", "payments-secret"), crmSecret: secretOf("FLOWS_CRM_SECRET", "crm-secret") })));
const engine = await orStop(() => createEngine({ store, flows, environment: { name, connections, longest_wait: (!live && process.env.FLOWS_LONGEST_WAIT) || undefined, ollama: process.env.FLOWS_OLLAMA, level: process.env.FLOWS_LEVEL || undefined } }));

const failed = await engine.recover();
if (failed.length) onProblem(`These runs couldn't go on: ${failed.join(", ")}`);
const stopClock = startClock(engine, { onProblem });

const everyPermission = [...new Set(flows.flatMap(({ manifest, tools }) => [...(manifest.starts ?? []), manifest.owner, ...manifest.lines.map(({ permission }) => permission).filter(Boolean), ...Object.values(tools).flatMap(({ examplesOwner }) => examplesOwner ?? [])]))].filter((permission) => permission !== "system");

// The address has the port in it, and the port is only known once it listens.
const login = {};
const mcp = createMcp({ engine, page: readView(), userOf: (context) => context.http.authInfo.extra.user, onProblem });
const web = createWeb({ engine, onProblem });
const http = createHttp({ mcp, engine, web, login, onProblem });
http.listen(port, "127.0.0.1", async () => {
  Object.assign(login, await orStop(async () => createLogin({ store, address: process.env.FLOWS_ADDRESS || `http://localhost:${http.address().port}`, everyPermission: () => everyPermission })));
  // So that a first start can be used at once, it makes one user with every permission.
  const firstKey = store.users().length ? null : createUsers({ store }).add("operator", ["all"]);
  console.log(`Flows, ${name}, with ${flows.length} flow${flows.length === 1 ? "" : "s"}.`);
  console.log(`MCP address: ${login.mcpAddress}`);
  console.log(`Web page: ${login.address}/flows`);
  if (firstKey) console.log(`There was no user yet, so there's one now: operator, with every permission.\nIts sign-in key: ${firstKey}\nIt's shown only this once. Keep it to yourself: whoever has it can do what you can.`);
  else console.log("People sign in with their key. See them with: npm run user -- list");
  if (live) console.log("This is live. What a run does here is real.");
  if (connections.crm) console.log(`Lead events: http://localhost:${http.address().port}/events/crm`);
  if (connections.payments) console.log(`Payment events: http://localhost:${http.address().port}/events/payments`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    stopClock();
    http.close(() => {
      store.close();
      process.exit(0);
    });
    http.closeIdleConnections();
  });
}
