// A customer list that isn't one, for the sandbox. Every crm connection has these functions:
//
//   saveCustomer(customer)  saves it and gives { customer }, its ID. An email address that's
//                           there already is brought up to date, never added twice
//   findLead(lead)          gives what's known: { company, people, message }
//   sortLead(lead, kind)    puts the lead with its kind, and gives { lead }. Twice changes nothing
//   addTask({ lead, title })  gives someone in sales something to do, and gives { task }
//   readEvent(request)      see signed-events.js

import { randomUUID } from "node:crypto";
import { localLog } from "./local-log.js";
import { readSigned } from "./signed-events.js";

// There from the start, to try things with.
const LEADS = {
  "lead-1": { company: "Example Bakery", people: 12, message: "We'd like to start next month with all twelve of us. Can someone call me this week?" },
  "lead-2": { company: "Example Garden Club", people: 3, message: "What does it cost? No hurry, we're only looking around." },
};

export function fakeCrm({ secret, ...options }) {
  const log = localLog(options);
  const { now = () => new Date() } = options;
  const customers = () => [...new Map(log.all().filter(({ customer }) => customer).map(({ at, ...one }) => [one.email.toLowerCase(), one])).values()];
  function findLead(lead) {
    const { company, people, message } = log.all().find((entry) => entry.lead === lead && entry.message) ?? (Object.hasOwn(LEADS, lead) ? LEADS[lead] : {});
    if (!message) throw new Error(`there's no lead ${lead}.`);
    return { company, people, message };
  }
  return {
    saveCustomer(details) {
      const customer = customers().find(({ email }) => email.toLowerCase() === details.email.toLowerCase())?.customer ?? `customer-${randomUUID()}`;
      log.add({ customer, ...details });
      return { customer };
    },
    findLead,
    sortLead(lead, kind) {
      findLead(lead);
      log.add({ lead, kind });
      return { lead };
    },
    addTask({ lead, title }) {
      const task = `task-${randomUUID()}`;
      log.add({ task, lead, title });
      return { task };
    },
    readEvent: ({ headers, body }) => readSigned({ secret, headers, body, time: now().getTime() }),
    customers,
    // Only here, to play someone who fills in the form on a website.
    addLead: (lead, details) => log.add({ lead, ...details }),
    log: log.all,
  };
}
