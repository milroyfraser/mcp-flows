# Asking a person

- [Views](#views)
- [Choices](#choices)
- [Choices that can't be undone](#choices-that-cant-be-undone)
- [An experiment: handing over](#an-experiment-handing-over)

## Introduction

When a person must decide, the run waits at a view. A view shows a few facts and a few buttons. You say what is on it. One page draws every view, so you write nothing about looks.

## Views

A view lives in `index.js`. This one is from the [quickstart](02-quickstart.md).

```js
export const views = {
  request: {
    shows: { name: "string", day: "date", weekday: "string", reason: "text?" },
    actions: { approve: {}, refuse: { why: "text" } },
    text: ({ name, day, weekday, reason }) => [`${name} asks for ${weekday} ${day} off.`, reason].filter(Boolean).join("\n"),
  },
};
```

- `shows` is the facts: a name and a type for each. A `?` means it can be missing.
- `actions` is the buttons.
- `text` says the same in words. The AI client reads it, and so does a client that can't draw views.

The types are `string`, `text`, `integer`, `number`, `boolean`, `url`, `date` and `money`, or a list of words to choose from.

## Choices

A button can ask for something. `refuse` asks for a reason:

```js
actions: { approve: {}, refuse: { why: "text" } },
```

Each button needs a line in the map that says who may press it and where it leads:

```json
{ "from": "review", "to": "refused", "permission": "days_off:approve", "action": "refuse" }
```

A person without the permission `days_off:approve` doesn't get the button. If they try anyway, the server refuses.

`labels` gives a button or a fact other words. Without one, `order_id` is shown as "Order id".

## Choices that can't be undone

Some tools do things that can't be taken back, such as paying money. You mark such a tool with `destructiveHint: true`:

```js
"refund.pay": {
  description: "Pays money back for an order. This can't be undone.",
  labels: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  deterministic: true,
  connections: ["payments"],
  input: { order_id: "string", amount: "money" },
  output: { refund_id: "string" },
  run: ({ input, connections, signal }) => connections.payments.refund(input, signal),
},
```

A button that leads to such a tool only counts when it is pressed on the view itself. The model's word doesn't count.

Here is why. A model can be wrong, and it can be fooled by text it has read. So each view gets a code for one person and one step, and the model never sees it. A press with no code is the model passing on words.

With a view that has `approve`, `reject` and `change`, where `approve` leads to `refund.pay`:

| What the model passes on | What happens |
| --- | --- |
| "Change the amount to 20 euro" | It's done. The view now shows 20 euro |
| "Approve" | Refused: "This can't be undone, so it needs a press on the view itself." |

The person then presses **Approve** on the view, and the money is paid. The run's history says which presses came from the view and which came as text.

> **Warning**
> A flow isn't loaded if a tool that can't be undone has no person right before it. The one way around is a line with `limit_exception` and a real rule, such as "under 50 euro". Whoever publishes the flow has to accept it.

## An experiment: handing over

> **An experiment in this engine, not part of the proposal.** Handing over is built and tested here, and only the sandbox can turn it on, with `FLOWS_LEVEL=hand_over`. The proposal in [spec/flows.md](../spec/flows.md) leaves it out: a step that waits for a person always asks one. Without the setting, nothing below happens, and no view shows the button.

The flow stays the same, and where a person is needed is a setting on top of it.

**The author marks the steps.** A step that waits may name the one choice that is made when nobody is there:

```json
"review": {
  "type": "wait",
  "title": "Approve this refund?",
  "view": "approval",
  "takes": {
    "problem": ["pay_small.problem", "look_up.problem"],
    "order_id": "request.order_id",
    "amount": "request.amount",
    "paid": "look_up.paid",
    "refunded": ["pay_small.refunded", "look_up.refunded"],
    "reason": "request.reason",
    "kind": ["review.kind", "sort_reason.kind"]
  },
  "time_limit": "3d",
  "without_person": { "action": "approve", "when": "isSmall" }
},
```

This is the manager's step in `test/fixtures/refund-handover`, a copy of the refund example with the mark. The example itself has none. `action` is the choice. `when` is a rule that is asked only when nobody is there:

```js
isSmall: ({ request: { amount }, look_up, pay_small }) => underLimit({ amount }, { refunded: pay_small?.refunded ?? look_up.refunded }),
```

The choice has two lines, each with a rule. The first is only for an approval that nobody gave. The second is the one a manager's press takes:

```json
{ "from": "review", "to": "pay_small", "permission": "refunds:approve", "action": "approve", "rule": "approvedByItself" },
{ "from": "review", "to": "pay_out", "permission": "refunds:approve", "action": "approve", "rule": "canBePaid" },
```

The mark's rule and the rule on one of these lines must both say yes. So on a run that was handed over, a refund under 50 euro that can be paid is paid without the manager. A larger one waits for the manager, who can still approve it by hand.

**A step's data says when nobody was there.** When a run makes the marked choice by itself, the step's data gets `without_person: true`. It is gone again once the run is back at that step. A rule after the step can read it and be more careful. The copy does: `approvedByItself` reads `review.without_person`, and sends such an approval to `refund.pay_small`. That tool looks at the limit once more right before it pays. So requests for one order that come in together can't pass 50 euro without the manager.

The short form, `"without_person": "approve"`, has no rule of its own. It is only allowed where the choice can't lead to something that can't be undone. Where it can, as here, the mark needs `when`, and whoever publishes the flow has to accept that limit.

A step without the mark always asks. No setting switches that off.

**Whoever installs picks a level** for each environment, with `FLOWS_LEVEL`:

| Level | What it means |
| --- | --- |
| `ask` | Every step that waits asks a person. This is the default |
| `hand_over` | A person may hand a run over. Only the sandbox has this level for now |

**A person hands a run over**, with the button "Let it run without me" on the view:

- It is one choice for one run, and the person can't take it back. So it needs a press on the view itself. An AI client can't give itself that permission, or widen it later.
- Only someone who could make every marked choice themselves can give them away. The run then makes only the choices of the permissions that person held.
- On a run that was handed over, a choice that leads back to a marked step is final too, because nobody stands between it and what follows.
- From then on, each marked step makes its choice and goes on. A rule on that choice still has the last word: when it says no, the step asks a person after all.
- A person hands over what they see. So the run has to be at a marked step and wait for them. There is one exception: before a run has come to a marked step, there is no request to see yet, and someone with a part in the run may let its first round go on without them.
- A handover covers one request: the one the person saw, or the first one when none was there yet. So it lets each marked step pass once. When the run comes back to a marked step, the handover is over, and the run asks a person again. It can then be handed over again by the person it waits for. A line that [forgets](03-writing-a-flow.md#going-back) the step ends it even sooner. In that copy of the refund example, a request that was sent back and is sent again waits for a manager, however small it is.
- The person's own press is the one exception. When the manager who handed over changes the amount themselves, the run may go on: they saw what they chose, and that press needs the view.
- Another person's choice at a step of their own doesn't end a handover. One that brings the run back to a marked step does.
- A run that stops and needs a person is no longer handed over, whatever stopped it. "Try again" then leads back to a person.
- The run's history keeps who handed over, when, which steps and for which permissions. It also says when the handover ended.

**The walks test it.** A walk with `"handed_over": true` hands its run over right after it starts. The walks only pass when every marked step went on without a person at least once.

What was there before, and still is:

- Two environments, sandbox and live, that run the same flow file.
- The mark on a tool that can't be undone.
- One declared limit, in the refund example: under 50 euro, nobody is asked. The author writes it in the file, and whoever publishes accepts it with `--accept-limits`.
