# Decisions

These were open questions. Milroy decided all nine on 25 December 2026. Each keeps its options, so the reasons stay readable. [S1] and so on point to [sources.md](sources.md).

Decided is not built. The spec has the SEP headings of Q8 since 26 December 2026. What the engine doesn't do yet is at the end of [flows.md](flows.md).

Decided on 27 December 2026: a card is called a view, as in MCP Apps. The questions below use the new word.

## Q1. The extension's ID

MCP wants `{prefix}/{name}`, and says the prefix should be the reversed name of a domain the author owns. `io.modelcontextprotocol` is kept for official extensions. The ID stays the same while an extension is experimental; a `revision` in its settings carries breaking changes [S5] [S7].

| Option | For | Against |
| --- | --- | --- |
| A prefix from a company's domain | Matches a product's name | Ties a proposed standard to a product |
| A prefix from a personal domain of Milroy's | Matches the plan to propose it from the personal account | Needs such a domain |
| `io.github.milroyfraser/flows` | Needs no domain. Matches the repository `milroyfraser/mcp-flows` | Looks less lasting |

**Decided on 25 December 2026:** `io.github.milroyfraser/flows`. The prefix belongs to Milroy and to no organization, because the proposal comes from the personal account. It is what the draft uses.

## Q2. Fixed view types, or the MCP App view

Today one MCP App page from the server draws every view. The idea from the call: a few fixed kinds of view, drawn by the client and kept up to date beside the chat.

| Option | For | Against |
| --- | --- | --- |
| A. The client draws the step from data (the draft) | No server HTML to trust. The client knows which press is a person's. Looks at home in every client. Works where MCP Apps doesn't | Every client has to build it. Less freedom |
| B. Keep the MCP App view only | Built and tested. MCP Apps is a Stable extension [S12] | The proof lives in a server page inside a frame. The client can't tell a step from any other app |
| C. Both: A when the client names the extension, B as the fallback | Works everywhere from day one | Two ways to keep right |

**Decided on 25 December 2026:** C. It is what the draft says. The two ways to draw a step have to stay in step with each other, and only the client's way gives the strong proof of a press.

On "a few view types": the step data already has what the call named. `fields` is the label and value in two columns, `text` is the summary, and `actions` are the simple choices. So the draft has one kind of step with three parts, not several view types. Adding a `kind` later is easy. Taking one away is not.

## Q3. Flows of their own on the wire, or one tool per flow as built

| Option | For | Against |
| --- | --- | --- |
| A. Methods of their own: `flows/list`, `flows/start`, `flows/step`, `flows/act` (the draft) | A flow sits beside tools and prompts, as wanted. The client knows it is a flow, so it can list flows apart, draw the map and keep the proof from the model | New methods need work in an SDK, and MCP asks for a build in an official SDK before review [S5]. No client has it |
| B. Stay with tools, and add only `_meta` keys that mark a tool as a flow and a result as a step | Works in every client today. A small change to the build | A reviewer says "this is tools plus Apps". The rule about final choices rests on what clients happen to do |
| C. Carry a run as a task, and each step as an input request [S10] [S11] | Uses what MCP has. Likely what a reviewer asks for first | A task belongs to one tool call and one caller. A run can pass between people and clients. Input answers are reported by the client with no rule about a real press |

**Decided on 25 December 2026:** A, with B as the fallback that every server also offers.

Tasks are not built on for now. Before any proposal, a small test tries them and writes down exactly where they fit and where they break, because that answer will be asked for. The test also tries one idea of Milroy's: the run keeps its own messages, and each step that waits for a person is carried as a task. A task belongs to one caller, and so does one step. Two things to find out: whether a task may wait days for a person, and how much the experimental tasks text may still change. Steps move onto tasks only if the test says it is worth it.

A is built, in `src/extension.js`, on MCP's own server package and beside the tools of B.

### What was found about tasks

Read on 25 December 2026, from the Tasks spec, its SEP, and the official TypeScript packages [S22] [S23] [S24]. Nothing was run: the official packages give a server no code for tasks, so a running test would have meant writing the Tasks methods by hand first.

| The question | What the spec says | What it means for flows |
| --- | --- | --- |
| What starts a task | Only a `tools/call`. The server answers it with a task in place of a result. A server can't make a task by itself | A step that begins without a call has nothing to hang a task on. Most waiting steps begin that way: after another person's press, a time limit or an event |
| Finding a task | There is no `tasks/list`, on purpose, so that one caller's tasks don't leak to another | The list of runs that wait for a person (Q7) can't come from tasks. A manager can't find a task that a clerk's call made |
| Who may answer | The server must check each request. Tying a task to a person is left to each server. Whether someone else may answer is not said | Permissions would be the server's own addition, as they are today |
| What a waiting task may ask | The requests MCP already has, such as an elicitation form. "A task is not a higher-trust channel" | No named actions, and nothing that ties an answer to a real press. The rule of Q5 would not hold |
| How long it may wait | The server sets `ttlMs`. `null` means no limit. No maximum is asked for. A server need not keep a task for ever | Days are allowed. Nothing in the spec promises them |
| How settled it is | Beta, on its way into the core. Breaking changes "should be rare" | Stable enough to point at, not to depend on for the core of a run |
| Code for a server | None. `@modelcontextprotocol/ext-tasks` is for clients. The server package only keeps the old words readable | A flows server would write the Tasks methods itself |

**So the decision stands.** A run is not a task, and a step that waits for a person is not one either. Milroy's idea, a task for each waiting step, works for one case only: the first step after a call, answered by the same client that made the call.

Where a task does fit: a step where a tool works for a long time. A server MAY answer `flows/start` or `flows/act` with a task while that work goes on. The proposal can say so in one line, and need not build it.

## Q4. Publishing a flows file on a domain

The idea from the call: a publisher puts its flows file on its own domain.

Facts: a Server Card says where a server is, and leaves out tools and capabilities on purpose. Finding a server from a domain goes through a catalogue file at `/.well-known/ai-catalog.json` [S14].

| Option | For | Against |
| --- | --- | --- |
| A. Leave it out of this draft (the draft) | Keeps the first proposal small | A flow can only be found by asking a server |
| B. A file on the domain with the public part of each flow | A person or a client can read a map before connecting | A second copy that can go out of date. Overlaps with the catalogue and Server Cards |
| C. A `_meta` entry in the Server Card that points to `flows/list` | Uses what is there | Server Cards are Beta, and their authors chose to leave such things out |

**Decided on 25 December 2026:** A, and more firmly than the recommendation was. Flows are found the same way tools are: a client connects and asks for the list (`flows/list`). The server gives each person the flows that their sign-in and its scopes allow, as it does for tools. This proposal adds no new way to find a flow, and no separate document is planned. If MCP later gives tools a way to be seen before connecting, flows follow it.

Built as far as it can be without the methods of Q3: each flow is still a tool, and a person's list of tools holds only the flows they may start.

**Decided on 27 December 2026:** flows name permissions, shaped like OAuth scopes, not roles. A token's scopes are the permissions its person holds. Asking for a token with fewer scopes is not built.

## Q5. How much of the approval rule belongs here

The second proposal will be about approval for each action, with a fresh check of the person (biometrics or single sign-on), tied to OAuth scopes.

| Option | For | Against |
| --- | --- | --- |
| A. No rule here. All of it in the second proposal | Clean split | A flow with no rule about final choices is only a state machine. The main point is lost |
| B. The rule and a simple proof here; how to prove the person more strongly later (the draft) | The rule is what makes a flow safe to give to a model. The proof is built and tested | The proof only shows which screen sent the action, not that a person did. A reviewer may call that too weak |
| C. Everything here, with signatures | One strong story | Much bigger. Not built. Overlaps with the "Human Gateway" draft [S15] |

**Decided on 25 December 2026:** B. Say plainly what the proof does not show, as the Security Implications section of the spec does. Write the `proof` field so that a stronger kind can take its place later without changing `flows/act`.

**Decided on 26 December 2026:** the rule is strict, with no looser way for debugging. A client that names the extension and doesn't say `proof: true` gets no proof, from the methods or from the tools. In such a client a final choice can't be made, and the refusal says so and points to the server's own page. A client made for testing says `proof: true`.

"The person is the source of will" fits as the first line of the second proposal. Here it is the reason for the rule.

## Q6. The words in the file

The engine's file said `workflow`, and one reason was `no_workflow`. The agreed word is flow.

**Decided on 25 December 2026:** rename to flow before the repository goes public. It is a breaking change to format 0.1, which is still a draft. Done: the file is `flow.json`, its key is `flow`, and the reason is `no_flow`.

## Q7. Which runs a person may list

The engine listed every open run to every person. The draft said a server SHOULD list only the runs a person has a part in.

**Decided on 25 December 2026:** a MUST: the runs a person started, and the runs that wait for one of their roles. Built, in `partOf` in `src/engine.js`.

The shape, agreed the same day. There are two lists, because a flow is two things:

- **Flows** are the maps a person may start. This list works exactly like the list of tools (see Q4).
- **Runs** are flows in progress. Tools have nothing like them. A person's runs fall into three groups: waiting for them, started by them and waiting for someone else, and started by them and finished.

It is one list of runs, with each run marked with its group, and a filter so that a client can ask only for what waits for the person. A server MAY also tell the client when that list changes, as MCP does for the list of tools, so that a client need not keep asking.

Two points settled with it:

- A run a person can only watch shows that it waits, and for which permission. It shows nothing from the step itself, such as an amount.
- How long a finished run stays on the list is for each server to decide.

Two things came up while building it:

- **A run that an event started has no person who started it.** Under the rule alone, nobody would see it until it is stuck. Decided on 26 December 2026: a flow's owner role sees all of that flow's runs. The owner sees what any watcher sees: that it waits, and for which role. The engine does this.
- **A person who pressed on a run they didn't start lost sight of it** once it had left them. A manager couldn't look back at what they approved. Decided on 26 December 2026: a fifth group, "You acted on", holds the runs a person made a choice on. It goes by the person, not by their role. While the run is open they see what a watcher sees. When it has ended they see how it ended, but not what went in and out of the other steps. The engine does this.

## Q8. How to bring it to MCP

Facts: a proposal for an official extension is an "Extensions Track" SEP. It needs a sponsor from a working group, a link to a working group or interest group, and a build in an official SDK before review. Someone outside the MCP organisation asks a working group to open the pull request. An extension under its author's own prefix needs no SEP, but MCP doesn't recognise it [S3] [S5].

| Option | For | Against |
| --- | --- | --- |
| A. Publish as an extension of Milroy's own, then look for a sponsor | Nothing to wait for. A working build is the best case to bring | No standing in MCP until a sponsor says yes |
| B. Look for a sponsor first | Early advice on shape | Shows the idea before it is public. Nothing to point at |

**Decided on 25 December 2026:** A. There is no fixed date: it is published as soon as it is ready. Once it is public, it is shared early in the working group's discussion, before anyone is asked to sponsor it.

Found on 25 December 2026: the new methods of Q3 need not live inside the SDK. MCP's server package for TypeScript, version 2.5.0, takes extensions from outside: `new McpServer(info, { extensions })`. An extension has an ID, says what it can do under `capabilities.extensions`, and adds handlers for methods of its own. The package marks this as experimental. So the methods can be built here, on the official package [S24].

Still to find out: whether a build on the official SDK counts as "a build in an official SDK". MCP's two pages say different things about what must exist before a review, so the working group has to be asked.

The spec then needs the headings of the SEP template [S4]: Abstract, Motivation, Specification, Rationale, Backward Compatibility, Security Implications, Reference Implementation. This draft is not in that shape yet.

**Done on 26 December 2026:** [flows.md](flows.md) now follows the template's headings: a preamble, then Abstract, Motivation, Specification, Rationale, Backward Compatibility, Security Implications and Reference Implementation. The order was checked against [S3]. What the spec says did not change. It is still not submitted, and it has no sponsor and no number.

## Q9. Who decides which steps may run without a person

The idea, in Milroy's words: for a quick test environment a person should be able to decide at the start to "fully automate and give the agent permission to run this", and for production "the steps should be configured differently".

So the flow stays the same, and where a person is needed is a setting on top of it.

What is built: the author can write one automatic way to a tool that can't be undone, as a line with `limit_exception` and a real rule. The map is refused without the rule. Whoever publishes accepts it once, on the command line, and the acceptance is kept with the published version. It is the same in every environment. The sandbox asks for no acceptance.

| Option | For | Against |
| --- | --- | --- |
| A. Fixed levels, such as test and production | Easy to explain and to show on one view | Two levels won't fit every flow. Who says what "production" is |
| B. Whoever installs sets it for each risky step | Fits every case | Many switches. Easy to switch off one too many |
| C. Only the author decides, as built | One place to look. Tested with the flow | The same flow can't be free in a test and careful in production |

**Decided on 25 December 2026:** A on top of C. The author marks the risky steps, and may mark some "always ask", which no setting switches off. Whoever installs picks a level for each environment. The default is to ask. Every level is tested by the walks before it can be chosen. Add B later if two levels turn out to be too few.

Two rules whichever option is chosen:

- Handing over is itself a final choice. A person makes it once, on a real screen, with a proof. A model's text never counts, and a client can't widen it later.
- The server keeps who handed over what, and when, in the run's history.

**Built on 26 December 2026**, in this shape:

- **The author's mark** is `without_person` on a step that waits. It names the one choice made when nobody is there. A step without the mark always asks, so "always ask" is what a step is until the author says otherwise.
- **Two levels**, set for each environment: `ask`, the default, and `hand_over`. Only the sandbox may have `hand_over` for now.
- **Handing over** is an action outside the map, like `cancel`. It is for one run, it is final, and it needs the proof. Only a person who holds the permission of every marked choice can do it. The run's history keeps who, when, which steps and for which permissions.
- **A rule on the choice still has the last word.** When it says no, the step asks a person.
- **The mark may carry a rule of its own** (`when`), added on 26 December 2026. It is asked only when nobody is there, so a run can do less by itself than a person may do: approve by itself under a limit, while a person may still approve more by hand. Without it, the only limit was the rule on the line, which binds the person too. The step's data also says when a choice was made with nobody there, so the flow can send such a choice to a tool that looks at its limit again right before it acts. A marked choice that can lead to something that can't be undone must have such a rule, and whoever publishes the flow accepts it, next to the limits for lines the system takes.
- **Only the giver's own choices are made.** The run keeps the permissions the person held, and follows only the lines of those permissions. They are not looked up again later.
- **More is final on such a run.** A choice that leads back to a marked step needs the proof too, because nobody stands between it and what follows.
- **The walks** must hand a run over and let every marked step go on once.

**Decided on 26 December 2026: a handover is for one run, and there is no level that hands over every run.** Where a person is needed is part of the flow's own design. An author who wants no person writes no step that waits, and such a flow runs from start to end by itself. It can still only reach a tool that can't be undone within a limit the author declares with a rule, which whoever publishes accepts once.

**Decided on 27 December 2026: handing over is not part of the proposal.** It stays in the engine as an experiment, off unless the sandbox turns it on. The proposal has one behaviour: a step that waits for a person asks one. The reason: it is hard to say exactly what the person agreed to without keeping what they saw, and a flow's own rules already let small cases pass. What is written above is kept as the record of the experiment.

**How it relates to Q5.** The rule in Q5 says a final choice needs a proof from a real screen. Handing over moves that proof from each step to one decision at the start. So it belongs with the rule, and should use the same proof.

**How it relates to the later proposal.** The second proposal is about approval for each action, with a fresh check of the person, tied to OAuth scopes. A handover is close to a scope: "this client may take these steps for me, in this environment, until I say stop". The settings and the "always ask" mark belong in this extension. How the grant is proven and carried belongs in the later one. Until then, a handover should be offered for test environments only.
