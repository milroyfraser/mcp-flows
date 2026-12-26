// Signs an event and sends it to Flows on this computer, as an outside system would. Only
// for the sandbox. `called` is the file or the setting its secret is in. See src/start.js.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { signedHeaders } from "../connections/signed-events.js";

export const data = process.env.FLOWS_DATA ?? join(import.meta.dirname, "../data/sandbox");
export const fail = (words) => (console.error(words), process.exit(1));

export async function sendEvent(connection, type, details) {
  let secret = process.env[`FLOWS_${connection.toUpperCase()}_SECRET`];
  try {
    secret ||= readFileSync(join(data, `${connection}-secret`), "utf8").trim();
  } catch {
    fail("There's no secret to sign with yet. Run npm start first.");
  }
  const body = JSON.stringify({ id: `event-${randomUUID()}`, type, data: details });
  const address = `http://localhost:${process.env.FLOWS_PORT ?? 8170}/events/${connection}`;
  const response = await fetch(address, { method: "POST", headers: { "Content-Type": "application/json", ...signedHeaders({ secret, body }) }, body }).catch(() => fail(`Nothing answers at ${address}. Run npm start first.`));
  if (!response.ok) fail(`The event was refused: ${response.status}.`);
}
