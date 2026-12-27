# Status

- [What is built](#what-is-built)
- [What isn't built](#what-isnt-built)
- [What is open](#what-is-open)

## Introduction

This page says where things stand on 25 December 2026. It isn't ready for real use yet.

> **Warning**
> Use made-up data only. The database isn't encrypted.

## What is built

All of this has tests.

- The flow file, and the checks before a flow loads.
- Runs: work, waiting, time limits, events, and going on after a restart.
- Views in an AI client, as one MCP App page. An MCP App is a small page a server shows inside a chat.
- The rule that a choice that can't be undone needs a press on the view.
- Views with nothing to type in. The AI client proposes the values a choice needs, and the person confirms them on the view. See [How a view works](13-how-a-view-works.md#values-come-from-the-chat).
- A web page for people with no AI client.
- An example of a chat on a web page, with a model on your own computer: [examples/web-chat](../examples/web-chat/README.md). The engine's view is shown in the chat, and takes its values from it.
- Sign-in, and one list of people and their permissions, for both the AI client and the web page.
- A person sees only the runs they have a part in: the ones that wait for one of their permissions, the ones they started, and the ones they made a choice on. Who holds a flow's owner permission sees the flow's other runs too.
- Flows as their own part of MCP: the spec's seven methods, such as `flows/list`, `flows/propose` and `flows/act`, beside the tools.
- One open run for one thing: a flow names what a run is about, and a second ask finds the open run. See [Running and waiting](05-running-and-waiting.md#one-open-run-for-one-thing).
- Handing over, as an experiment that is not part of the proposal: a person lets a run go on without them at the steps its flow marks for that. Only in the sandbox, and off unless it is turned on. See [Asking a person](04-asking-a-person.md#an-experiment-handing-over).
- Walks, the sandbox, and publishing a version that never changes.
- Five example flows in `flows`. One can run live: publishing a post to a blog.

## What isn't built

- **A client that draws a step itself.** The server has the spec's own methods, such as `flows/list` and `flows/act`. No AI client knows them yet, so inside a client every flow still runs as a tool with a view.
- **Views drawn by the client itself.** Today the server's page draws them.
- **A chat on the web page.** A view takes its values from a chat. The web page has none yet. There a person can press the buttons that ask for nothing. They can't make a choice that needs a value, or start a flow that needs one. [examples/web-chat](../examples/web-chat/README.md) shows a page that has one.
- **Publishing flows on a domain.**
- **Sharing a flow with other people.** Only the fingerprint of a published flow is built. See [Sharing a flow](08-sharing-a-flow.md).
- **Flows that improve by themselves.** Only the parts it would stand on are built. See [Flows that improve](09-flows-that-improve.md).
- **The home and onboarding examples** in [Examples](10-examples.md).

[spec/flows.md](../spec/flows.md) lists every gap between the spec and the build, in its last section.

## What is decided

The decisions are in [spec/open-questions.md](../spec/open-questions.md), with their options and reasons. The three biggest:

1. Flows get their own methods in MCP. Flows as tools, as built today, stay as the fallback.
2. A client draws a step itself when it knows the extension. The server's page is the fallback.
3. The rule about a person's yes belongs in this proposal, with a simple proof. A stronger proof of the person comes in a later one.

Decided is not built. The methods of their own are built. The biggest piece that is left is a client that knows the extension and draws a step itself.
