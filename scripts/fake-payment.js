// Plays the payment company, to try the failed-payment flow in the sandbox. Start MCP
// Flows first, with the same settings (see src/start.js).
//
//   npm run fake-payment                     a payment fails: sends a signed event
//   npm run fake-payment -- paid <payment>   the customer pays it after all

import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fakePayments } from "../connections/fake-payments.js";
import { data, fail, sendEvent } from "./send-event.js";

const [what = "failed", payment = `payment-${randomUUID().slice(0, 8)}`] = process.argv.slice(2);

if (what === "paid" && process.argv[3]) {
  fakePayments({ file: join(data, "fake-payments.jsonl") }).pay(payment);
  console.log(`${payment} is paid now.`);
} else if (what === "failed") {
  await sendEvent("payments", "payment.failed", { payment, customer: `customer-${payment}`, name: "Ana Example", email: "ana@example.com", amount: { cents: 2385, currency: "EUR" }, address: `https://pay.example/${payment}` });
  console.log(`${payment} failed, and the event was taken.`);
} else fail("Use it like this: npm run fake-payment, or npm run fake-payment -- paid <payment>");
