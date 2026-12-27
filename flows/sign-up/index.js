// Sign up for a plan. There's no prompt in it: the customer chooses, and code does the sums.
//
// Nothing here takes money. The customer pays on the payment company's own page, so a view
// number never comes near this flow. And "I've paid" is only a reason to go and look.

// Made-up prices, before tax, in cents.
const CURRENCY = "EUR";
const PLANS = { Starter: 1900, Team: 4900, Business: 19900 };
const TOKENS = { None: 0, "1 million": 1000, "10 million": 9000 };
// In hundredths of a percent, so 2550 is 25.5%. Only an example: what tax a real sale needs
// depends on more than the country.
const TAX = { Finland: 2550, France: 2000, Germany: 1900, Ireland: 2300, Netherlands: 2100 };
const COUNTRIES = Object.keys(TAX);

const money = (cents) => ({ cents, currency: CURRENCY });
const words = ({ cents, currency }) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")} ${currency}`;

// Whole numbers all the way. Half a cent goes up.
export const taxOn = (cents, rate) => Math.floor((cents * rate + 5000) / 10_000);

const customer = { name: "string", email: "string", country: COUNTRIES };
const choice = { plan: Object.keys(PLANS), tokens: Object.keys(TOKENS) };

export const tools = {
  "prices.list": {
    description: "Lists the plans and the token bundles, with their prices before tax.",
    labels: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    deterministic: true,
    input: {},
    output: { plans: "text", tokens: "text" },
    run: () => ({
      plans: Object.entries(PLANS).map(([name, cents]) => `${name}: ${words(money(cents))} a month`).join("\n"),
      tokens: Object.entries(TOKENS).map(([name, cents]) => `${name}: ${cents ? `${words(money(cents))}, once` : "only what the plan has"}`).join("\n"),
    }),
  },
  "order.add_up": {
    description: "Adds up what to pay today and each month, with tax.",
    labels: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    deterministic: true,
    input: { ...customer, ...choice },
    output: { ...customer, ...choice, before_tax: "money", tax_rate: "string", tax: "money", total: "money", monthly: "money", once: "money", to_fix: "text?", ready: "boolean" },
    run({ input }) {
      const [name, email] = [input.name.trim(), input.email.trim()];
      const problems = [];
      if (!name) problems.push("The name is empty.");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@.]+$/.test(email)) problems.push("The email address isn't complete.");

      const rate = TAX[input.country];
      const [plan, tokens] = [PLANS[input.plan], TOKENS[input.tokens]];
      // Tax is worked out for each part, so today's total is exactly the two parts that are paid.
      const [planTax, tokensTax] = [taxOn(plan, rate), taxOn(tokens, rate)];
      return {
        ...input,
        name,
        email,
        before_tax: money(plan + tokens),
        tax_rate: `${rate / 100}%`,
        tax: money(planTax + tokensTax),
        total: money(plan + planTax + tokens + tokensTax),
        monthly: money(plan + planTax),
        once: money(tokens + tokensTax),
        ready: !problems.length,
        ...(problems.length ? { to_fix: problems.join("\n") } : {}),
      };
    },
  },
  "payments.open_checkout": {
    description: "Opens a page where the customer can pay. It takes no money itself.",
    labels: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    deterministic: true,
    connections: ["payments"],
    input: { email: "string", ...choice, monthly: "money", once: "money" },
    output: { checkout: "string", address: "url" },
    run: ({ input, connections, signal }) => connections.payments.openCheckout(input, signal),
  },
  "payments.check": {
    description: "Looks whether the payment came in.",
    labels: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    deterministic: true,
    connections: ["payments"],
    input: { checkout: "string" },
    output: { status: ["paid", "open", "expired"], note: "string?" },
    async run({ input, connections, signal }) {
      const { status } = await connections.payments.lookAt(input.checkout, signal);
      return { status, ...(status === "open" ? { note: "The payment hasn't come in yet. If you did pay, try again in a minute." } : {}) };
    },
  },
  "payments.close_checkout": {
    description: "Closes the payment page, so nobody can pay for a sign-up that stopped.",
    labels: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    deterministic: true,
    connections: ["payments"],
    input: { checkout: "string" },
    output: { status: ["paid", "closed"] },
    run: ({ input, connections, signal }) => connections.payments.closeCheckout(input.checkout, signal),
  },
  "crm.save_customer": {
    description: "Saves the customer, or brings the one with this email address up to date.",
    labels: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    deterministic: true,
    connections: ["crm"],
    input: { ...customer, ...choice, checkout: "string" },
    output: { customer: "string" },
    run: ({ input, connections, signal }) => connections.crm.saveCustomer(input, signal),
  },
};

export const rules = {
  orderIsReady: ({ add_up }) => add_up.ready,
  paymentCameIn: ({ check_payment }) => check_payment.status === "paid",
  checkoutExpired: ({ check_payment }) => check_payment.status === "expired",
  paidBeforeClosing: ({ close_checkout }) => close_checkout.status === "paid",
};

export const views = {
  plan: {
    shows: { prices: "text" },
    actions: { choose: { plan: choice.plan } },
    labels: { prices: "Plans, before tax", choose: "Choose this plan" },
    text: ({ prices }) => `Plans, before tax:\n${prices}`,
  },
  tokens: {
    shows: { prices: "text" },
    actions: { choose: { tokens: choice.tokens } },
    labels: { prices: "Extra AI tokens, before tax", tokens: "Extra tokens", choose: "Go on" },
    text: ({ prices }) => `Extra AI tokens, before tax:\n${prices}`,
  },
  order: {
    shows: { to_fix: "text?", ...customer, ...choice, before_tax: "money", tax_rate: "string", tax: "money", total: "money", monthly: "money" },
    actions: { go_to_payment: {}, save_changes: { ...customer, ...choice }, cancel: {} },
    labels: { to_fix: "Fix this first", tokens: "Extra tokens", total: "To pay today", monthly: "Then each month, with tax", cancel: "Don't sign up" },
    text: ({ to_fix, name, email, country, plan, tokens, before_tax, tax_rate, tax, total, monthly }) =>
      [
        to_fix && `Fix this first:\n${to_fix}\n`,
        `Name: ${name}`,
        `Email: ${email}`,
        `Country: ${country}`,
        `Plan: ${plan}`,
        `Extra tokens: ${tokens}`,
        `Before tax: ${words(before_tax)}`,
        `Tax (${tax_rate}): ${words(tax)}`,
        `To pay today: ${words(total)}`,
        `Then each month, with tax: ${words(monthly)}`,
      ]
        .filter(Boolean)
        .join("\n"),
  },
  payment: {
    shows: { note: "string?", total: "money", address: "url" },
    actions: { paid: {}, cancel: {} },
    labels: { note: "Not paid yet", total: "To pay today", address: "Pay here", paid: "I've paid", cancel: "Don't sign up" },
    text: ({ note, total, address }) => [note, `To pay today: ${words(total)}`, `Pay here: ${address}`].filter(Boolean).join("\n"),
  },
  welcome: {
    shows: { name: "string", ...choice, total: "money" },
    actions: {},
    labels: { tokens: "Extra tokens", total: "Paid today" },
    text: ({ name, plan, tokens, total }) => `${name} has the ${plan} plan. Extra tokens: ${tokens}. Paid today: ${words(total)}.`,
  },
};
