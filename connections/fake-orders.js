// Orders that aren't, for the sandbox. The made-up ones are written to a local file the first
// time, so you can add your own there. Every orders connection has this function:
//
//   find(order_id)  gives { known }, and when it's there also { paid }, what was paid for it

import { localLog } from "./local-log.js";

const MADE_UP = { 1001: 2490, 1002: 4999, 1003: 5000, 1004: 12900, 1005: 89900 };

export function fakeOrders(options) {
  const log = localLog(options);
  return {
    find(order_id) {
      if (!log.all().length) for (const [id, cents] of Object.entries(MADE_UP)) log.add({ order_id: id, paid: { cents, currency: "EUR" } });
      const order = log.all().findLast((one) => one.order_id === order_id);
      return order ? { known: true, paid: order.paid } : { known: false };
    },
  };
}
