# Flows: extension spec

| | |
| --- | --- |
| Title | Flows |
| Author | Milroy Fraser |
| Status | Not set. This is draft 0.1. It is not submitted anywhere |
| Sponsor | None |
| Type | Extensions Track |
| Created | 25 December 2026 |

Written against MCP revision 2026-07-28 [S1].

This document follows the headings of MCP's proposal template [S3] [S4]. It has no proposal number.

Sources are in [sources.md](sources.md), as [S1], [S2] and so on. The decisions behind it are in [open-questions.md](open-questions.md), as Q1, Q2 and so on.

- [Abstract](#abstract)
- [Motivation](#motivation)
- [Specification](#specification)
- [Rationale](#rationale)
- [Backward Compatibility](#backward-compatibility)
- [Security Implications](#security-implications)
- [Reference Implementation](#reference-implementation)

## Abstract

This proposal adds flows to MCP as an extension. A flow is a fixed map of steps that an AI client follows. A step can stop for a person where the flow says so. Technically it is a state machine, drawn as a graph.

The server owns the map and every run of it, and decides each move. The client shows the step a run is at, and sends back what the person chose. The model may start a flow, read a step and explain it. It doesn't choose the path.

The extension has seven methods: `flows/list`, `flows/get`, `flows/start`, `flows/runs/list`, `flows/step`, `flows/propose` and `flows/act`. A step is data, and the client draws it itself. There is one rule about choices: a choice that can lead to something that can't be undone only counts with a proof from the step's own screen. A model's text is never enough.

A server also offers flows as plain tools, so they work in a client without the extension.

The engine in this repository is the reference build. It has the seven methods and the tool form. No client knows the extension yet, so no client draws a step itself.

## Motivation

Tools give a model things it can do. The model chooses which, in what order, and when to ask a person. That is right for open work. It is wrong when the path is known ahead of time, and most of all when some steps need a person's yes.

Today a server that wants a fixed path has three choices, and none is enough:

1. Write the path in a prompt or a skill. The model may follow it, or not.
2. Put the whole path in one tool. Then the person sees nothing until it is over.
3. Ask the person in the middle of a tool call. The client then reports what the person said, and MCP has no rule that ties that answer to a real press [S11].

A flow gives four things that tools alone don't:

- **The server owns the path.** The map is fixed and published. The model can't skip a step or add one.
- **The map says who.** A person's line names the permission it needs, and a line with no action is the server's own. The server checks the permission on every call.
- **A person's yes is a step.** The map is refused unless a person stands right before anything that can't be undone, or the publisher declared a limit.
- **A final choice only counts from a real screen.** It needs a proof that only the step's own screen holds.

[README.md](README.md) says more about this gap, and sets a flow beside what MCP has.

## Specification

The words MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are used as in RFC 2119 and RFC 8174.

**How to read the marks.** This draft describes the engine in this repository wherever it can. A line that starts with **Not built yet** says something the engine does not do today. Everything else is true of the code on this branch. [Reference Implementation](#reference-implementation) lists all the gaps in one place.

The parts of this section are numbered. In this document, "section 7" means part 7 of this section.

### 1. What a flow is

A flow is a fixed map of steps that an AI client follows. A step can stop for a person where the flow says so. Technically it is a state machine, drawn as a graph.

- The **server** owns the map and every run of it. It decides each move.
- The **client** shows the current step and sends back what the person chose.
- The **model** may start a flow, read a step and explain it. It doesn't choose the path.
- A **person** decides at each step that waits for one.

### 2. Words

| Word | Meaning |
| --- | --- |
| Flow | The map: states, lines, and who may move a run. It has a name and a version |
| State | A place in the map. `work` calls one server tool, `wait` waits for a person or for time, `end` is the end |
| Line | A way from one state to another. It says who may take it |
| Run | One trip through a flow. It has an ID, a state and a step number |
| Step | What one person sees of a run now: fields, a text, and the actions they may take |
| Action | A choice on a step, such as `approve`. It may carry fields |
| Final action | An action that can lead to something that can't be undone before another person looks |
| Proof | A value the server gives with a step, which shows that an action came from the step's own screen |
| Permission | A name shaped like an OAuth scope, such as `refunds:approve`. The flow says each one in plain words. The server knows which permissions each person holds |

#### Who a person is

This document says "person" for whoever a request comes from.

- A person is who MCP's authorization says the request comes from: the subject of the access token. The extension defines no identity and no sign-in of its own.
- A server needs two things from it: to tell two people apart, and to know each one's permissions. Those are the token's scopes.
- The subject may be a human, a shared account or a program. This document says "person" for all three.
- A server with no authorization has one person: everyone who can reach it. A rule that holds "for each person" then holds for all of them together.

The engine always asks for a sign-in with OAuth, so it never runs as that one person. Someone who builds on its parts gives a function that names the person behind a request, and one that always gives the same name makes a server of one person.

### 3. The extension's ID and how it is agreed

The ID is `io.github.milroyfraser/flows` (see Q1). MCP asks for a vendor prefix, a slash and a name, and says the prefix should be the reversed name of a domain the author owns [S5].

Under revision 2026-07-28 there is no handshake [S2]. So:

- A client that supports flows MUST name the extension in the capabilities it sends with each request:

  ```json
  "_meta": {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientCapabilities": {
      "extensions": { "io.github.milroyfraser/flows": { "revision": "0.1", "proof": true } }
    }
  }
  ```

- A server that supports flows MUST name it in the result of `server/discover`:

  ```json
  "capabilities": { "tools": {}, "extensions": { "io.github.milroyfraser/flows": { "revision": "0.1" } } }
  ```

- With a peer on revision 2025-11-25 or older, both sides MAY put the same entry in `capabilities.extensions` of `initialize` [S6].
- `revision` is the revision of this document. A peer that gets a revision it doesn't know SHOULD NOT turn the extension on [S7].
- `proof: true` means the client can keep a proof away from the model and send it only after a person's own press (section 8). A client that can't do both MUST leave it out.
- A server MUST NOT answer a `flows/` method from a client that didn't name the extension on that request. It answers with "method not found".
- When the client doesn't name the extension, the server SHOULD fall back to the tool form in [Backward Compatibility](#backward-compatibility). MCP requires an extension to fall back to core behaviour or refuse [S6].

The engine does this for revision 2026-07-28 (`src/extension.js`). It answers the `flows/` methods only for revision `0.1` of this document, and offers the tool form beside them to every client.

**Not built yet:** the methods for a peer on an older revision. The server's entry does show in the result of `initialize`, because MCP's server package puts it there. But the engine keeps nothing between requests, so it can't know what such a client said in `initialize`. It answers that client's `flows/` calls with "method not found", and the client uses the tool form.

### 4. Listing flows

#### `flows/list`

Gives the flows the person behind the request may start. It takes an optional `cursor` and gives `flows` and an optional `nextCursor`, like `tools/list`.

```json
{
  "name": "refund.request",
  "version": "1.2.0",
  "title": "Ask for a refund",
  "description": "Pays an order back after a person in support has approved it.",
  "inputSchema": { "type": "object", "properties": { "order_id": { "type": "string" } }, "required": ["order_id"] },
  "canEndInFinal": true,
  "automaticFinal": false
}
```

- `name` is lowercase words joined by dots, such as `refund.request`. `version` is three numbers, such as `1.2.0`.
- The server MUST list only the newest version of each flow. A new run always gets that one.
- The server MUST leave out a flow the person can't start, and a flow that only an event can start.
- `canEndInFinal` is `true` when some way through the map calls a tool that can't be undone.
- `automaticFinal` is `true` when the map has a way to something that can't be undone with no person right before it (section 5.4). A client SHOULD tell the person before it starts such a flow.

The engine has this. In the tool form it lists one tool for each flow, and sets the tool's `destructiveHint` where this draft says `automaticFinal`.

**Not built yet:** pages. The engine takes a `cursor` and always gives the whole list.

#### `flows/get`

Takes `name` and an optional `version`. Gives the public part of the map (section 5.5), so a client can draw the graph and show where a run is.

The engine has this, as `flow` in the result. It gives a map only to a person who holds one of the permissions the map names.

### 5. The flow file

This section says what a map holds. Only the public part (5.5) ever crosses the wire. How a server keeps the rest is its own choice, but a server MUST enforce every rule in 5.4 before it offers a flow.

The reference format is in [docs/flow-file.md](../docs/flow-file.md).

#### 5.1 The top of the file

| Part | Meaning |
| --- | --- |
| `format` | `"0.1"` |
| `flow`, `version` | The flow's name and version |
| `title`, `description` | For people, and for the model that offers the flow |
| `input` | The shape of what a run starts with |
| `permissions` | Each permission the flow names, with what it lets someone do, such as `{ "refunds:approve": "approve a refund" }` |
| `starts` | The permissions that may start a run |
| `starts_on` | An outside event that starts a run. Events are outside this extension (see [Left out on purpose](#left-out-on-purpose)) |
| `owner` | The permission to help a run that is stuck |
| `start` | The first state |
| `states`, `lines` | The map |

A permission's name is shaped like an OAuth scope: a thing, a colon and what may be done with it, such as `refunds:approve`. It is in small letters, with digits, `_`, `.`, `-` and `:`, has at least one colon, and is at most 60 characters long. A flow MUST say each permission it names in plain words that finish the sentence "someone who may ...", and MUST NOT describe one it doesn't use. How a person comes to hold a permission is the server's own business: it may map its accounts, roles, groups or token scopes to them.

#### 5.2 States

| Type | What it does |
| --- | --- |
| `work` | Calls one server tool with the fields `takes` names, and keeps what it gives |
| `wait` | Waits for a person at a view, or only for time. It MUST have a `time_limit`, such as `30s`, `10m`, `2h` or `3d` |
| `end` | Ends the run. It MAY have a view with no actions |

Every flow also has two states that a file can't define:

- `needs_person`: something went wrong, or nothing fits, and the owner has to look.
- `cancelled`: a person stopped the run.

A view says which fields it shows, which actions it has, and which fields each action needs. It MUST also have a plain text version. A view says nothing about looks.

Fields are flat. The types are `string`, `text`, `integer`, `number`, `boolean`, `url`, `date` and `money`, or a fixed set of words. Money is whole cents and a currency: `{ "cents": 1250, "currency": "EUR" }`.

#### 5.3 Lines, and who may move a run

| Part | Meaning |
| --- | --- |
| `from`, `to` | The two states |
| `permission` | On a person's line: the permission it needs |
| `action` | On a person's line: the action that takes it |
| `rule` | The name of a function on the server that reads the run's data and gives true or false |
| `limit_exception` | `true` lets one of the server's own lines lead to a tool that can't be undone (section 5.4) |
| `forgets` | A list of states whose results are dropped when a run takes the line, so a run that goes back doesn't read an earlier round. The history of the run names them |

- A line with an `action` is a person's line, and MUST name a `permission`. A line with no `action` is the server's own, and MUST NOT name one.
- The server's own line MUST have a rule. A rule is code, never a model's judgment.
- Only a person's line, or time running out, leaves a `wait` state.
- The server follows the first line in the file that fits. If none fits, the run goes to `needs_person`.
- When a wait's time runs out, the run follows the state's `on_timeout`, or goes to `needs_person` when there is none.

#### 5.4 What the server checks before it offers a flow

A server MUST refuse to load a flow unless all of this holds:

1. Every state can be reached, and can reach an end.
2. Every wait has a time limit. Every view has a text version. Every action on a view leads somewhere.
3. Every name in the map points to something real, and every field comes from a place with the right type.
4. Each server tool says whether it only reads and whether its work can be undone. The engine uses the four MCP tool annotations for this [S17].
5. A tool that can't be undone has a person's line right before it. The only other way is one of the server's own lines with `limit_exception` and a real rule, which the publisher has to accept.
6. Time running out never leads straight to a tool that can't be undone, and a run never starts at one.
7. The file holds nothing that looks like a key or a token.

MCP calls tool annotations hints that a client shouldn't trust from an unknown server [S17]. Here the server reads its own tools' labels, so it can rely on them.

#### 5.5 The public part

The public part is what a client may have: the name, version, title, description, input and permissions; each state's type, title, time limit and view (its fields and actions); and each line's `from` and `to`, and on a person's line its `permission` and `action`.

A server MUST NOT put rules, tool names, `takes`, prompts or connection names in it. They say how the work is done, which a client doesn't need.

### 6. A run

- `flows/start` takes `name` and `input`, and gives the first step (section 7).
- A flow MAY name what a run is about, as a list of fields (`unique` in the engine's file). The server then keeps one open run for each person and each such value. A start for a value that already has an open run MUST NOT make a second run: it gives the step of the open one, with `already: true` beside it. When the value only arrives at a later step, the server MUST refuse the proposal or the action that brings it, with `already_open`, and SHOULD name the open run when the person has a part in it. This rule is for each person: one person can't have two open runs about the same thing, and two people can each have one. A flow that must guard the thing itself, whoever asks, does that in its own tools and rules. The refund example does: it checks what was already paid back for the order before it pays. Still open is what becomes of the run that was just started, when the open one is only found at a later step: today it stays open until someone cancels it.
- The server MUST check that the person holds one of the permissions in `starts`, and that `input` fits the flow's shape.
- The run's ID is made by the server. It is a handle in the sense of revision 2026-07-28: state between calls is carried by an ID the server gave, not by a session [S2].
- A run keeps the version it started with. A published version MUST NOT change.
- After a move, the server does the work of each `work` state in turn, until the run waits, ends or needs a person. The call answers then.
- A server tool has a time limit: 60 seconds in the engine, or the tool's own.
- The server MUST NOT repeat a server tool by itself. When one fails, gives something unexpected, or the server stops while one runs, the run goes to `needs_person`. Only a person can find out whether the work was done.
- A run that enters the same state too often goes to `needs_person`. The engine's limit is 20 times.
- Every start, move, tool call and action is kept in the run's history, with who did it. For an action it also keeps whether it came with a proof (`view`) or without one (`text`).

`flows/runs/list` gives the person's runs: first the ones that wait for them, then the rest, newest first. It takes an optional `group`, and gives `runs` and `more`, the number of older runs it left out. The engine gives 50 at most.

Each run is marked with its `group`:

| Group | The run |
| --- | --- |
| `for_you` | waits for one of the person's permissions |
| `started` | was started by the person, and is open |
| `finished` | was started by the person, and has ended |
| `acted` | is one the person made a choice on: an action, "try again" or a cancel |
| `watching` | is another run of a flow whose owner permission the person holds |

A run has the first group that fits. A person sees a step's data only while the run waits for them. The person who started a run, and anyone who made a choice on it, sees how it ended.

What went in and out of each step along the way is for the person the run waits for, and for the person who started it once it has ended. Someone who made a choice at a step of theirs keeps what they saw then: every line of the history up to that choice. What came after it was never shown to them, so they get those lines without what went in and out, and without another person's question. A cancel is no such choice. The owner of a flow who only watches a run gets no step's data.

Each run in the list also has `about`: the fields the flow names as what a run is about, as `[{ "name": "order_id", "label": "Order", "value": "1004" }]`. A step has it too. It is empty when the flow names nothing, when a value isn't there yet, and for a person who neither started the run, nor is waited for, nor made a choice at a step of theirs. A client SHOULD show it in a list, so two runs of one flow can be told apart. A model SHOULD open only the run the person asked about.

The engine has both, and has them as tools too (see [The tool form](#the-tool-form-for-a-client-without-the-extension)). Its lists of runs hold these groups, as decided in Q7.

### 7. A step

`flows/start`, `flows/step` (takes `run`), `flows/propose` and `flows/act` all give a step:

```json
{
  "resultType": "complete",
  "step": {
    "run": "0b0e6c1e-7a57-4a53-9d0c-2f6f1f7f3a10",
    "step": 3,
    "flow": "Ask for a refund",
    "state": "review",
    "title": "Approve the refund?",
    "status": "waiting",
    "fields": [
      { "name": "order_id", "label": "Order id", "type": "string", "value": "A-1001" },
      { "name": "amount", "label": "Amount", "type": "money", "value": { "cents": 4200, "currency": "EUR" } }
    ],
    "problem": null,
    "actions": [
      { "name": "approve", "label": "Approve", "fields": [], "final": true, "blocked": false },
      { "name": "reject", "label": "Don't refund", "fields": [{ "name": "reason", "label": "Reason", "type": "text" }], "final": false, "blocked": false },
      { "name": "cancel", "label": "Cancel", "fields": [], "final": false, "blocked": false }
    ],
    "text": "Refund 42 EUR for order A-1001?"
  },
  "_meta": { "io.github.milroyfraser/flows": { "proof": "…" } }
}
```

- `step` goes up by one at every move. An action names the step it was made for.
- A field with no `value` is a fact the step shows that has nothing in it yet. A client leaves it out when it shows the step.
- `draft` is `null`, or the values proposed for one of the step's actions: `{ "action": "change", "fields": [ … ], "missing": [ { "name": "amount", "label": "Amount" } ] }`. `fields` are in the same form as the step's own. `missing` names the fields the action still needs, and is empty when it can be taken. See [Values come from the conversation](#values-come-from-the-conversation).
- `status` is `working`, `waiting`, `needs_person` or `ended`.
- A step is made for one person. `actions` holds only what that person may do now, by their permissions. Another person may see other actions for the same run.
- `final` is worked out by the server from the map. An action is final when one of its lines leads to a state from which a tool that can't be undone can be reached by the server's own lines and timeouts alone. On a run that was handed over, the steps that go on without a person count as such lines too, so more actions are final there. That stays so when the server's level goes back to asking.
- `blocked` means the action exists but its rule says no right now.
- `needs` names the action's fields that nobody has given yet. A field the step already shows a value for is not one of them: a proposal takes that value over. A client lists only these as missing.
- `has` names the action's fields that the step shows a fitting value for. A field in neither list may be left out and has no value yet. A client MUST NOT say of such a field that it has a value.
- `title` is the step's title for the person the run waits for. For anyone else, while the run waits for someone, it is the flow's title: a step's title is a question to the person who can answer it. The server does this, so every client gets the same.
- Three actions exist outside the map. `cancel` is there for the person who started the run and for the owner, while the run is open. `try_again` is there for the owner when the run is in `needs_person`. `hand_over` lets the run go on without a person at the steps its map marks for that (Q9). It is always final, and it is there only where the server's level allows it, for a person who holds the permission of every marked choice. A view's own action of the same name comes first.
- `handedOver` says whether the run was handed over, and the server's level still lets it go on by itself.
- A marked step may carry a rule of its own. The run makes the marked choice only when that rule and the rule on the choice's line both say yes. A person's own choice does not go by the mark's rule. What is final does not go by it either, because it may say yes later. The step's data records that the choice was made with nobody there, so what follows can check more.
- **What a handover covers.** A handover lets a marked state pass without the person only for a request the person could see when they gave it, or changed themselves after, or for the first round when no request was there yet. The server keeps this with three rules:
  - *When it may be given.* Before the run has come to a marked state, by anyone with a part in the run who holds the permissions. After that, only while the run is at a marked state and waits for that person. The server refuses any other `hand_over`, and does not offer it.
  - *It lets each marked state pass once.* That is the visit it was given in, or else the first time the run comes to that state after. When the run comes back to a marked state, the handover is over, whichever way led there. The one exception is the person's own press that leads straight to the state: they saw what they chose, and that press is final.
  - *It ends where the request is forgotten.* A line that `forgets` the state it was given at, or a marked state the run has been at since, ends it at once.
  - The history says where a handover ended, and the run can then be handed over again. Another person's action at a state of their own does not end it.
- A handover holds the permissions the person had when they handed over. Only the choices of those permissions are made. It is not checked again when that person's permissions change later: the handover is a decision they made then, and it is in the history.
- `text` says the same as the fields, in words. It is for the model, and for a client that can't draw a step.

The engine gives a step this way, and gives the proof only to a client that said `proof: true`. A client that named the extension without it gets no proof from the tool form either. A step also says `group`, `waitsFor` and `waitsForWords` (section 6). `waitsFor` holds the permissions the run waits for now. `waitsForWords` says each of them in the flow's own words, in the same order, such as `["approve a refund"]`, so a client can write "Waits for someone who may approve a refund." In the tool form the step is the `view` in a tool result's `structuredContent`, and the proof is in `_meta` under the key `mcp-flows/code`.

### 8. Showing a step, and sending a choice back

#### What the client does

A client that named the extension:

- MUST draw a waiting step itself, in its own interface, from `fields`, `actions` and `text`. The page or view comes from the client, not from the server and not from the model.
- SHOULD show `fields` as labels and values in two columns, `text` as a summary, and each action as a button. An action with fields gets a small form made from the field types.
- MUST show every action the step has, also `cancel`, and MUST NOT add one.
- SHOULD keep the step in view beside the chat, and ask for it again with `flows/step` after each move, so it is never out of date.
- SHOULD treat what it draws as the view of one step of one run, in one of five states:

  | State | Shows | Buttons |
  | --- | --- | --- |
  | checking | The step, greyed | Off until the server answers |
  | yours | The step and its choices | On |
  | with someone else | The flow's title, and who the run waits for, from `waitsForWords`. Not the step's title: that is a question to someone else | Only the side choices the person still has, such as `cancel` |
  | moved | That this step is done, and one line that says where the run is now | None |
  | finished | How the run ended | None |

  A run whose server is working is not a sixth state: a view that follows the run stays in checking, and asks again after a wait, until the run stops somewhere. It gives up after a while and says so, and it doesn't ask while it can't be seen.
- SHOULD keep a view fresh by one rule: a finished view never asks for its step again. Any other view asks once when it comes into view, and after a refused choice.
- SHOULD leave checking only when the server gave a step, or said the run is no longer with this person. On any other answer, or none, every button stays off.
- SHOULD let a view follow its run only through the person's own choice on it. A view that finds the run went on without it becomes moved, and stays moved until its host gives it a newer step. Its words don't assume an assistant.
- MAY give `text`, the field values and the actions' names to the model, so the model can explain the step.
- MUST NOT give the proof to the model, or put it anywhere the model can read.

**Not built yet:** no client draws a step from the data in this way through MCP. Today one MCP App page, served by the engine, draws every view inside AI clients [S12], with the five states and the one rule above. The engine's own web page draws the same step data with no model at all, which shows that the data is enough. Whether fixed, client-drawn views are the right choice is Q2.

#### `flows/act`

Takes `run`, `step`, `action`, an optional `data`, and an optional `proof`. Gives the next step.

There are two ways to send a choice:

1. **From the step's screen.** The person presses a button that the client drew. The client sends the action with the proof it holds for that step.
2. **As text.** The person tells the model what they want, and the model passes it on with no proof. A client SHOULD only do this after the person said their choice.

#### Values come from the conversation

A step's screen has no boxes to type in. A flow runs inside a conversation, so what an action needs is taken from what the person said:

1. The model proposes the values for one action of the step, with `flows/propose`. This moves nothing.
2. The server checks each value against its field and keeps them with the run. A value that isn't given stays as the step shows it. A part is kept too: the step then names what is still `missing`.
3. The step then carries them in `draft`. The client shows them as labels and values, next to that action.
4. Once nothing is missing, the person presses the action. The client sends `flows/act` with exactly the values it showed.

- A server MUST treat a proposal as no choice at all. Only `flows/act` moves a run.
- A proposal MUST be for the run's step now. It MUST be gone once the run moves. A run holds one proposal: a new one for the same action adds to the last, and one for another action takes its place.
- Everyone who may take the action gets the proposal in their step, not only the person whose conversation it came from.
- A client MUST show every proposed value it sends, an empty one too.
- A person may propose for an action only if they may take it.
- A client SHOULD NOT offer boxes to type values in. It MAY let the person press one of a few choices, when an action asks for nothing else.
- A model SHOULD only propose what the person said.

#### `flows/propose`

Takes `run`, `step`, `action` and `data`. Gives the step as it is now, with the values in `draft`.

```json
{ "run": "run_7", "step": 4, "action": "change", "data": { "amount": { "cents": 8000, "currency": "EUR" } } }
```

- It proposes, and never chooses. It takes no `proof`, the run stays where it is, and nothing is written in the history.
- `data` may hold a part of what the action needs. Each value is checked against its field, and a field the action doesn't have is refused.
- The server refuses it with `outdated_view` when `step` is not the run's step now, `no_action` when the step has no such action, `not_allowed` when the person may not take the action, `nothing_to_propose` when the action takes no values, and `bad_data` when a value doesn't fit. A refused proposal changes nothing.

#### A start with values

A start MAY carry a proposal for the first step, when the flow starts at a step that waits for a person: `flows/start` takes `propose: { "action": "send", "data": { … } }`. The server starts the run and keeps the proposal in one go, and the step it gives already has the `draft`. The answer has `proposed: true`.

- The proposal is checked as any other, and it chooses nothing. When it is refused, no run is started.
- When the person already has an open run for the same thing, that run is given back with `already: true`. The values are proposed on it as any proposal would be. A value that doesn't fit is refused, as on a new run. When the run has left its first step, it is given back as it is, with `proposed: false` and `why`, a sentence that says so.
- What a run is about may come with the input, or only with the proposed values. Both find the open run.
- A flow that starts at any other step refuses a start with `propose`.

In the tool form the values are named by the choice: `{ "order_id": "1004", "propose": { "send": { "amount": { … } } } }`. So the flow's input and a choice may have a field of the same name. The server builds that schema from the flow.

#### The rule

> A final action only counts from the step's own screen. The server MUST refuse it without a valid proof. A model's text is never enough.

- The proof MUST be bound to one run, one step and one person. It MUST stop working when the run moves. In the engine it is an HMAC over those three values, with a key that only the server has.
- The server MUST compare proofs in constant time.
- An action that is not final MAY be sent as text. The server keeps in the history which way it came.
- A client MUST send the proof only as the direct result of the person's press on that action. It MUST NOT send it because of anything a model, a tool result or a page said.
- `try_again` follows the same rule: it needs the proof when the state it goes back to can lead to something that can't be undone.
- `cancel` never needs a proof.
- `hand_over` always needs the proof. A model can't give itself the right to go on without a person.

So a model can pass on "change the amount to 80", but never "approve".

What the proof shows, and what it doesn't, is in [Security Implications](#security-implications). How much of this rule belongs in this extension is Q5.

### 9. What the server checks on every call

The server MUST check all of this on every `flows/act`, whatever the client shows:

1. The request comes from a person the server knows, and their permissions are read at the time of the call.
2. The run exists, and its flow version is loaded.
3. `step` is the run's step now, and the run waits at a view.
4. The wait's time has not passed.
5. The view has this action.
6. The person holds the permission of a line that this action takes.
7. `data` fits the action's fields. Anything else is refused, not dropped.
8. A rule on one of those lines says yes.
9. For a final action: the proof is valid.

Only then does the run move. The action, who took it and how it came are kept together with the move, or not at all.

For `flows/start` the server checks point 1, the person's permission and the input. For `flows/step` it checks points 1 and 2, and gives only that person's actions. For `flows/propose` it checks points 1 to 6, and each value against its field. It asks no rule and no proof, because nothing moves.

The engine checks all nine points as written. For point 1 it has sign-in with OAuth, and one list of users and their permissions that is read at every request (`src/login.js`).

### 10. Errors

A `flows/` method that the server refuses gives a JSON-RPC error. `data.reason` is one of the words below, and `message` is a sentence a person can read. A refused call never moves a run.

| Reason | Meaning |
| --- | --- |
| `no_flow` | There is no such flow |
| `no_run` | There is no such run |
| `version_missing` | The run's flow version isn't loaded |
| `not_allowed` | The person's permissions don't allow this |
| `bad_data` | The input or the action's fields don't fit |
| `outdated_view` | The step is not the run's step any more. Ask for the step again |
| `too_late` | The wait's time has passed |
| `no_action` | The view has no such action |
| `not_now` | A rule says no |
| `needs_view` | A final action came with no valid proof |
| `rule_failed` | A rule broke. Nothing was changed |
| `failed` | Something else went wrong. The details stay on the server |

- A client that gets `outdated_view` SHOULD ask for the step again and show it.
- A client that gets `needs_view` MUST NOT try again as text. It shows the step and waits for the person.
- A client that didn't say `proof: true` can't send a final action at all. The engine's `message` then tells the person to open the run on the server's own page.
- A server tool that fails is not an error of the call. The run goes to `needs_person`, and the step says so in `problem`.

In the tool form these come back as a tool result with `isError: true` and the reason in `structuredContent.refused`.

The engine's code for a refused call is `-31000`, outside the range that JSON-RPC and MCP keep [S8]. The number is a first choice, not a settled one. A call from a client that didn't name the extension gets `-32601`, and input that doesn't fit a method gets `-32602`, as for any MCP method.

## Rationale

This section gives the reasons for the main choices, and what was left out. Each choice is a decision in [open-questions.md](open-questions.md), which keeps the options that were not taken. This draft is not submitted, so there are no objections or agreement from others to record yet.

### The main choices

- **Methods of its own, with tools as the fallback.** With its own methods, the client knows it is showing a flow. So it can list flows apart from tools, draw the map and keep the proof from the model. With tools alone, the rule about final choices rests on what clients happen to do. This is Q3.
- **A run is not a task.** Only a `tools/call` starts a task, and there is no `tasks/list` [S22]. A run can pass between people and clients, and a person has to find the runs that wait for them. This is also Q3.
- **The client draws the step, and the server's page is the fallback.** With a step drawn by the client there is no server HTML to trust, and the client knows which press is a person's. This is Q2.
- **One kind of step.** A step has three parts: `fields`, `text` and `actions`. Adding a kind of step later is easy. Taking one away is not. This is also Q2.
- **The rule and a simple proof are here.** The rule is what makes a flow safe to give to a model. A stronger proof of the person is left to a later proposal. This is Q5.
- **The ID has its author's own prefix.** It belongs to one person and to no organization. This is Q1.

### Left out on purpose

- **A stronger proof of the person.** A fresh check by biometrics or single sign-on for each action, tied to OAuth scopes, is a second proposal. This draft only has the proof in section 8.
- **Events that start a run.** The engine has them (`starts_on`), outside MCP. MCP has an Events extension, which this draft didn't compare [S5].
- **A new way to find a flow.** Flows are found as tools are, by asking a server for its list. See Q4.
- **Long work.** A call answers when the run waits. A server tool that needs more than a minute doesn't fit. The Tasks extension could carry that [S10].
- **Telling a client that a run moved.** A client asks with `flows/step`. There is no notification.
- **One open run across people.** The rule is for each person. Across people, it would tell one person that another has a run they may not see.
- **A time limit that forgets.** `forgets` belongs to a line. A time limit that leads back to an earlier state forgets nothing.
- **Looks.** A step has no colours, layout or pictures.
- **Flows inside flows, steps side by side, and loops** beyond a line that goes back.
- **How a flow is tested and published.** The engine walks every way through a map before it publishes it. That is the reference build's work, not the wire's.
- **Which model does a server tool's work.** A client never sees it.

## Backward Compatibility

The extension adds methods under `flows/`, and one entry in the capabilities. It changes nothing that MCP has.

- A client that doesn't name the extension is answered with "method not found" on every `flows/` method. The server should offer it the tool form below. Section 3 has the rules.
- A peer on revision 2025-11-25 or older may name the extension in `initialize`. Section 3 says how, and what the engine doesn't do for such a peer.

### The tool form, for a client without the extension

A server SHOULD also offer flows as plain tools, so they work in any MCP client. This is what the engine does today:

| Tool | What it does |
| --- | --- |
| `start_<name>`, such as `start_refund_request` | Starts a run. Its input schema is the flow's input. For a flow that starts at a step that waits for a person, it also has `propose`: the values the person already gave for one choice of that step, under the choice's name |
| `flows_runs` | Lists the person's runs, by group |
| `flows_open` | Gives a run's step |
| `flows_propose` | The same as `flows/propose`: passes on the values the person gave for one action. It chooses nothing: the view shows them, and the person's press sends them |
| `flows_answer` | Passes on a choice as text. It takes no proof, so the server refuses a final action |
| `flows_press` | Used by the view alone. It takes the proof |

- Each result has three parts: `content` holds the text for the model, `structuredContent` holds the step, and `_meta` holds the proof. The step is also given as JSON in the last text block of `content`, as MCP asks of a server, because some clients pass on only the text to a view. The proof is never put there.
- The tools that give a step link to one MCP App page with `_meta.ui.resourceUri` [S12]. The page draws the step and calls `flows_press`.
- `flows_press` has `visibility: ["app"]`, which keeps it out of the model's list of tools [S12]. That is only tidy. The proof is what protects it.
- A client with neither flows nor MCP Apps gets the text, and can only use `flows_answer`. So in such a client a final action can't be taken at all. The person opens the run in another client or on the server's own page.

The tool form relies on the client not showing a result's `_meta` to the model. This draft could not confirm that MCP requires this (see [sources.md](sources.md)). It is the main reason to want the extension: there, the client promises it.

## Security Implications

**What the proof shows.** It shows that the action was sent by something that held the step's proof: the client's own screen, for that person, at that step. It does not show that a person was there. A client that lies, or one that is taken over, can send it. This extension asks the client to promise two things, and a server can't check either. A stronger proof, such as a signature made by the person's device after a fresh check, is left to a later proposal (see [Left out on purpose](#left-out-on-purpose)).

**The model's reach.** A model can start a flow, read steps, and pass on choices that are not final. It can't take a final action, because it never holds a proof. A model can still mislead a person in the chat. So the client MUST draw the step from the server's data, not from the model's words, and the person decides on what the step shows.

**Text from outside.** Field values can hold a stranger's words, such as a customer's reason for a refund. A client MUST show them as data. It SHOULD treat any step text that reaches the model as untrusted.

**Who is asking.** Every call is checked against the person's permissions at the time of the call. A proof is bound to one person, so it is no use to another. A run started by an event has no person behind it, and such a starter has no permission.

**Guessing and replay.** A run's ID is random, and knowing it gives nothing without the right permissions. A proof stops working at the next move. A call for an old step is refused.

**Automatic ways to something final.** A map may hold one only when it is declared (section 5.4), and `flows/list` says so.

**Secrets.** A flow file holds none. The public part holds no rules and no tool names.

**Time.** A wait always ends. Time running out can't lead straight to something that can't be undone.

## Reference Implementation

The engine in this repository is the reference build. It is written in JavaScript, in [`src/`](../src), with tests in [`test/`](../test). [Quickstart](../guide/02-quickstart.md) says how to run it. It isn't ready for real use yet, so use made-up data only.

The methods are built on MCP's own server package for TypeScript, which takes extensions from outside [S24]. Whether that counts as a build in an official SDK is still to find out (Q8).

### What is built

These files hold the parts this document describes:

- `docs/flow-file.md`: the file format.
- `src/map.js`: what is checked before a flow loads, and which actions are final.
- `src/engine.js`: runs, steps, the proof, and every check on a call.
- `src/manifest.js`: versions, and the public part.
- `src/extension.js`: the `flows/` methods.
- `src/mcp.js` and `src/view/page.js`: the tools and the MCP App view.
- `src/web.js`: the web page that draws the same step with no model.
- `src/login.js`: sign-in with OAuth.

### Everything the engine doesn't do yet

1. A step drawn by the client itself through MCP (section 8). No client knows the extension yet.
2. Pages in `flows/list` and `flows/runs/list` (sections 4 and 6).
3. The `flows/` methods for a peer older than revision 2026-07-28 (section 3).
4. Narrowing a token. A permission is shaped like an OAuth scope, and a token's scopes are the permissions its person holds. A client can't yet ask for a token with fewer of them (section 4).
