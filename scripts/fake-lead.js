// Plays someone who fills in the form on a website, to try the new-lead flow in the sandbox.
// Start Flows first, with the same settings (see src/start.js).
//
//   npm run fake-lead
//   npm run fake-lead -- "We're 40 people and want to start on Monday."

import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fakeCrm } from "../connections/fake-crm.js";
import { data, sendEvent } from "./send-event.js";

const message = process.argv[2] ?? "We're 40 people and want to start in January. Can we see it this week?";
const lead = `lead-${randomUUID().slice(0, 8)}`;
fakeCrm({ file: join(data, "fake-crm.jsonl") }).addLead(lead, { company: "Example Company", people: 40, message });
await sendEvent("crm", "lead.created", { lead });
console.log(`${lead} came in, and the event was taken.`);
