# Progress

The steps are the build order in the handover document.

## 28 December 2026: no form in the spec, and `hand_over` is no special name where nobody hands over

- The spec no longer asks a client for a small form. Proposed values are shown as labels and values next to the button, and section 8 says it binds only a client that agreed to the extension.
- Where the level is `ask`, `hand_over` is an action name like any other, and a run that isn't handed over says nothing of it at any door.
- The history keeps why a handover ended: what was forgotten, a step it came back to, or a run that needed a person. Someone who doesn't see what went wrong is still told that their handover is over.
- One more test of the refund example: when the small payment finds the order can't be paid any more, the manager can't approve it either.

## 27 December 2026: the refund example without the mark

- `flows/refund-request` no longer has the mark for handing over, the line only an approval by nobody took, the two rules for it, or the three walks. A small and simple refund still pays by itself, by the flow's own rule.
- The example as it was lives on as `test/fixtures/refund-handover`. The tests of a handover run on that copy, and its walks are walked in the tests.
- The spec says that a door without a chat can decide but not give values, that a server must keep a history and shows it in its own way, and that fetching a history is left out.

## 27 December 2026: handing over is out of the proposal

**Decided by the owner.** The engine keeps it as an experiment, and nothing in its behaviour changed. The default level is still `ask`.

- `spec/flows.md` now has one behaviour: a step that waits for a person asks one. The levels, the `hand_over` action, `handedOver` and "What a handover covers" are gone from it. "Left out on purpose" says why.
- The guide and `docs/flow-file.md` keep it in one marked place each: "An experiment in this engine, not part of the proposal".
- A step from the extension only has `handedOver` on a run that was handed over.
- In the refund example, a small and simple refund is paid by the flow's own rule (`isSmallAndSimple`, a declared limit). That never needed a handover.

## 27 December 2026: a run that needs a person is no longer handed over

**Works, with tests**

- A handover ends when the run stops and needs a person. "Try again" never keeps one alive, also when the person who handed over presses it.
- A flow that starts at a marked step no longer says a handover ended on its first move.
- The web history says why a handover ended: what was forgotten, a step it had let pass, or a run that needed a person.
- A start with values on an open run whose time has just passed gives that run back, and says why the values weren't proposed.
- A run that was handed over before the `handed-note` migration loses its first round. That is the safe side, and only the sandbox hands over.

**Written down**

- The spec lists the three endings of a handover, and every refusal of `flows/propose`.
- Left out on purpose: a level with no person at all, and a way to tell a view that it was drawn again from an old result.

## 27 December 2026: who a person is

**Written down, no code change**

- The spec now says who "a person" is: the subject of the access token, as MCP's authorization gives it. It may be a human, a shared account or a program. The extension has no identity of its own.
- A server with no authorization has one person. The engine always asks for a sign-in, so this is only said for other servers.
- One open run for one thing (`unique`) is for each person. A rule across people is left out on purpose, and so is a time limit that forgets.

## 27 December 2026: `flows/propose`, the seventh method

**Works, with tests**

- A client that speaks the extension can propose values at any step, not only at the start. `flows/propose` takes `run`, `step`, `action` and `data`, and gives the step with the draft.
- It is the engine call the tool `flows_propose` makes, so both refuse the same input with the same reason and the same words. It needs no proof and writes no line in the history.

## 27 December 2026: what a handover covers, as one rule

**Works, with tests**

- The rule is written down in the spec: a handover lets a marked step pass without the person only for a request they could see when they gave it, or changed themselves, or for the first round when none was there yet.
- Once a run has been at a marked step, it can only be handed over at a marked step that waits for that person. Before, any step that waited for them would do.
- A handover lets each marked step pass once. Back at a marked step, it is over, with or without `forgets` on the way. The person's own press that leads straight there is the exception.
- The line of the history where a run was handed over is kept on the run, so a flow's own action named `hand_over` can't be taken for it.
- A start with values: the model is no longer told that a choice needs what was just proposed. Someone who can't make the first choice gets no `propose`. `flows/start` gives `why`. A bad value is refused on an open run as on a new one, and a run that has left its first step says so in one sentence.

## 27 December 2026: a line names its permission

**Works, with tests**

- On a line in `flow.json`, `who` is now `permission`, and only a person's line has it. A line with no `action` is the engine's own, so `"who": "system"` is gone.
- The check refuses a line that still has `who`, and says what the key is now. An action without a permission and a permission without an action are refused too.
- The public part of a flow gives `permission` on a person's line and no such key on the others. Before, every line had `who`.
- The five examples, the fixture and the docs are in the new form.
- A flow published in the old form is refused when the live server starts, with `published_outdated`. A published copy must stay what was tested, so nothing rewrites it.

## 27 December 2026: a start may carry the first step's values

**Works, with tests**

- A flow that starts at a step that waits for a person takes the values of that step's choices with its start: `propose` on the start tool, by the choice's name, and `propose: { action, data }` on `flows/start`. The run starts and keeps the proposal in one go, so one sentence gives one view. Nothing is chosen.
- The values are checked by the same code as `flows_propose`. A value that is refused starts no run.
- A start about something that has an open run gives that run, with the values proposed on it where that step still stands.
- The refund example has it. The other four examples start at a tool's step, and their start tools are as they were.
- The web chat example's prompt and its first test use the one call.

## 27 December 2026: what the second review found

**Works, with tests**

- A handover also ends when a line forgets a marked step the run has been at since the handover. So one given before the first request has one round, and a request that is sent again waits for a person.
- Only the person a run waits for can hand it over, once the run has been at a marked step. Before that, someone with a part in the run still can.
- The web history names a step that waits for nobody by its title.
- What a run is about has the same label before and after the first choice. Someone who made a choice reads it only as it was when they chose.

## 27 December 2026: three things from a test with two people

**Works, with tests**

- The lists of runs say what a run is about, where its flow has `unique`: "Ask for a refund, order 1004". It is in `flows_runs`, in `flows/runs/list` as `about`, and on the web page. The person who started the run reads it, the person it waits for, and anyone who made a choice at a step of theirs.
- The model is told that a view is the answer, also to "what is happening?": one line on where the run stands and what the person can do next, and no value the view shows.
- Someone who made a choice at a step of theirs keeps the history they saw then, with what went in and out, up to that choice. Lines after it stay without details.

## 27 December 2026: what the review of going back found

**Works, with tests**

- A handover ends when the run takes a line that forgets the step the run was at when it was handed over. Before, a manager could hand over a large request, send it back, and a small new request then paid by itself. The history says that the handover ended, and the run can be handed over again.
- The history of a move names the steps it forgot, and the web page says it in words. `forgets` belongs to lines only: a time limit can't forget.
- The check for `forgets` follows the lines. A forgotten step counts as a sure place again once the run has passed it. Before, it never did.
- Someone a waiting step isn't for gets the flow's title where the step's title was, from the server itself: in the step, in both lists of runs and in the web page's history.
- The model is told "can take" for a field that may be left out and has no value, not "already has". A step says which fields have a value as `has` on each action.
- A choice named `constructor` gets its own words.

## 27 December 2026: going back, and four wordings from a real AI client

**Works, with tests**

- The refund example shows a run going back. The approver gets **Send back**, with a note that may be left out. The person who asked gets their step again, with the note and what they asked before, and sends it again.
- New in the flow file: `forgets` on a line. It names the steps whose results are dropped when a run takes the line, so a second round doesn't read the first. In the refund example, a request that is sent again drops the approver's note and changes, and what the small payment found.
- A view that is with someone else has the flow's title as its heading, not the step's question. The words for the model and the lists of runs say the same.
- A choice lists only the fields that are still missing. A step says them as `needs` on each action. A field the step already shows isn't asked for again.
- The server's web page tells its view that it has no chat, and the view then doesn't say "Tell the assistant".
- The history names a choice by the words on its button: "Ask for this refund", not "send".

**Not tried yet:** in a real AI client, and in a browser.

**Left open**

- A request that was sent back can't be sent again unchanged without a proposal: a press only sends what was proposed. In a chat, "send it again" is enough for the assistant to propose it.

## 27 December 2026: a view, not a card

Decided on 27 December 2026: a card is called a view, as in MCP Apps. Two names for one thing confuse. The entries below use the new word, also where they are older. It is a breaking change to format 0.1, which is still a draft.

**Works, with tests**

- The word is view everywhere. In `flow.json` a state's key is `view`, and a flow's `index.js` exports `views`. The page is `src/view/`, the MCP resource is `ui://mcp-flows/view.html`, and the refusals are `needs_view` and `outdated_view`.
- In a sandbox, a database from before keeps its runs and their history. A press that was written as `card` is now `view`, and the key that signs the codes is kept.
- A view is the view of one step of one run, in one of five states: checking, yours, with someone else, moved, finished. See [How a view works](guide/13-how-a-view-works.md#the-five-states-of-a-view).
- One rule keeps a view fresh: a finished view never checks. Any other view checks once when it comes into view, and after a refused press.
- A view leaves checking only when the server gave a step it could read. Found in a real AI client: an old chat was opened again, the run had finished, and a button was on, because the answer to the check couldn't be read.
- A view follows its run only through the person's own press on it. A view the run went on without becomes moved, and stays moved until its host gives it a newer step. The server's own web page does that, because there is nobody to ask for the run there.
- A view looks again at a working run only when it follows that run. A look that fails is tried again, three times at most. It stops after ten minutes, and doesn't look from a background tab.

**Not tried yet:** in a real AI client, and in a browser. The tests run the view's script against a stand-in for a page.

**Left open**

- A flow file from before has `card` and `cards`, so it doesn't load. In a sandbox, rename the two keys. A live data folder can't be carried over: a copy that was published in the old form stops the start with `published_outdated`, and the same version can't be published again. Set the data folder aside and start fresh. See [Data from before views](guide/13-how-a-view-works.md#data-from-before-views).
- An AI client that kept the old resource address `ui://mcp-flows/card.html` has to list the tools again.

## 27 December 2026: permissions, not roles

A decision from Milroy: a flow names permissions, shaped like OAuth scopes, so they line up with OAuth and with the scope of an MCP or API token. How a person comes to hold one is the server's own business. It is a breaking change to format 0.1, which is still a draft.

**Works, with tests**

- A permission is named `thing:action`, such as `refunds:approve`. `starts`, `owner`, a line's `who` and a tool's `examplesOwner` hold permissions.
- `permissions` in `flow.json` says each one in plain words. The check refuses a flow that uses one without its words, or that describes one nothing uses.
- A person reads the words, not the name: "Waits for someone who may approve a refund." A step carries both, as `waits_for` and `waits_for_words`.
- Users hold permissions: `npm run user -- add ana refunds:request`, and `npm run user -- permissions ana refunds:approve`. A bare word such as `editor` is refused.
- A token's scopes are the permissions its person holds, and the server lists every permission its flows name as `scopes_supported`.
- The five example flows, the quickstart and the tests use permissions. A database from before gets its columns renamed and keeps its rows.

**Not built**

- A client can't ask for a token with fewer scopes than its person holds.
- A database from before still holds the old role names for each user. A user with `all` works as before. Give the others their permissions again with `npm run user -- permissions`.
- A flow that was published before has no `permissions`, so it doesn't load. Publish it again.

## 27 December 2026: one open run for one thing

Found in the first try in a real AI client: asking for the same refund in a second chat made a second run.

**Works, with tests**

- `unique` in `flow.json` names what a run is about. The same person then has one open run for it.
- A second start gives the open run back. A value that arrives at a later step is checked when it is proposed and when it is pressed, and the open run is named.
- The refund and the sign-up examples use it.
- Also from that try: a part of what a choice needs is kept, and the step tells the model how each value is written.

- The refund example takes the order at the start, so "a refund for order 1004" opens the run that is there.
- From the second try: a view's buttons are off until it has asked where the run is, and a press is said in the chat so the assistant answers.

**Tried in a real AI client:** a second ask found the open run, and the press sent the request to the manager. Not tried there yet: the order at the start, and the two view changes.

**Left open:** it counts for one person. Whether it should count across people is not decided.

## 27 December 2026: views with nothing to type in

A rule from Milroy: no forms. A flow lives in a chat, so the values a choice needs come from the chat, and the view shows labels and values to confirm.

**Works, with tests**

- `flows_propose`: the AI client passes on the values the person gave for one choice. It moves nothing. The server checks them and keeps them with the run, for that step only.
- The step carries them as `draft`. The view shows them under the name of the choice, and the person's press sends exactly those.
- The view has no boxes and no edit mode. A button whose choice needs values is off until they are proposed, and the view says what it needs.
- Tiles and chips stay where one choice is the only way on.

**Looked at in a browser** (`npm run preview`, with `say(...)` playing the assistant): the first step of the refund, before and after a proposal.

**Not tried yet:** in a real AI client.

**Left open**

- The web page has no chat, so there a person can only press buttons that ask for nothing. A web example with a chat comes next.
- The extension has no method of its own for proposing. It is a tool for now.

## 22 December 2026: step 9, login over MCP

Steps 6 and 7 still wait for Milroy's check of the examples, so this one came first.

**Works, with tests**

- One list of users and roles, in SQLite, for both doors. `npm run user` adds a user, changes roles, makes a new key and stops a user. A change counts at once.
- A person proves who they are with a sign-in key that is shown once. Only its hash is kept, and the same goes for every token.
- Over MCP it's OAuth, the standard way: the client registers itself, the person gives their key on a page of ours, and each call then carries a token that says who they are. We are our own small authorization server (`src/login.js`): the code grant with PKCE, and refresh tokens that change at every use. The MCP library does the part that checks a call's token.
- The web page asks for the same key and keeps a session in a cookie. A request that changes something from another site's page isn't taken.
- The secrets in the two addresses are gone. The MCP address is `/mcp` and the web page is `/flows`.
- A first start makes `operator`, with every role, and prints its key once, so `npm start` can still be used at once.
- The role rules were there already. Now a run's history names the real person, and a person can only start and press what their roles allow.

**Tried by hand, in a browser, on this computer**

- Signing in on the web page with a wrong key and with the right one, and signing out.
- The page an AI client sends a person to, and the way back to the client with the code.

**Tried by hand, with a real AI client, on 25 December**

- Claude Code in the Claude desktop app, through the tunnel's `https` address: it found the sign-in, Milroy gave the key on the page, and a call after that (`flows_runs`) was answered as `operator`.
- The desktop app refused to open the sign-in page at `http://localhost`. It wants `https`.

**Not tried yet**

- Claude (the chat app) as a connector, and Claude Code in a terminal with `http://localhost`.
- A run with a view, started by a signed-in client.

**Open**

- The two Claude connectors that were made on 20 and 22 December have the old addresses with a secret, and those are gone. They need to be added again with the new address, and the program needs `FLOWS_ADDRESS` set to the tunnel's address.
- The old files `secret` and `web-secret` in `data/` aren't used any more and can be deleted.
- A client can only register itself. The newer way, where a client's ID is an address that we fetch, isn't built, because it makes this program fetch addresses a stranger chose.
- A client's own address must be `https`, or on this computer. An app that uses its own kind of address, such as `cursor://`, can't sign in yet.
- There's no limit on how often a key can be guessed. A key has 256 random bits, so guessing can't work, but nothing slows it down either.
- A person sees the runs they started and the runs that wait for one of their roles, on the web page and over MCP. While a run waits for someone else, they see that it waits and for which role, and nothing from the step. A flow's owner role also watches that flow's other runs. Someone who pressed on a run and didn't start it loses sight of it once it has left them.
- Any AI client can register itself, so someone could send a person a sign-in link for a client of their own. The page names the client and where it goes back to, and that is the only guard.
- A refresh token that was used already is refused, but its use ends nothing else. So a stolen one that is used first keeps working, until the person gets a new key.
- On `localhost`, a browser sends the session cookie to every port of this computer, because cookies don't know ports. Behind `https` with a name of its own, that isn't so.
- Event runs go on as `event:<connection>`, with no role, as before.

## 22 December 2026: the view in Claude, and real posting

**Seen in Claude, with the sandbox behind a tunnel** (20 December)

- The view of example E is drawn in the chat, and its Publish button reaches the server. The history says the press came from the view.
- The model didn't get the view's code. Asked to publish by itself, it couldn't. Claude's own check stopped that before it reached our server, so our refusal wasn't what acted there. The tests cover it.

**Works, with tests**

- `FLOWS_ENVIRONMENT=live npm start` runs what `npm run go-live` published, and nothing else.
- Live has only the real services whose settings are there (`connections/live.js`). For now that's the blog on GitHub.
- A flow that needs a service live doesn't have can't be published, so it can never stop live from starting.
- Live refuses `FLOWS_LONGEST_WAIT`, which would cut real time limits short, and a blog token with a character a token can't have.
- Live has the web page too.

**Done for real, once** (22 December)

- Milroy pressed Publish on the live view in Claude, and the post is on the real blog. That ran the code from before the three fixes above. The fixes have tests, and weren't tried by hand.

**Open**

- Live has no events yet, because no real service sends any.
- Flows can't take a post back. That's done in the blog's repository.
- The web page doesn't say that it's live. Only the start does.

## 20 December 2026: step 8, the web page and the runs screen

Steps 6 and 7 wait for Milroy's check of the examples, so this one came first.

**Works, with tests**

- A web page from the same program and port (`src/web.js`, `src/web/`). `npm start` prints its address.
- The runs screen: the newest 100 runs, and for each run its view and every step of its history.
- A person can start a flow there, and press every button, also the ones that can't be undone.
- The view is the same page an AI client shows (`src/view/`), in a frame. The web page plays the client for it, so the view is written once.
- A run that moves somewhere else, by a time limit, an event or an AI client, shows within five seconds.

**Looked at in a browser, with the sandbox** (`npm start`): starting and publishing a post, the list, a run that an event started, a run cancelled from outside the page, dark, and a phone's width.

**Choices**

- The web page has a secret of its own in its address (`FLOWS_WEB_SECRET`). The page gets each view's code, so whoever has only the MCP address, such as an AI client, can't read a code there.
- The page may only run its own script and the view's (a content security policy), and the view's frame can't reach into the page.
- The history calls a press on the web page "on the view", the same as in an AI client. It doesn't say which door.
- A start form is drawn by the view, as a view with one button.
- One operator sees every run, until there's a login (step 9).

**Open**

- An amount in a start form is always in euro. No example needs one yet.
- The list has no search and no filter.
- The page asks the server every five seconds. That's enough for one person, and not for many.
- A link on a view opens in a new tab. That hasn't been tried, and a browser may stop it.
- Nothing tests the page's own script. It was only looked at in a browser.
- The examples screen (step 5) isn't built. The ladder and versions screens come with steps 6 and 7.

## 16 December 2026: step 5, prompt tools, with examples C and D

**Works, with tests**

- Prompt tools run (`src/model.js`): one short question to a model on this computer, through Ollama. An answer that doesn't fit sends the run to a person. The history names the model and the cost.
- Examples and scoring (`src/score.js`, `npm run score`): the same or not the same, with a list of the wrong ones.
- A prompt tool can't be published before its owner's role has checked every example, it has a `passMark`, and its model reaches it.
- An answer that a person corrects on a view is kept as a likely new example, for the owner to confirm or drop. There's no screen for it yet.
- Example C, ask for a refund (`flows/refund-request`). Under 50 euro with a simple reason is paid at once. The rest goes to a manager.
- Example D, sort a new lead (`flows/new-lead`). An event starts it, and a hot lead gives sales a task. `npm run fake-lead` plays the website.

**Measured on the Mac, on made-up examples that no person has checked yet**

| Model | Reason for a refund (22) | New lead (21) |
| --- | --- | --- |
| `gemma4:12b`, used in both | 20 | 21 |
| `bonsai-2:27b` | 21 | 21 |
| `llama3.2` | 13 | 7 |
| `qwen2.5:1.5b` | 11 | 11 |

`gemma4:12b` is about five times faster than `bonsai-2:27b`. Both its mistakes send the refund to the manager. The same author wrote the prompts and the examples, so this is only a first look.

**Choices**

- A prompt tool can only give fixed sets, true or false, and numbers.
- Every model runs on this computer for now, also for tools marked `anywhere`.
- A refund request starts at a view, so an AI client can't send one by itself.
- Earlier refunds of an order count towards the 50 euro limit.
- The limit is looked at once more right before a small refund is paid. Looking and paying are one step for each order, kept by the payments connection (`inTurn`), so requests that come in together can't pass the limit, in any version of the flow. When it no longer fits, the manager decides, with what was found at that moment.
- A refund whose time ran out while it waited for its turn isn't paid afterwards.
- A wrong signature and an unknown connection get the same answer at `/events/<connection>`. Each connection's refused events are logged once a minute at most, with how many were left out.
- An example the owner has decided about isn't changed by a later correction on the view.

**Open**

- Confirmed examples stay in the database, and `npm run score` doesn't read them yet.
- Without Ollama a refund request waits in `needs_person`, and the manager can't take it over.
- The fake payments connection keeps the turns inside this one program. A real payment service needs its own way to do `inTurn`.
- Who checked an example is only a claim in a file until there's a login.

**Needed from Milroy:** check the examples in `flows/refund-request/examples.json` and `flows/new-lead/examples.json`, and choose the pass marks.

## 16 December 2026: step 4, events and example B

**Works, with tests**

- An event from an outside system can start a flow (`starts_on`). Events come in at `/events/<connection>`, and the connection checks the signature.
- One event starts at most one run, also when it comes twice at once or the program stops right after taking it.
- Such a run has no person. It's started by `event:payments`, which has no role.
- Example B, follow up a failed payment (`flows/failed-payment`): a reminder, three days of waiting, a check, and a pause if nothing came in. `npm run fake-payment` plays the payment company.

**Choices**

- Only one flow can want each kind of event, and its newest version gets it.
- The sender gets its answer when the run is kept, before any work.
- An event whose data doesn't fit is refused and not remembered, so it can be sent again.

**Open**

- A payment company may send a new event for each failed attempt. Each would start its own run and reminder. This needs an answer before the real Stripe connection.
- Stopping the program while a reminder is being sent hands that run to a person.
- Nothing reopens a paused account yet.
- There's no limit on how many events can come in.

## 16 December 2026: step 3, the sandbox runner and the publish gate

**Works, with tests**

- `npm run check` walks every flow through the sandbox (`src/walk.js`). It fails when a line, a time limit or a tool is never tried. It runs on every push.
- `npm run go-live` publishes a version (`src/publish.js`). It tests a copy of the files and keeps that same copy, so nothing can change between the test and live use.
- A published version can't change. A changed file stops the live engine from starting.

**Choices**

- A flow's walks are written down in `walks.json`, not made up by the runner. They are short, and they say what the flow is meant to do.
- Cancelling and "try again" are part of the engine, so the engine's tests cover them, not the walks.

**Open**

- Nothing runs live yet: there are no real connections.
- The nightly check waits for a real sandbox, such as Stripe's. With the fakes it would find nothing new.

## 16 December 2026: example A, with fake payments and a fake customer list

**Works, with tests**

- Example A, sign up for a plan (`flows/sign-up`): choose a plan, choose extra tokens, check the summary with tax, pay on the payment company's page, and get saved as a customer.
- The total is worked out in whole cents, for every mix of country, plan and tokens.
- "I've paid" only makes the flow go and look. Stopping, or running out of time, closes the payment page first. If the money came in before that, the customer is still saved.
- Two more fakes, `connections/fake-payments.js` and `connections/fake-crm.js`. Nobody can pay on the fake page, so there "I've paid" is enough.

**Looked at in a browser, with the stand-in client** (`npm run preview`, then `?example=sign-up`): the whole way from plan to customer, a missing choice, a change on the summary, a payment that isn't in yet, and the first view on a phone's width in dark.

**Fixed on the view:** with unsaved changes on it, only saving or stopping works now. Before, a press that could be undone went ahead with the old values.

**Choices**

- Prices and tax rates are made up for the example, and sit in the flow's code. What tax a real sale needs depends on more than the country.
- Tax is worked out for each part and then added, so today's total is exactly the two parts that are paid.

**Open**

- Cancelling a run that's stuck in `needs_person` doesn't close its payment page. The format has no way yet to clean up after a cancel.
- The real Stripe and HubSpot connections aren't written.

**Needed from Milroy, for the real connections:** a Stripe sandbox and a HubSpot test account, with their test keys in environment settings.

## 16 December 2026: step 2, with a fake blog

**Works, with tests**

- Example E, publish a post (`flows/publish-post`): check the draft, show it on a view, publish, or mark it as posted by hand.
- A fake blog (`connections/fake-blog.js`) that writes to a local file.
- The MCP server (`src/mcp.js`, `src/http.js`), behind an address with a secret in it. `npm start` runs it.
- One page that draws every view (`src/view/`). It's written by hand and loads nothing from outside.
- A press that can't be undone needs the view's own code. An answer passed on by a model is refused there, and the history says which way each answer came in.

**Looked at in a browser, with a stand-in for the AI client** (`npm run preview`): changing and publishing a post, a draft with mistakes, amounts, light and dark, and a phone's width.

**Not proven yet**

- The view hasn't been opened in Claude. Two things to see there: a button reaches the server, and the model doesn't get the view's code. The spec says the part that holds it isn't meant for the model, but the client decides. **Real posting stays off until this is seen.**

**Choices**

- One new package, `@modelcontextprotocol/server`. The HTTP part and the view's page are our own, to avoid more.
- The blog only, with no second channel. One approval for two channels needs a design first.
- `npm start` refuses anything but the sandbox.
- One operator has every role until there's a login (step 9).

**Written, but not switched on:** `connections/github-blog.js`, which adds a post to the real blog through GitHub. It has only talked to a pretend GitHub.

**Next:** the test in Claude, then real posting to the blog.

**Needed from Milroy**

- A named tunnel with a fixed address, for the test in Claude.
- A GitHub token for the blog's repository only, in an environment setting.

## 16 December 2026: steps 0 and 1

**Works, with tests**

- Flow files load, and the map is checked (`src/map.js`).
- Runs and their history are kept in one SQLite file, and go on after a restart.
- Views, as data and as text. The server checks each press: the role, the step and the data.
- Time limits, a cap on going round, `needs_person` with "try again", and cancelling.
- Two environments. Each has its own connections and its own database file.
- The tests run on every push (`.github/workflows/checks.yml`).

**Choices the handover left open**

- A person's line names the view's `action`. The handover's sketch used a rule for this. An action can be checked without running anything.
- The first line that fits is followed. No line that fits means `needs_person`.
- "Try again" repeats a failed tool only when the owner asks. If the tool had finished but no line fits, a read-only tool is asked again. One that changes something isn't: the run only looks for a way on.
- A view stops working at its time limit, even when the clock hasn't looked yet.
- The person must come right before a tool that can't be undone. One approval for two channels in a row needs a design first.

**Open**

- Nothing checks yet that a view shows every value the next tool will use. That would be a good map check before example A.
- Prompt tools are checked but refuse to run until step 5.
- Publishing, and keeping a published version unchanged, come with step 3.
