# Testing a flow

- [Walks](#walks)
- [Running the check](#running-the-check)
- [Every path](#every-path)
- [Before a flow goes live](#before-a-flow-goes-live)

## Introduction

A flow is fixed, so it can be tested like software. You write down the ways through it, and a check plays them all: the tools, the waits and the people. Nobody has to click.

## Walks

A walk is one way through the map, from start to end. Walks live in `walks.json`.

```json
[
  { "name": "A weekend needs no asking", "input": { "name": "Ana", "day": "2027-01-02" }, "steps": [], "ends": "approved" },
  { "name": "The manager says yes", "input": { "name": "Ana", "day": "2027-01-04" }, "steps": [{ "action": "approve" }], "ends": "approved" },
  { "name": "The manager says no", "input": { "name": "Ana", "day": "2027-01-04" }, "steps": [{ "action": "refuse", "data": { "why": "It's the big launch." } }], "ends": "refused" }
]
```

| Part | Meaning |
| --- | --- |
| `input` | What the run starts with |
| `steps` | What happens at each wait: an `action` with its `data`, or `"timeout": true` to let the time run out |
| `ends` | Where the run must end |
| `gives` | An answer a tool should give in this walk, such as a payment that isn't in yet |

## Running the check

```bash
npm run check -- flows/day-off
```

```text
Passed: day.off 1.0.0
  ✔ A weekend needs no asking
  ✔ The manager says yes
  ✔ The manager says no
```

With no folder, it checks every flow in `flows`.

The check runs in the sandbox: a copy of the world where every outside service is made up. Nothing real is paid or sent.

## Every path

The walks pass when each one ends where it says. Together they must also take every line, let every `on_timeout` happen, and use every code tool at least once.

Take the last walk out and run the check again:

```text
Failed: day.off 1.0.0
  ✔ A weekend needs no asking
  ✔ The manager says yes
  No walk takes the line from review to refused (manager, refuse).
```

So a path that nobody tested can't go live.

## Before a flow goes live

```bash
npm run go-live -- flows/publish-post
```

This copies the folder, checks the copy, and keeps it as the published version if it passes. A published version never changes. Other files need a new version number.

> **Note**
> A line that lets something that can't be undone happen with no person is shown first. You accept it with `--accept-limits`, or the flow isn't published.
