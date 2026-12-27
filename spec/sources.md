# Sources

Everything here was read on 25 December 2026. The web pages were read by two research helpers and their reports were used for this draft; the pages were not read a second time.

## MCP

| | What it was used for | Address |
| --- | --- | --- |
| S1 | The current revision is 2026-07-28 | https://modelcontextprotocol.io/specification/versioning |
| S2 | What changed in 2026-07-28: no `initialize`, no sessions, capabilities sent with each request, `server/discover`, state carried by handles, results with `resultType`, input requests | https://modelcontextprotocol.io/specification/2026-07-28/changelog |
| S3 | How a SEP is filed, sponsored, reviewed and numbered. The four types, with Extensions Track. A working prototype is needed before a SEP is accepted | https://modelcontextprotocol.io/community/sep-guidelines |
| S4 | The SEP template's headings | https://raw.githubusercontent.com/modelcontextprotocol/modelcontextprotocol/main/seps/TEMPLATE.md |
| S5 | Extensions: the form of an ID, the reserved prefix, official and own extensions, the stages, what an official one needs, the list of official extensions (auth, apps, tasks, skills, server card, events) | https://modelcontextprotocol.io/extensions/overview |
| S6 | SEP-2133, Extensions: the `extensions` map in capabilities, and "fall back to core behaviour or refuse" | https://modelcontextprotocol.io/seps/2133-extensions.md |
| S7 | SEP-3392, the life of an extension: the ID stays, `revision` carries breaking changes | https://modelcontextprotocol.io/seps/3392-extension-lifecycle.md |
| S8 | `_meta` keys and prefixes, result types, and the error code ranges MCP keeps | https://modelcontextprotocol.io/specification/2026-07-28/basic/index.md |
| S9 | The exact shape of capabilities in a request and in `server/discover` | https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning.md |
| S10 | Tasks, SEP-2663: an extension in Beta, its methods, its statuses, one task for one tool call | https://modelcontextprotocol.io/seps/2663-tasks-extension |
| S11 | Elicitation: form and web address modes, accept, decline and cancel, the rules on secrets, and no rule that ties an answer to a real press | https://modelcontextprotocol.io/specification/draft/client/elicitation |
| S12 | MCP Apps, SEP-1865: `_meta.ui.resourceUri`, `visibility`, the frame, and that a host can, but need not, ask before an app calls a tool | https://modelcontextprotocol.io/seps/1865-mcp-apps-interactive-user-interfaces-for-mcp and https://raw.githubusercontent.com/modelcontextprotocol/ext-apps/main/specification/draft/apps.mdx |
| S13 | Skills, SEP-2640: skills as resources, and that the model decides whether to follow one | https://modelcontextprotocol.io/seps/2640-skills-extension |
| S14 | Server Cards, SEP-2127: what a card holds and leaves out, where it is served, the catalogue file | https://modelcontextprotocol.io/seps/2127-mcp-server-cards and https://raw.githubusercontent.com/modelcontextprotocol/experimental-ext-server-card/main/docs/discovery.md |
| S15 | The "Human Gateway" draft, in its author's own repository | https://github.com/probita-ai/hatp/pull/32 and https://raw.githubusercontent.com/probita-ai/hatp/main/spec/sep/0000-human-gateway.md |
| S16 | Tools: there should always be a person who can refuse a tool call | https://modelcontextprotocol.io/specification/2026-07-28/server/tools |
| S17 | Tool annotations are hints | https://modelcontextprotocol.io/specification/2026-07-28/schema |
| S18 | Prompts are picked by the person | https://modelcontextprotocol.io/specification/2026-07-28/server/prompts |
| S19 | SEP-2848, out-of-band approval for tool calls, a draft | https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2848 |
| S20 | Issue 3270, "governed workflow execution contract", closed on 31 October 2026 | https://github.com/modelcontextprotocol/modelcontextprotocol/issues/3270 |
| S21 | The list of SEPs. None that is final or accepted is about flows, state machines or steps | https://modelcontextprotocol.io/seps |
| S22 | The Tasks extension, revision 2026-07-28: what starts a task, its statuses, `inputRequests`, `ttlMs`, no `tasks/list`, and who may reach a task | https://modelcontextprotocol.github.io/ext-tasks/specification/2026-07-28/tasks.html |
| S23 | `@modelcontextprotocol/ext-tasks` 0.2.3: for clients, with nothing for a server. Its page on npm and its guide | https://modelcontextprotocol.github.io/ext-tasks/typescript/ |
| S24 | `@modelcontextprotocol/server` 2.5.0, its type files: no code for tasks, and `ServerExtension` for an extension's own methods | `node_modules/@modelcontextprotocol/server/dist` |

Other things a reviewer may name, seen but not used: SEP-2643 (structured denials, draft), SEP-2624 (interceptors, draft), issue 1504 (signed approvals, closed), issue 702 (a file for fixed agent actions, closed), SEP-3570 (move Tasks into the core, draft), SEP-3415 (Events, final). All are in `modelcontextprotocol/modelcontextprotocol` on GitHub.

## This repository

The claims about the engine come from the code on the branch `claude/mcp-flows-spec-9c108d`:

- `docs/flow-file.md`: the file format.
- `src/map.js`: what is checked before a flow loads, and which actions are final.
- `src/engine.js`: runs, steps, the proof (`codeOf`, `pressedBy`), and every check on a call.
- `src/manifest.js`: versions, and the public part.
- `src/mcp.js` and `src/view/page.js`: the tools and the MCP App view.
- `src/extension.js`: the `flows/` methods.
- `src/web.js`: the web page that draws the same step with no model.
- `src/login.js`: sign-in with OAuth.
- Sections 5 and 15 of the handover document.

## Could not be checked

1. **That a client keeps a tool result's `_meta` from the model.** The engine relies on it, and a comment in `src/mcp.js` says the spec does this. No source was found that requires it. Treat it as a habit of clients, not a rule.
2. **The day revision 2026-07-28 came out.** Only its name was found.
3. **"The Extensions Track was added in the 2026-07-28 revision."** This was not confirmed. The type comes from SEP-2133. The 2026-07-28 changelog doesn't name it.
4. **A dated, stable copy of the MCP Apps spec.** Only the draft file was read, and only its first part.
5. **Rules for naming an extension's methods.** None was found. Official extensions use bare names such as `tasks/get`, so the draft uses `flows/…`.
6. **What an extension may and may not change.** No full list was found.
7. **The Events extension.** It exists. It was not read, so the draft doesn't compare it with `starts_on`.
8. **Whether Milroy has a personal domain** to name the extension after.
9. **Whether any client today would let an extension draw its own step.** Not tested.
10. **The "Human Gateway" draft's standing.** It was found only in its author's repository. No pull request or issue for it was found in the MCP organisation. It may have been sent since, or under another name.
