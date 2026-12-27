// Starts two runs, then is killed while the second one pays. See engine.test.js.

import { writeSync } from "node:fs";
import { createEngine, loadFlow, openStore } from "../../src/index.js";

const store = openStore({ path: process.argv[2], environment: "sandbox" });
const connections = { database: { find: () => ({ known: true }) }, payments: { refund: () => process.kill(process.pid, "SIGKILL") } };
const engine = createEngine({ store, environment: { name: "sandbox", connections }, flows: [await loadFlow(`${import.meta.dirname}/refund`)] });
const start = () => engine.start({ flow: "test.refund", version: "1.0.0", input: { order_id: "o-1", amount: { cents: 9000, currency: "EUR" } }, user: { id: "ana", permissions: ["refunds:request"] } });

const waiting = await start();
const cutOff = await start();
writeSync(1, JSON.stringify({ waiting, cutOff }));
const user = { id: "ben", permissions: ["refunds:approve"] };
await engine.act({ run: cutOff.id, step: cutOff.step, action: "approve", code: engine.show(cutOff.id, user).code, user });
