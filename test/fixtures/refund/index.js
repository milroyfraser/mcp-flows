const labels = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

export const tools = {
  "orders.find": {
    description: "Finds an order.",
    labels: { ...labels, readOnlyHint: true, idempotentHint: true },
    deterministic: true,
    connections: ["database"],
    input: { order_id: "string" },
    output: { known: "boolean" },
    run: ({ input, connections }) => connections.database.find(input.order_id),
  },
  "payments.refund": {
    description: "Pays money back. This can't be undone.",
    labels: { ...labels, destructiveHint: true },
    deterministic: true,
    connections: ["payments"],
    time_limit: "1s",
    input: { order_id: "string", amount: "money" },
    output: { refund_id: "string" },
    run: ({ input, connections, signal }) => connections.payments.refund(input, signal),
  },
};

export const rules = {
  isSmall: ({ input, look_up }) => look_up.known && input.amount.currency === "EUR" && input.amount.cents > 0 && input.amount.cents < 5000,
  isKnown: ({ look_up }) => look_up.known,
};

export const views = {
  approval: {
    shows: { order_id: "string", amount: "money" },
    actions: { approve: {}, reject: { reason: "text" }, change: { amount: "money" }, later: {} },
    text: ({ order_id, amount }) => `Refund ${(amount.cents / 100).toFixed(2)} ${amount.currency} for order ${order_id}?`,
  },
};
