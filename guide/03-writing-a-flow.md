# Writing a flow

- [The smallest flow](#the-smallest-flow)
- [Steps](#steps)
- [Lines](#lines)
- [Going back](#going-back)
- [Where it ends](#where-it-ends)
- [Passing values along](#passing-values-along)

## Introduction

A flow is a folder with three files. `flow.json` is the map. `index.js` is the code the map names. `walks.json` is how it is tested. This page builds the map of the day-off flow from the [quickstart](02-quickstart.md), bit by bit.

## The smallest flow

One step that does some work, and one end.

```json
{
  "format": "0.1",
  "flow": "day.off",
  "version": "1.0.0",
  "title": "Ask for a day off",
  "description": "Says which day of the week a date is.",
  "input": { "name": "string", "day": "date" },
  "permissions": { "days_off:request": "ask for a day off", "days_off:approve": "say yes or no to a day off" },
  "starts": ["days_off:request"],
  "owner": "days_off:approve",
  "start": "check_day",
  "states": {
    "check_day": { "type": "work", "title": "Check the day", "tool": "day.check", "takes": { "day": "input.day" } },
    "approved": { "type": "end", "title": "The day is free" }
  },
  "lines": [
    { "from": "check_day", "to": "approved", "rule": "always" }
  ]
}
```

- `input` is what a run starts with.
- `starts` is who may start a run. `owner` is who helps a run that is stuck.
- `start` is the first step.

## Steps

The file calls a step a state. There are three kinds.

| Kind | What it does |
| --- | --- |
| `work` | Calls one tool, and keeps what it gives. A tool is a function in `index.js` |
| `wait` | Waits for a person at a view, or only for time |
| `end` | Ends the run |

Add a step where a manager decides:

```json
"review": {
  "type": "wait",
  "title": "Can they have this day off?",
  "view": "request",
  "takes": { "name": "input.name", "day": "input.day", "weekday": "check_day.weekday", "reason": "input.reason" },
  "time_limit": "3d"
}
```

Every wait needs a `time_limit`, such as `30s`, `10m`, `2h` or `3d`.

## Lines

A line is a way from one step to the next. A person's line names the permission it needs. A line with no `action` is the engine's own.

```json
"lines": [
  { "from": "check_day", "to": "approved", "rule": "isWeekend" },
  { "from": "check_day", "to": "review", "rule": "always" },
  { "from": "review", "to": "approved", "permission": "days_off:approve", "action": "approve" },
  { "from": "review", "to": "refused", "permission": "days_off:approve", "action": "refuse" }
]
```

- A line with no `action` is taken by itself. It needs a `rule`: a function in `index.js` that gives true or false. `always` is built in.
- A line with an `action` is a person's. Its `permission` says who may take it, such as `days_off:approve`. The line is taken when a person who holds it presses the `action` on the view. `permissions` at the top says each one in plain words. See [Who may do what](06-who-may-do-what.md).
- The first line in the file that fits is followed. So `always` comes last.

## Going back

A line may lead to any step, an earlier one too. So a run can go back: to the same person, to change something, or to another person, to do their part again.

```json
{ "from": "review", "to": "sent_back", "permission": "refunds:approve", "action": "send_back" },
{ "from": "sent_back", "to": "request", "rule": "always" },
{ "from": "request", "to": "look_up", "permission": "refunds:request", "action": "send", "forgets": ["sent_back", "review", "pay_small"] }
```

This is from `flows/refund-request`. The approver sends a request back, and the person who asked gets their step again, with what they asked before. `flows/publish-post` has the smallest case: **Save changes** leads from the check to the same check.

Three things to know:

- **A step's result stays until the step gives a new one.** That is why a person who is back at their step sees what they sent before, and only changes what is wrong. It is also why an old result can be read by mistake.
- **A second round should not read the first.** `forgets` on a line names the steps whose results are over once the run takes that line. Name every step whose result belongs to the round that ends there. Above, a request that is sent again drops the approver's note, the approver's own changes, and what the small payment found.
- **The check follows the lines.** A forgotten step has no value until the run has passed it again. A step that can be reached in between, and reads that value, needs a second place in `takes`, or a type that may be left out. The check refuses the flow otherwise.
- **The history says what was forgotten.** The move's line names the steps.
- **A handover may end there.** When a line forgets the step a run was at when it was handed over, or a marked step it has been at since, the handover is over. See [Handing over](04-asking-a-person.md#handing-over).
- **Only a line forgets.** A time limit's `on_timeout` can't. Where time running out should start a new round, let `on_timeout` lead to a `work` step, and put `forgets` on the line after it.
- **A loop has an end.** A run that enters the same step more than 20 times stops and goes to `needs_person`.

## Where it ends

A flow needs at least one `end`. Here there are two:

```json
"approved": { "type": "end", "title": "The day is free" },
"refused": { "type": "end", "title": "Not this day" }
```

Every flow also has two ends you don't write: `cancelled`, when a person stops the run, and `needs_person`, when something went wrong and the owner has to look.

> **Note**
> A flow isn't loaded unless every step can be reached and can reach an end. You find out before it runs, not after.

## Passing values along

`takes` says where each value comes from: `input.day` is from the start, and `check_day.weekday` is what the step `check_day` gave. A list means the first one that has a value.

Every part of the file is in [docs/flow-file.md](../docs/flow-file.md).
