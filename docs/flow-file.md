# The flow file

Draft of format 0.1. It can still change before the first release.

A flow is a folder with three files:

- `flow.json` is the map: the states, the lines between them, and who may move a run.
- `index.js` is the code the map names. It exports `tools`, `rules` and `views`.
- `walks.json` is how the flow is tested: ways through the map, from start to end.

The map holds names and places, never code or sums. `test/fixtures/refund` is a small, complete example.

## The map

| Part | Meaning |
| --- | --- |
| `format` | `"0.1"` |
| `flow`, `version` | The name, such as `refund.request`, and a version such as `1.0.0` |
| `title`, `description` | For people, and for the AI client that offers the flow |
| `input` | The shape of what a run starts with |
| `permissions` | Each permission the flow names, with what it lets someone do, such as `{ "refunds:approve": "approve a refund" }`. The words finish the sentence "someone who may ...". Every permission in `starts`, `owner`, a line's `permission` and a tool's `examplesOwner` must be here, and nothing else. See [Who may do what](../guide/06-who-may-do-what.md) |
| `starts` | The permissions that may start a run. It can be left out when there's a `starts_on` |
| `starts_on` | The event that starts a run, such as `{ "connection": "payments", "event": "payment.failed" }` |
| `unique` | What a run is about, as a list of field names, such as `["order_id"]`. The same person then has one open run for it. `[]` means one open run for each person. See [One open run for one thing](../guide/05-running-and-waiting.md#one-open-run-for-one-thing) |
| `owner` | The permission to help a run that's stuck |
| `start` | The first state |
| `states` | Each state, by name |
| `lines` | How a run gets from one state to the next |

### States

| Type | Parts |
| --- | --- |
| `work` | `title`, `tool`, `takes`. Calls one tool and keeps what it gives |
| `wait` | `title`, `time_limit`, and optionally `view`, `takes`, `on_timeout`, `without_person`. Waits for a person, or only for time |
| `end` | `title`, and optionally `view`, `takes`. That view shows how it ended, and has no actions |

Every flow also has `needs_person` and `cancelled`. A file can't define them. A wait whose time runs out follows `on_timeout`, or goes to `needs_person` when there is none. Times look like `30s`, `10m`, `2h` or `3d`.

`without_person` belongs to an experiment of this engine. See [An experiment: handing over](#an-experiment-handing-over).

`takes` says where each field of a tool or a view comes from: `input.amount`, or a state's own result, such as `review.amount`. A list of places means the first one that has a value.

### Lines

| Part | Meaning |
| --- | --- |
| `from`, `to` | The two states |
| `permission` | On a person's line: the permission it needs, such as `refunds:approve` |
| `action` | On a person's line: the view's action that moves the run |
| `rule` | The name of a code function that reads the run's data and gives true or false. The engine's own line must have one. `always` is built in |
| `limit_exception` | `true` lets one of the engine's own lines lead to a tool that can't be undone. It needs a real rule, and the publisher has to accept it |
| `forgets` | A list of states. When a run takes the line, what those states gave is dropped, so a second round doesn't read the first. See [Going back](../guide/03-writing-a-flow.md#going-back) |

About `forgets`:

- It belongs to lines only. A state's `on_timeout` can't forget. Let it lead to a `work` state, and put `forgets` on the line after that.
- The check follows the lines. A forgotten state has no value until the run has passed it again. A state that can be reached before that, and takes a value from it, needs a second place in `takes` or a type that may be left out.
- The run's history names the states a move forgot.

A person's line names the permission it needs, and the action that takes it. A line with no `action` is the engine's own: it has no `permission`, and the engine takes it by itself when its rule says yes.

```json
{ "from": "review", "to": "rejected", "permission": "refunds:approve", "action": "reject" }
{ "from": "look_up", "to": "sort_reason", "rule": "always" }
```

The first line in the file that fits is followed. If none fits, the run goes to `needs_person`.

A line may lead to an earlier state. A run that enters one state more than 20 times goes to `needs_person`.

### Events

`starts_on` names a connection and one kind of event from it. The event's data is the run's `input`: fields the flow doesn't name are left out, and a required one that's missing means nothing starts. A flow can have `starts` too, and then a person can also start it.

- Events come in at `POST /events/<connection>`. The connection checks the signature. If it's wrong or too old, nothing starts.
- One event starts at most one run, also when it's sent again. So only one flow can want each kind of event.
- A new run gets the newest version. If that one has no `starts_on`, events don't start the flow any more.
- The sender gets its answer as soon as the run is kept. It doesn't wait for the work.
- Nobody is behind such a run. It's started by `event:<connection>`, which has no permission, so it can't move a person's line. The `owner` helps when it's stuck.

A connection that gets events has `readEvent({ headers, body })`. `body` is the exact bytes that came in. It gives `{ id, type, data }`, or nothing when the signature isn't right. `connections/fake-payments.js` is an example.

## The code

### Tools

```js
"payments.refund": {
  description: "Pays money back. This can't be undone.",
  labels: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  deterministic: true,
  connections: ["payments"],
  input: { order_id: "string", amount: "money" },
  output: { refund_id: "string" },
  run: ({ input, connections, signal }) => connections.payments.refund(input, signal),
}
```

All four labels must be set. The environment decides what is behind `payments`, so the same file runs in the sandbox and live. A tool has 60 seconds, or its own `time_limit`.

A prompt tool has `deterministic: false`, and `prompt`, `model`, `examples` and `examplesOwner` in place of `run`. It must be read-only and can't use a connection. Its `data` is `local_only` unless it says `anywhere`. With `local_only`, only a local model is accepted.

Each field a prompt tool gives must be a fixed set, `boolean`, `integer` or `number`. Free text can't be scored as right or wrong, and it could carry a stranger's words on to the next step. An exact amount is work for code, so `money` isn't allowed either.

The tool's `prompt` and its data go to the model as two separate messages. The model is asked once. An answer that doesn't fit the shape is a failure, and the run goes to `needs_person`. For now every model runs on this computer, through Ollama, so a name looks like `ollama/gemma4:12b`.

### Examples

```json
{ "input": { "reason": "The mug was in pieces." }, "answer": { "kind": "damaged" }, "checked": null, "hidden": true, "note": "normal" }
```

| Part | Meaning |
| --- | --- |
| `input`, `answer` | What the tool gets, and the right answer, in the tool's own shapes |
| `checked` | `{ "by": "kim", "permission": "refunds:support" }` once a person has said that the answer is right, and `null` until then |
| `hidden` | `true` keeps it from whatever improves the prompt, so the prompt can't be fitted to it. Optional |
| `note` | Why the example is there. Optional |

The sandbox runs a tool whose examples aren't checked yet. For real use, someone with the permission in `examplesOwner` must have checked every one, and the tool needs a `passMark`: the part that must be right, such as `0.9`. Publishing asks the model about every example once more. `npm run score` asks the model about each example, and prints how many answers are the same and which aren't.

When a view shows a field straight from a prompt tool, and a person sends another value for it, that's kept as a new example for the owner to confirm or drop. The fields on the view and in the action need the same name for this.

### Views

```js
approval: {
  shows: { order_id: "string", amount: "money" },
  actions: { approve: {}, reject: { reason: "text" } },
  labels: { reject: "Don't refund" },
  text: ({ order_id, amount }) => `Refund ${amount.cents / 100} ${amount.currency} for order ${order_id}?`,
}
```

A view has nothing to type in. The values an action needs come from the chat: the AI client proposes them, the view shows them as label and value, and the person's press sends them. What was sent counts until it is changed. See [How a view works](../guide/13-how-a-view-works.md#values-come-from-the-chat). `labels` gives a field or a button its words. Without one, `order_id` becomes "Order id".

The file says nothing about looks. One page, `src/view/`, draws every view.

Every view also has a code for one person and one step. A press that can lead to a tool that can't be undone needs that code, and only the view gets it. So a model can pass on "change the amount" as text, but never "approve".

### Shapes

A shape is a flat list of fields. The types are `string` (one line), `text`, `integer`, `number`, `boolean`, `url`, `date` and `money`. A `?` at the end means the field can be left out. A list of words is a fixed set. Money is whole cents and a currency: `{ "cents": 1250, "currency": "EUR" }`.

## The walks

`npm run check` walks every flow through the sandbox, and plays each person in it.

```json
{
  "name": "The payment is slow",
  "input": { "name": "Ana Example", "email": "ana@example.com", "country": "Finland" },
  "gives": { "payments.check": [{ "status": "open" }] },
  "steps": [{ "action": "choose", "data": { "plan": "Starter" } }, { "timeout": true }],
  "ends": "stopped"
}
```

| Part | Meaning |
| --- | --- |
| `steps` | What happens at each wait. An `action`, with its `data`, and `as` for the permission when more than one could press it. Or `"timeout": true`, to let the time run out |
| `ends` | The end state, or `needs_person` |
| `input` | What the run starts with. When only an event can start it, this is the event's data |
| `gives` | Answers the sandbox wouldn't give. They are used first, in order, and then the tool itself is asked |

The walks pass when each one ends where it says. Together they must take every line, let every `on_timeout` happen, use every code tool itself at least once.

## Publishing

`npm run go-live -- flows/publish-post` copies the folder, tests the copy and, if it passes, keeps that copy as the published version. It never changes again: other files need a new version. Everything the code imports must be in the folder, or be a part of Node. An automatic way to something that can't be undone is shown first, and has to be accepted with `--accept-limits`.

## What is checked before a flow loads

- Every state can be reached and can reach an end.
- Every wait has a time limit, and every view has a text version.
- Every name points to something real, and every field comes from a place with the right type. A required field has a value on every way to the state that needs it.
- Every action on a view leads somewhere.
- Every tool that can't be undone has a person right before it, or a declared limit. Time running out can't lead to one.
- Every prompt tool has examples, an owner for them, a model it's allowed to use, and answers that can be scored.
- A person or an event can start it.
- The file holds nothing that looks like a key.

## An experiment: handing over

> **An experiment in this engine, not part of the proposal.** Only the sandbox can turn it on, with `FLOWS_LEVEL=hand_over`. Without that, a step that waits for a person always asks one, and none of this happens.

`without_person` names one action of the state's view, such as `"approve"`. It marks a step that may go on without a person, once a person has handed the run over. The action must have nothing to fill in. A step without the mark always asks.

It can also be `{ "action": "approve", "when": "isSmall" }`. `when` names one of the flow's rules. It is asked only when nobody is there, and it must say yes together with the rule on the action's line. A person's own press doesn't go by it. So the run can do less by itself than a person may do, never more.

When a run makes the marked choice by itself, that step's data gets `without_person: true`. It is gone once the run is at that step again. Rules can read it, as `review.without_person`. `takes` can't. No view can have a field of that name.

Where the marked choice can lead to a tool that can't be undone, the mark must have `when`. Whoever publishes the flow accepts that limit, as with `limit_exception`. See [Asking a person](../guide/04-asking-a-person.md#an-experiment-handing-over).

- A handover ends when a line forgets the state the run was at when it was handed over, or a marked state the run has been at since. It also ends when the run comes back to a marked state without such a line, and when the run stops and needs a person. The run then asks a person at its marked steps again, and can be handed over again.

A walk may have `handed_over`:

| Key | What it is |
| --- | --- |
| `handed_over` | `true` hands the run over right after it starts, so its marked steps go on without a person. The walk's giver holds every permission the marked choices need, and the owner's |

The walks must also let every step marked `without_person` go on without a person once. A line of a marked choice counts as taken when a handed-over run took it by itself, and a person must still make that choice in some walk.
