# Running and waiting

- [Starting a run](#starting-a-run)
- [Waiting](#waiting)
- [Time limits](#time-limits)
- [Starting from an event](#starting-from-an-event)

## Introduction

A run is one trip through a flow. It can take a second or a week. While it waits, no AI is awake.

## Starting a run

There are three ways.

1. **Ask an AI client.** "Ask for 4 January 2027 off." The client finds the flow, starts a run and shows the first card.
2. **Use the web page.** `npm start` prints its address. It lists the flows you may start, and needs no AI.
3. **Let an event start it.** See [below](#starting-from-an-event).

Both doors work on the same runs. You can start in a chat and finish on the web page.

## Waiting

A run that waits is one row in a database. No AI is awake, and no chat has to stay open. Three days later, the manager opens the run and the card is there.

If the program stops and starts again, each run goes on from where it was.

> **Note**
> A tool is never tried twice by itself. If one fails, or the program stops in the middle of one, the run goes to its owner. Only a person can find out whether the work was done.

## Time limits

Every wait has a time limit. `on_timeout` says where the run goes when the time is up:

```json
"review": {
  "type": "wait",
  "title": "Can they have this day off?",
  "card": "request",
  "takes": { "name": "input.name", "day": "input.day", "weekday": "check_day.weekday", "reason": "input.reason" },
  "time_limit": "3d",
  "on_timeout": "refused"
}
```

With no `on_timeout`, the run goes to its owner.

A wait needs no card. This one, from `flows/failed-payment`, only waits for time:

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
