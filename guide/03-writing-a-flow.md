# Writing a flow

- [The smallest flow](#the-smallest-flow)
- [Steps](#steps)
- [Lines](#lines)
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
    { "from": "check_day", "to": "approved", "who": "system", "rule": "always" }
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
| `wait` | Waits for a person at a card, or only for time |
| `end` | Ends the run |

Add a step where a manager decides:

```json
"review": {
  "type": "wait",
  "title": "Can they have this day off?",
  "card": "request",
  "takes": { "name": "input.name", "day": "input.day", "weekday": "check_day.weekday", "reason": "input.reason" },
  "time_limit": "3d"
}
```

Every wait needs a `time_limit`, such as `30s`, `10m`, `2h` or `3d`.

## Lines

A line is a way from one step to the next. It says who may take it.

```json
"lines": [
  { "from": "check_day", "to": "approved", "who": "system", "rule": "isWeekend" },
  { "from": "check_day", "to": "review", "who": "system", "rule": "always" },
  { "from": "review", "to": "approved", "who": "days_off:approve", "action": "approve" },
  { "from": "review", "to": "refused", "who": "days_off:approve", "action": "refuse" }
]
```

- `"who": "system"` means the line is taken by itself. It needs a `rule`: a function in `index.js` that gives true or false. `always` is built in.
- Any other `who` is a permission, such as `days_off:approve`. The line is taken when a person who holds it presses the `action` on the card. `permissions` at the top says each one in plain words. See [Who may do what](06-who-may-do-what.md).
- The first line in the file that fits is followed. So `always` comes last.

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
