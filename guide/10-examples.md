# Examples

- [Evening routine at home](#evening-routine-at-home)
- [Customer sign-up](#customer-sign-up)
- [Refund request](#refund-request)
- [New employee onboarding](#new-employee-onboarding)

## Introduction

Four flows, from no person to two people. Two are built and two are sketches. All data is made up.

## Evening routine at home

**Not built yet.** This is only a sketch of its flow file.

At sunset the flow checks who is home, locks the doors and lowers the heating. Nobody approves anything. A person is only told if a door won't lock. It would run on the home network, and a step that needs a model would use a small one on a computer at home.

```json
{
  "format": "0.1",
  "flow": "home.evening",
  "version": "0.1.0",
  "title": "Evening routine",
  "description": "At sunset: checks who is home, locks the doors and lowers the heating.",
  "input": {},
  "starts_on": { "connection": "home", "event": "sun.set" },
  "permissions": { "home:look_after": "look after the house" },
  "owner": "home:look_after",
  "start": "who_is_home",
  "states": {
    "who_is_home": { "type": "work", "title": "Check who is home", "tool": "presence.check" },
    "lock_doors": { "type": "work", "title": "Lock the doors", "tool": "doors.lock" },
    "lower_heating": { "type": "work", "title": "Lower the heating", "tool": "heating.lower", "takes": { "anyone_home": "who_is_home.anyone_home" } },
    "done": { "type": "end", "title": "The house is ready for the night" }
  },
  "lines": [
    { "from": "who_is_home", "to": "lock_doors", "who": "system", "rule": "always" },
    { "from": "lock_doors", "to": "lower_heating", "who": "system", "rule": "allLocked" },
    { "from": "lock_doors", "to": "needs_person", "who": "system", "rule": "always" },
    { "from": "lower_heating", "to": "done", "who": "system", "rule": "always" }
  ]
}
```

The map passes the loader's checks. Its tools and the `home` connection don't exist.

## Customer sign-up

**Built:** `flows/sign-up`.

A customer signs up for a plan. They choose on views, see the total with tax, and confirm once before the payment page opens:

```json
{ "from": "summary", "to": "open_checkout", "who": "accounts:sign_up", "action": "go_to_payment", "rule": "orderIsReady" },
```

The customer pays on the payment company's own page, so a card number never comes near the flow.

This example shows why flows should be a standard. The customer's AI client and the company have never met. The client can only follow the company's flow safely if both sides agree on what a flow, a step and a person's yes are.

> **Note**
> **Not built yet:** a company publishing its flows on its own domain, and a customer's own client finding them there.

## Refund request

**Built:** `flows/refund-request`. It needs a local model, through Ollama.

A clerk asks for a refund. A small one with a simple reason is paid at once. A manager approves every other one before money moves.

```json
{ "from": "sort_reason", "to": "pay_small", "who": "system", "rule": "isSmallAndSimple", "limit_exception": true },
{ "from": "sort_reason", "to": "review", "who": "system", "rule": "always" },
{ "from": "review", "to": "pay_out", "who": "refunds:approve", "action": "approve", "rule": "canBePaid" },
```

A manager can also send a request back. The clerk then gets their step again, with the manager's note and what they asked before, changes what is wrong, and sends it again. The run goes on as the first time. The line that sends it again forgets the note, the manager's step and what the small payment found. The request, the look at the order and the sorting of the reason are all done again, so by the time the run waits for the manager nothing is left from the first round. See [Going back](03-writing-a-flow.md#going-back).

```json
{ "from": "review", "to": "sent_back", "who": "refunds:approve", "action": "send_back" },
{ "from": "sent_back", "to": "request", "who": "system", "rule": "always" },
```

The note may be left out, so a request can be sent back from the server's web page, where there is no chat.

The first line of the first three is the declared limit: under 50 euro for the whole order. A small local model reads the reason and gives one of five words. Code decides what those words may do.

The manager's step is marked with `"without_person": { "action": "approve", "when": "isSmall" }`. Where a run may be handed over, a manager can let one run pay without them, if the refund is under 50 euro and can be paid. A larger one still waits for the manager. An approval that nobody gave is paid by `refund.pay_small`, which looks at the limit again right before paying. A handover covers the request the manager saw. When that request is sent back and asked again, the handover is over, and the new request waits for a manager like any other. See [Handing over](04-asking-a-person.md#handing-over).

## New employee onboarding

**Not built yet.**

A flow over several days with two permissions. The manager confirms the start date and the equipment. The new person fills in their details on their first day. Each waits for the other, and each sees only their own buttons.

The closest built examples: `flows/refund-request` has two people, one who asks and a manager who approves. `flows/failed-payment` waits three days.
