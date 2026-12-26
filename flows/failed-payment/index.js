// Follow up a failed payment. The payment company's event starts it, and nobody has to look:
// a reminder, three days of waiting, one look whether the money came in, and a pause if not.
//
// The reminder is always these words, with the customer's own details filled in.

const words = ({ cents, currency }) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")} ${currency}`;

export const tools = {
  "reminder.send": {
    description: "Mails the customer a fixed reminder that a payment failed.",
    // A fixed reminder is a normal change. But sending it twice isn't the same as once.
    labels: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    deterministic: true,
    connections: ["mail"],
    input: { name: "string", email: "string", amount: "money", address: "url" },
    output: { message: "string" },
    run: ({ input: { name, email, amount, address }, connections, signal }) =>
      connections.mail.send(
        {
          to: email,
          subject: "Your payment didn't go through",
          text: `Hello ${name},\n\nYour payment of ${words(amount)} didn't go through. You can pay here:\n${address}\n\nIf it hasn't come in after three days, we'll pause your account. Nothing is deleted, and it can be opened again.`,
        },
        signal,
      ),
  },
  "payments.check_paid": {
    description: "Looks whether a payment that failed was paid after all.",
    labels: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    deterministic: true,
    connections: ["payments"],
    input: { payment: "string" },
    output: { status: ["paid", "unpaid"] },
    run: ({ input, connections, signal }) => connections.payments.statusOf(input.payment, signal),
  },
  "account.pause": {
    description: "Pauses the customer's account. It can be opened again, and nothing is deleted.",
    labels: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    deterministic: true,
    connections: ["payments"],
    input: { customer: "string" },
    output: { status: ["paused"] },
    run: ({ input, connections, signal }) => connections.payments.pauseAccount(input.customer, signal),
  },
};

export const rules = {
  wasPaid: ({ check }) => check.status === "paid",
  stillUnpaid: ({ check }) => check.status === "unpaid",
};
