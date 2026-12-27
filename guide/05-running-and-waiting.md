# Running and waiting

- [Starting a run](#starting-a-run)
- [One open run for one thing](#one-open-run-for-one-thing)
- [Waiting](#waiting)
- [Time limits](#time-limits)
- [Starting from an event](#starting-from-an-event)

## Introduction

A run is one trip through a flow. It can take a second or a week. While it waits, no AI is awake.

## Starting a run

There are three ways.

1. **Ask an AI client.** "Ask for 4 January 2027 off." The client finds the flow, starts a run and shows the first view.
2. **Use the web page.** `npm start` prints its address. It lists the flows you may start. It has no chat yet, so it can only start a flow that asks for nothing.
3. **Let an event start it.** See [below](#starting-from-an-event).

Both doors work on the same runs. You can start in a chat and finish on the web page.

**One sentence, one view.** A person often says everything at once: "Refund 120 euro for order 1004, it arrived broken." When a flow starts at a step that waits for a person, its start tool also takes the values of that step's choices, under `propose`:

```json
{ "propose": { "send": { "order_id": "1004", "amount": { "cents": 12000, "currency": "EUR" }, "reason": "It arrived broken." } } }
```

The run starts and the view shows the values at once. Nothing is chosen: the person still presses. You write nothing for this. The engine builds the tool's input from the flow.

- The values are checked as `flows_propose` checks them. A part is fine. When a value is refused, no run is started.
- The values are named by the choice, so the flow's input and a choice can both have an `order_id`.
- When the person already has an open run for the same thing, they get that run, with the values proposed on it. When that run has left its first step, it comes back as it is, and the AI client is told that the values were not proposed. A value that doesn't fit is refused, as on a new run.
- Only someone who may make the first step's choice gets `propose` on their start tool.
- A flow that starts at a tool's step has a start tool as before.

## One open run for one thing

A person asks for the same thing twice: in a new chat, or the next day. Without a rule, that is two runs.

`unique` in `flow.json` names what a run is about:

```json
"unique": ["order_id"]
```

Then the same person has one open run for one order.

- **At the start.** When the named fields are in the flow's input, a second start makes no new run. The person gets the open run back, where they left it, and is told so. `flows/sign-up` does this with `"unique": ["email"]`.
- **At a later step.** `flows/refund-request` takes the order at the start when the person names it: "I want a refund for order 1004" opens the run that is there. When they don't, the order arrives at the first view. The check then runs when the value is proposed and when it is pressed. The answer names the open run: "There's already an open run for this: … Open that one and go on with it, or cancel one of the two."
- **For each person.** One person can't have two open runs for the same order. Two people can each have one, and neither is told about the other's. A flow that must guard the order itself does that in its own tools and rules: the refund example checks what was already paid back before it pays.
- **`"unique": []`** means one open run for each person, whatever it is about.
- **No `unique`** means any number of runs, as before.

**The lists of runs say it too.** A flow that names what a run is about gets it in every list: "Ask for a refund, order 1004". So an AI client that is asked about the refund for order 1004 opens that run, and not all of them. The person who started the run reads it, the person the run waits for, and anyone who made a choice at a step of theirs. The owner of a flow who only watches a run doesn't.

A few things to know:

- It counts for one person: the one who started the run. Two people can each have an open run for the same order.
- It counts across versions of the flow.
- When the check only runs at a later step, the run that was just started stays open. Someone has to cancel it. Whether the server should close it is open.
- A run that has ended is out of the way. The same thing can be started again.
- A run that an event starts isn't checked. An event has its own ID for that.
- The names must arrive together: all in the flow's input, or all in one action of one view.
- "1004" and " 1004 " are the same thing, and so are capital and small letters.
- A proposal counts while it stands. When the assistant proposes another order, the run is about that one.

## Waiting

A run that waits is one row in a database. No AI is awake, and no chat has to stay open. Three days later, the manager opens the run and the view is there.

If the program stops and starts again, each run goes on from where it was.

> **Note**
> A tool is never tried twice by itself. If one fails, or the program stops in the middle of one, the run goes to its owner. Only a person can find out whether the work was done.

## Time limits

Every wait has a time limit. `on_timeout` says where the run goes when the time is up:

```json
"review": {
  "type": "wait",
  "title": "Can they have this day off?",
  "view": "request",
  "takes": { "name": "input.name", "day": "input.day", "weekday": "check_day.weekday", "reason": "input.reason" },
  "time_limit": "3d",
  "on_timeout": "refused"
}
```

With no `on_timeout`, the run goes to its owner.

A wait needs no view. This one, from `flows/failed-payment`, only waits for time:

```json
"time_to_pay": { "type": "wait", "title": "Three days to pay", "time_limit": "3d", "on_timeout": "check" }
```

To try a flow without waiting three days, make every wait short:

```bash
FLOWS_LONGEST_WAIT=10s npm start
```

> **Warning**
> Time running out can't lead straight to a tool that can't be undone. Such a flow isn't loaded.

## Starting from an event

An event is a message from another system, such as "a payment failed". `starts_on` names where it comes from and which kind it is:

```json
"starts_on": { "connection": "payments", "event": "payment.failed" },
```

The event's data is the run's `input`. Nobody is behind such a run, so it can't press a person's button.

Try it with the made-up payment service. Start the program, then in another terminal:

```bash
npm run fake-payment
```

The run sends a reminder, waits three days, and pauses the account if the money still hasn't come.

Events come in at `/events/<connection>`. Each one is signed, and an event that is sent twice starts one run.
