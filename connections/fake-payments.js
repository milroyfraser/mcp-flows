// Payments that aren't, for the sandbox. No money moves, and nothing leaves this computer.
// Every payments connection has these functions:
//
//   openCheckout(order)      makes a page to pay on, and gives { checkout, address }
//   lookAt(checkout)         gives { status }: "paid", "open" or "expired"
//   closeCheckout(checkout)  makes sure nobody can pay there any more, and gives { status }:
//                            "closed", or "paid" when the money came in first
//   statusOf(payment)        gives { status }: "paid" or "unpaid"
//   pauseAccount(customer)   stops the customer's account, and gives { status }: "paused".
//                            Doing it twice changes nothing
//   readEvent(request)       see signed-events.js
//   refund(refund)           pays { order_id, amount } back, and gives { refund_id }
//   refundsOf(order_id)      gives the amounts paid back for an order so far
//   inTurn(order_id, work)   does `work` once nothing else is in its turn for this order, and
//                            gives what it gives. For looking and paying as one step
//
// The address goes nowhere, because there's nothing to pay. `answer` says what has happened to a
// checkout when someone looks. Without it, saying "I've paid" is enough here.

import { randomUUID } from "node:crypto";
import { localLog } from "./local-log.js";
import { readSigned } from "./signed-events.js";

export function fakePayments({ answer = () => "paid", secret, ...options }) {
  const log = localLog(options);
  const { now = () => new Date() } = options;
  // The last piece of work for each order that isn't done yet.
  const turns = new Map();
  function checkoutStatus(checkout) {
    const known = log.all().filter((entry) => entry.checkout === checkout);
    if (!known.length) throw new Error(`there's no checkout ${checkout}.`);
    return known.at(-1).status;
  }
  return {
    openCheckout(order) {
      const checkout = `checkout-${randomUUID()}`;
      log.add({ checkout, status: "open", ...order });
      return { checkout, address: `https://pay.example/${checkout}` };
    },
    lookAt(checkout) {
      const held = checkoutStatus(checkout);
      if (held !== "open") return { status: held === "closed" ? "expired" : held };
      const status = answer(checkout);
      if (status !== "open") log.add({ checkout, status });
      return { status };
    },
    closeCheckout(checkout) {
      if (checkoutStatus(checkout) === "paid") return { status: "paid" };
      log.add({ checkout, status: "closed" });
      return { status: "closed" };
    },
    statusOf: (payment) => ({ status: log.all().some((entry) => entry.payment === payment && entry.status === "paid") ? "paid" : "unpaid" }),
    pauseAccount(customer) {
      const paused = log.all().some((entry) => entry.customer === customer && entry.account === "paused");
      if (!paused) log.add({ customer, account: "paused" });
      return { status: "paused" };
    },
    readEvent: ({ headers, body }) => readSigned({ secret, headers, body, time: now().getTime() }),
    // Only here, to play the customer who pays after all.
    pay: (payment) => log.add({ payment, status: "paid" }),
    refund({ order_id, amount }) {
      const refund_id = `refund-${randomUUID()}`;
      log.add({ refund_id, order_id, amount });
      return { refund_id };
    },
    inTurn(order_id, work) {
      const mine = (turns.get(order_id) ?? Promise.resolve()).then(work);
      const done = mine.then(
        () => {},
        () => {},
      );
      turns.set(order_id, done);
      done.then(() => turns.get(order_id) === done && turns.delete(order_id));
      return mine;
    },
    refundsOf: (order_id) => log.all().filter((entry) => entry.refund_id && entry.order_id === order_id).map(({ amount }) => amount),
    log: log.all,
  };
}
