// Keeps the list of the people who may sign in:
//
//   npm run user -- list
//   npm run user -- add ana editor author    a new user, with roles. `all` is every role
//   npm run user -- roles ana editor         other roles for a user
//   npm run user -- key ana                  a new sign-in key. The old one stops working
//   npm run user -- stop ana                 nothing of this user works any more
//
// It's for the sandbox, or for live with FLOWS_ENVIRONMENT=live. A change counts at once, also
// while Flows runs.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createUsers } from "./login.js";
import { Refusal } from "./refusal.js";
import { openStore } from "./store.js";

const name = process.env.FLOWS_ENVIRONMENT ?? "sandbox";
const [what, id, ...roles] = process.argv.slice(2);
const takes = { list: 0, add: 2, roles: 2, key: 1, stop: 1 }[what];
if (!["sandbox", "live"].includes(name) || takes === undefined || (takes > 0 && !id) || (takes === 2) !== roles.length > 0) {
  console.error("Say what to do, such as:\n  npm run user -- list\n  npm run user -- add ana editor author\n  npm run user -- roles ana editor\n  npm run user -- key ana\n  npm run user -- stop ana");
  process.exit(1);
}
const data = process.env.FLOWS_DATA ?? join(import.meta.dirname, "../data", name);
mkdirSync(data, { recursive: true, mode: 0o700 });
const store = openStore({ path: join(data, "flows.sqlite"), environment: name });
const users = createUsers({ store });
const shown = (key) => `Their sign-in key: ${key}\nIt's shown only this once. Give it to them in a safe way.`;
try {
  if (what === "list") console.log(users.list().map(({ id: user, roles: held, stopped }) => `${user}: ${held.join(", ")}${stopped ? " (stopped)" : ""}`).join("\n") || "There are no users yet.");
  if (what === "add") console.log(`Added ${id}, in ${name}.\n${shown(users.add(id, roles))}`);
  if (what === "roles") console.log((users.setRoles(id, roles), `Changed the roles of ${id}, in ${name}.`));
  if (what === "key") console.log(`${id} has a new key, in ${name}. The old one and what was signed in with it stopped working.\n${shown(users.newKey(id))}`);
  if (what === "stop") console.log((users.stop(id), `Stopped ${id}, in ${name}. To let them in again, give them a new key: npm run user -- key ${id}`));
} catch (error) {
  if (!(error instanceof Refusal)) throw error;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  store.close();
}
