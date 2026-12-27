# Web chat

- [Introduction](#introduction)
- [Running it](#running-it)
- [Trying a refund](#trying-a-refund)
- [How it works](#how-it-works)
- [Where the proof goes](#where-the-proof-goes)
- [Settings](#settings)
- [Tests](#tests)
- [What isn't built](#what-isnt-built)

## Introduction

A flow lives in a chat. In an AI client, the chat is already there. This example shows the same thing on a plain web page, with no AI client.

You type what you need. A model on your own computer answers and calls the flows tools. When a step needs you, the engine's own view appears in the chat. The view has nothing to type in: the model passes on what you said, the view shows label and value, and your press on the view confirms.

The chat is built with the JavaScript of [Laravel Converse](https://github.com/laravel/converse): `@laravel/converse` and `@laravel/converse-react`. It needs no PHP and no Laravel application.

> **Warning**
> Use made-up data only. There is no sign-in: the page is for one made-up person on this computer.

## Running it

You need Node 24 or newer, and [Ollama](https://ollama.com) with the model `gemma4:12b`.

Install the engine's one dependency first, at the top of the repository:

```bash
npm ci
```

Then, in `examples/web-chat`:

```bash
npm install
```

```bash
npm start
```

This builds the page and prints its address: http://localhost:8171.

## Trying a refund

Type this in the chat:

```text
Refund order 1004: 129 euro. It arrived broken.
```

1. The model starts the flow `refund.request` and passes the three values in the same call, so there is one view. Values that come later go with `flows_propose`.
2. The view shows them: Order, Amount, and Why. Press **Ask for this refund** twice, or hold it. It can't be undone, so one tap isn't enough.
3. The run looks up the order and reads the reason. Then the view asks: Approve this refund?
4. To change a value, say it: "The kind of reason should be: wrong item". The view shows the new value, and **Save the kind** confirms it.
5. Press **Pay it back** twice. The view shows the receipt.

To see a run go back, press **Send back** at step 3 instead, or say first what should change: "Send it back: only half should be refunded". The first view comes again, with the note and what was asked before. Say what to change, and send it again.

The orders are made up: 1001 to 1005. Nothing leaves your computer. You play every part: the person who asks, and the manager who approves.

## How it works

One small Node server does three things. `server.js` starts it.

| Part | File | What it does |
| --- | --- | --- |
| The engine | `server/flows.js` | Starts the engine in the sandbox with the flows in `flows`, and made-up connections. It calls the engine's own MCP tools, in the same process |
| The chat | `server/chat.js` | `POST /chat` takes one message. It lets the model answer, runs the tools it calls, and goes on until the model has nothing left to call |
| The addresses | `server/http.js` | Serves the built page, `/chat` and `/view`. It only answers its own page on this computer: the `Host` must be `localhost` or `127.0.0.1` with its port, and a `POST` must be JSON |
| The page | `web/main.jsx` | Converse's `<Chat>` holds the messages. Each part of a message is drawn: text, a tool call, or a view |

Converse talks to `/chat` through a `connection` function of our own, so it needs none of Laravel's routes. The answer streams back as AG-UI events, one JSON object on each line. `server/events.js` makes them.

A tool result with a view adds one event of its own:

```js
{ type: "CUSTOM", name: "view", value: { id: view.run, view } }
```

Converse keeps it as a `data-view` part of the message. The page draws that part as the engine's view: the page from `src/view`, in a frame that may run its script and nothing else. `web/host.js` plays the client for the view, as the MCP Apps spec says.

The model only gets the tools that start a flow, and `flows_runs`, `flows_open`, `flows_propose` and `flows_answer`. It never gets `flows_press`. `server/tools.js` holds that list.

## Where the proof goes

A press only counts with a code that the server makes for one run, one step and one person. [How a view works](../../guide/13-how-a-view-works.md#choices-that-cant-be-undone) says why. Here is the way the code takes:

1. The chat's events hold the words and the view of a tool's result. `server/events.js` leaves `_meta` out, where the code is.
2. The view opens with the step only, and no code. It then asks where its run is, with `flows_open`. That call goes through `web/host.js` to `POST /view`.
3. The answer has the code. `web/host.js` posts it into the frame and keeps nothing.
4. A press sends the code back the same way.

So the code is never in the messages, and never in what the model reads. When a press worked, the server tells the model what it led to, in words, with your next message.

## Settings

| Setting | Default | What it is |
| --- | --- | --- |
| `CHAT_MODEL` | `gemma4:12b` | The Ollama model that talks and calls the tools |
| `FLOWS_OLLAMA` | `http://127.0.0.1:11434` | Where Ollama is |
| `PORT` | `8171` | The port of the page |

```bash
CHAT_MODEL=gemma4:12b PORT=8200 npm start
```

The model has to call tools well. Of the models that were tried, only `gemma4:12b` did. `llama3.2` and `qwen2.5:1.5b` did not start the flow the right way.

The flow `refund.request` has a model step of its own, which reads the reason. It always uses `gemma4:12b`, whatever `CHAT_MODEL` is.

## Tests

The tests need no model and no network.

```bash
npm test
```

They cover the events of a turn, the list of tools for the model, the way of the code, and whole turns against the real engine with a model that says what the test tells it to. They also cover the server over HTTP: who gets in, and that a bad request can't stop it.

## What isn't built

- **Sign-in.** There is one made-up person, with the permissions of every example flow.
- **Memory.** The chat and the runs are gone when the server stops. A page that is opened again starts a new chat. Its runs are still there: ask "which runs wait for me?".
- **Other models than Ollama's.**
- **Files in a message, and approvals.** Converse has them. This example doesn't use them.
- **A view that moves by itself.** When a time limit or an event moves a run, the view says where the run is when it next comes into view. See [the five states of a view](../../guide/13-how-a-view-works.md#the-five-states-of-a-view).
