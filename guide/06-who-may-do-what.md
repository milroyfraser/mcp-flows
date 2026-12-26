# Who may do what

- [Roles](#roles)
- [Adding people](#adding-people)
- [Signing in](#signing-in)
- [Runs with no person](#runs-with-no-person)

## Introduction

A flow names roles, such as `employee` and `manager`. The server keeps one list of people and the roles each one has. A person can only do what their roles allow, whichever client they use.

## Roles

A role is a name in small letters. The map uses roles in three places:

```json
"starts": ["employee"],
"owner": "manager",
```

```json
{ "from": "review", "to": "approved", "who": "manager", "action": "approve" }
```

- `starts`: who may start a run.
- `owner`: who helps a run that is stuck, and may cancel it.
- `who` on a line: who may press that button.

The server checks the role on every press. A card only shows a person the buttons they may press. The person who started a run may also cancel it.

## Adding people

```bash
npm run user -- add ana employee
```

That prints Ana's sign-in key, once. A sign-in key is a long random text that proves who she is. Only a hash of it is kept.

```bash
npm run user -- add kim manager
```

Now Ana can ask for a day off, and only Kim can approve it.

| Command | What it does |
| --- | --- |
| `npm run user -- list` | Shows everyone and their roles |
| `npm run user -- roles ana employee manager` | Gives Ana other roles. `all` is every role |
| `npm run user -- key ana` | Makes a new key. The old one stops working |
| `npm run user -- stop ana` | Ends everything of Ana's at once |

A change counts at once, also while the program runs.

## Signing in

On the web page, a person gives their key and stays signed in.

An AI client uses OAuth, the standard way to sign in over MCP. The client opens a browser page, the person gives their key there, and the client gets a token that says who they are. The model never sees the key.

When people reach the program at another address than `http://localhost:8170`, say so at the start. It has to be `https`:

```bash
FLOWS_ADDRESS=https://flows.example.com npm start
```

The history of a run names who did each step.

## Runs with no person

A run that an event started has nobody behind it. It runs under a name with no role, such as `event:payments`, so it can never press a person's button. When it gets stuck, the `owner` helps.
