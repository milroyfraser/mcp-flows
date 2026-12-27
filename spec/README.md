# Flows

Flows an AI follows, step by step. A step can stop for a person where the flow says so. Tested like software, run on low-cost AI models.

This folder is a first draft of an extension to the Model Context Protocol (MCP). It is not submitted or published anywhere.

- [flows.md](flows.md): the extension spec.
- [open-questions.md](open-questions.md): the nine decisions, with their options and reasons.
- [sources.md](sources.md): what was read, and what could not be checked. [S1] and so on point there.

## What a flow is

A flow is a fixed map of steps that an AI client follows. A step can stop for a person where the flow says so. Technically it is a state machine, drawn as a graph.

A flow sits beside tools, resources and prompts. A server offers it. A client shows the step a run is at. A person chooses at each step that waits for them. The server decides every move.

A flow isn't only for work. "Pay an order back after someone in support says yes" is a flow. So is "open the garage when someone at home says yes", or a week's plan that a person confirms each morning.

## The gap

Tools give a model things it can do. The model chooses which, in what order, and when to ask a person. That is right for open work. It is wrong when the path is known and some steps need a person's yes.

Today a server that wants a fixed path has three choices, and none is enough:

1. Write the path in a prompt or a skill. The model may follow it, or not.
2. Put the whole path in one tool. Then the person sees nothing until it is over.
3. Ask the person in the middle of a tool call. The client then reports what the person said, and MCP has no rule that ties that answer to a real press [S11].

A flow gives four things that tools alone don't:

- **The server owns the path.** The map is fixed and published. The model can't skip a step or add one. Fixed map, dynamic path: each run may branch, loop or go back, but only along lines that were drawn and tested first.
- **The map says who.** A person's line names the permission it needs, and a line with no action is the server's own. The server checks the permission on every call.
- **A person's yes is a step, not a habit.** The map is refused unless a person stands right before anything that can't be undone, or the publisher declared a limit.
- **A final choice only counts from a real screen.** A choice that can lead to something that can't be undone needs a proof that only the step's own screen holds. A model's text is never enough.

## Beside the neighbours

| Neighbour | What it is | Where it overlaps | Where a flow differs |
| --- | --- | --- | --- |
| Tools (core) | Things a model can call | The build offers each flow as a tool | A tool is one call. The model picks the order. Tool labels are only hints to a client [S17] |
| Prompts (core) | Templates a person picks [S18] | Both are offered by a server and started on purpose | A prompt is words for the model. Nothing holds the model to them |
| Elicitation (core) | A server asks the person for fields or sends them to a web address, in the middle of a request [S11] | Both ask a person, with a flat form and accept or decline | One question inside one call. No map, no permissions, no time limit, nothing kept between calls. The client reports the answer, unsigned |
| Tasks (extension, Beta) | One long tool call that can be polled, and can ask for input [S10] | A run also outlives a call, and can wait for a person | A task is opaque: no named steps, no map, one caller. A run can be started by one person and approved by another, in another client |
| MCP Apps (extension, Stable) | A server's own HTML shown in a frame in the chat [S12] | The build's view is an MCP App | An app is free-form interface. It says nothing about steps, permissions or what counts as a person's yes. An app may call tools with no press at all |
| Skills (extension, Beta) | Folders of instructions served to the model [S13] | Both describe how to do a job in steps | The Skills spec says the model decides whether to follow. A flow is enforced by the server |
| Server Cards (extension, Beta) | A file that says where a server is [S14] | Both help someone find what a domain offers | A card leaves out tools and capabilities on purpose, so it can't list flows today |
| "Human Gateway" (a draft in its author's own repository, not sent to MCP) | Signed approvals from named people, checked before a tool runs [S15] | Both want a person's approval that a model can't fake | It gates single tool calls and proves the person with a signature. A flow says where in a path the approval is, and its proof is weaker. The two could fit together |
| SEP-2848, out-of-band approval (draft) | A tool call waits while approval happens on the server's side [S19] | Both stop before something risky | The approval never crosses MCP. A flow shows the step in the client |

A closed issue once asked for a "governed flow execution contract" with checkpoints, enforced by the host [S20]. No accepted proposal covers flows, as far as this draft could find.

## "This is just X plus Y"

A reviewer could say three things. Each is partly right.

**"It's a tool that returns a task and asks with elicitation."** That would carry one person through one run in one client. It would not give a published map, a permission for each line, a time limit for each wait, or a check before publishing that nothing final happens without a person. And an elicitation answer is whatever the client reports. The honest part: a later draft could carry a step over Tasks and input requests in place of new methods. That is question 3 in [open-questions.md](open-questions.md).

**"It's MCP Apps plus tools. Your own build proves it."** Yes: the build works today with one app page and five kinds of tool, and that form stays as the fallback. But it rests on things no spec promises: that the client keeps a result's `_meta` from the model, and that the app page is the only thing that calls the press tool. With the extension, the client knows it is showing a step of a flow, draws it itself, and promises to keep the proof from the model.

**"It's a skill with rules."** A skill is advice to a model. Here the model has no part in the path. A flow can run with no model at all: the build's web page does that.

What is new is small: a published map, a step as data, and one rule about final choices. The rest is taken from MCP as it is.

## Where it stands

- The engine in this repository is the reference build. It does the flow file, runs, steps, the proof and every server check. It talks to clients through tools and one MCP App.
- The extension's own methods are built. No client knows the extension yet, so no client draws a step itself. [flows.md](flows.md) marks each gap.
- A proposal to MCP needs a sponsor from a working group, and a build in an official SDK before review [S3] [S5]. An extension under its author's own prefix needs neither, and is not recognised by MCP [S5].
