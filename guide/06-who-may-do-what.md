# Who may do what

- [Permissions](#permissions)
- [Saying what a permission is for](#saying-what-a-permission-is-for)
- [Adding people](#adding-people)
- [Your own accounts](#your-own-accounts)
- [Signing in](#signing-in)
- [Permissions and OAuth scopes](#permissions-and-oauth-scopes)
- [Runs with no person](#runs-with-no-person)

## Introduction

A flow names permissions, such as `days_off:request` and `days_off:approve`. The server keeps one list of people and the permissions each one holds. A person can only do what their permissions allow, whichever client they use.

A flow doesn't name roles or job titles. It only says what someone must be allowed to do.

## Permissions

A permission is a thing, a colon and what may be done with it: `refunds:approve`. It is in small letters. It may have digits, `_`, `.` and `-`, and it is at most 60 characters long.

The map uses permissions in three places:

```json
"starts": ["days_off:request"],
"owner": "days_off:approve",
```

```json
{ "from": "review", "to": "approved", "permission": "days_off:approve", "action": "approve" }
```

- `starts`: what someone needs to start a run.
- `owner`: what someone needs to help a run that is stuck, and to cancel it.
- `permission` on a line: what someone needs to press that button.

A prompt tool's `examplesOwner` is a permission too. See [Flows that improve](09-flows-that-improve.md).

The server checks the permission on every press. A view only shows a person the buttons they may press. The person who started a run may also cancel it.

## Saying what a permission is for

People read views, not names. So the map says each permission in plain words:

```json
"permissions": {
  "days_off:request": "ask for a day off",
  "days_off:approve": "say yes or no to a day off"
}
```

The words finish the sentence "someone who may ...". A person who can only watch a run then reads:

```text
Waits for someone who may say yes or no to a day off.
```

Every permission the flow uses must be in `permissions`, and nothing else may be there. The check says so when one is missing or left over.

## Adding people

```bash
npm run user -- add ana days_off:request
```

That prints Ana's sign-in key, once. A sign-in key is a long random text that proves who she is. Only a hash of it is kept.

```bash
npm run user -- add kim days_off:approve
```

Now Ana can ask for a day off, and only Kim can approve it.

| Command | What it does |
| --- | --- |
| `npm run user -- list` | Shows everyone and their permissions |
| `npm run user -- permissions ana days_off:request days_off:approve` | Gives Ana other permissions. `all` is every permission |
| `npm run user -- key ana` | Makes a new key. The old one stops working |
| `npm run user -- stop ana` | Ends everything of Ana's at once |

A change counts at once, also while the program runs.

## Your own accounts

This list of users is the smallest thing that works. A real product has its own accounts, and often its own roles, groups or plans. It keeps those, and says which permissions each one gives: a "manager" there may hold `refunds:approve` and `days_off:approve` here.

How a person comes to hold a permission is the server's own business. A flow never needs to know.

## Signing in

On the web page, a person gives their key and stays signed in.

An AI client uses OAuth, the standard way to sign in over MCP. The client opens a browser page, the person gives their key there, and the client gets a token that says who they are. The model never sees the key.

When people reach the program at another address than `http://localhost:8170`, say so at the start. It has to be `https`:

```bash
FLOWS_ADDRESS=https://flows.example.com npm start
```

The history of a run names who did each step. Who reads what went in and out of a step:

- The person the run waits for now reads all of it.
- The person who started a run reads all of it once the run has ended.
- Someone who made a choice at a step of theirs keeps what they saw then: every line up to that choice. Later lines say what happened, without the data, and without a question that was put to someone else.
- The owner of a flow who only watches a run reads what happened, and no data.

## Permissions and OAuth scopes

A permission has the shape of an OAuth scope, on purpose. The same name can be a scope of an OAuth token, of an MCP client or of an API token.

- The server lists every permission its flows name as `scopes_supported`, where OAuth clients look for it.
- A person is the subject of the token: whoever MCP's authorization says the request comes from. That may be a human, a shared account or a program. A flow has no sign-in of its own.
- A token's scopes are the permissions its person holds. They are read again at every call, so a change counts at once.

A client can't yet ask for a token with fewer scopes than the person holds. That is not built: every token is for everything its person may do.

## Runs with no person

A run that an event started has nobody behind it. It runs under a name with no permission, such as `event:payments`, so it can never press a person's button. When it gets stuck, someone with the `owner` permission helps.

## Data from before `permission` on a line

A line used to say `"who"`: a permission, or `"system"` for the engine's own lines. Now a person's line says `"permission"`, and the engine's own line leaves the key out. To change a flow file, rename the key on every line with an `action`, and take it out of the others.

A flow file in the old form is refused, and the refusal names each line. A flow that was published in it is refused too, when the live server starts. A published copy can't be changed, because it must stay what was tested. So set the data folder aside, start fresh, and publish again. A sandbox database keeps its runs: its flows are read from your files.

## Data from before permissions

Flows used to name roles. A flow file in that form is refused, and so is a flow that was published in it. There is no way to carry such data over: set the data folder aside and start fresh.
