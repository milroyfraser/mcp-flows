# How a view works

- [The five states of a view](#the-five-states-of-a-view)
- [When a view checks](#when-a-view-checks)
- [What you write, what they see](#what-you-write-what-they-see)
- [Reading first](#reading-first)
- [Nothing to type in](#nothing-to-type-in)
- [Values come from the chat](#values-come-from-the-chat)
- [When one choice is the only way on](#when-one-choice-is-the-only-way-on)
- [Buttons](#buttons)
- [Choices that can't be undone](#choices-that-cant-be-undone)
- [When a press is refused](#when-a-press-is-refused)
- [After a press](#after-a-press)
- [What a view can't do](#what-a-view-cant-do)
- [Data from before views](#data-from-before-views)

## Introduction

[Asking a person](04-asking-a-person.md) says what you write for a view. This page says what the person then sees, and why. One page, `src/view/page.js`, draws every view. It draws the same view inside an AI client and on the server's own web page.

The view holds no rules. The server says what to show and which buttons there are, and it checks every press again.

MCP Apps calls this a view, so Flows does too. A flow that never asks a person has no views.

## The five states of a view

A view is the view of one step of one run. It is always in one of five states.

| State | It shows | Buttons |
| --- | --- | --- |
| Checking | The step, greyed | Off until the server answers |
| Yours | The step and its choices | On |
| With someone else | The flow's title, and who the run waits for, in the flow's words: "Waiting for someone who may approve a refund." | Only the side choices the person still has, such as **Cancel** |
| Moved | That this step is done, and one line that says where the run is now | None |
| Finished | How the run ended. The word "finished" stands next to the flow's title | None |

**With someone else** shows the flow's title as its heading, such as "Ask for a refund", and not the step's. A step's title is a question to the person the run waits for. Someone else would read "Approve this refund?" as theirs, or as done. The model and the list of runs get the same: "Ask for a refund: waits for someone who may approve a refund." The server itself leaves the step's title out of what it gives such a person, so no client can show it by mistake. The history on the web page does the same: for them, a move to that step reads "Went on to wait for someone who may approve a refund." Someone who made a choice on the run keeps the lines they saw when they chose. See [Who may do what](06-who-may-do-what.md).

**Checking** is where every view starts. What a client gives a view can be old: a client shows it again when someone opens an old chat. So the view asks the server where the run is, and its buttons wait for the answer.

A view leaves checking only when the server gave a step the view could read, or said the run is no longer with this person. When the answer is a refusal, can't be read, or doesn't come, every button stays off, and the view says:

> This view couldn't check where the run is now. Ask the assistant to open it again.

**A run whose server is working** is not a sixth state. The view stays in checking and says "Working on it". It looks again after 2 seconds, then 4, and so on up to 30, until the run stops somewhere.

- The view only waits this way for a run it follows: after the person's own press, or when the server said the run is working at the view's own step. The step where the run stops is then the view's step. A view that was given a working step and finds the run somewhere else is moved.
- One look that fails is tried again. After three in a row, the view says that it couldn't check.
- It doesn't look while it is off the screen, or while the browser's tab is in the background. It looks again when it comes back.
- After ten minutes in all it stops, and says: "The run is still working. Open it again later."

**A view follows its run only through the person's own press on it.** After a press, the view shows where the run stopped: yours again, with someone else, or finished.

**Moved** is for a run that went on without the view: someone else chose, a time limit passed, or the person chose in another view. The facts and the buttons go, and the view says where the run is now.

> This step is done. The run now waits for someone who may pay a refund.

When the run now waits for the same person, the line ends with "Open the run again to go on."

A moved view stays moved until its host gives it a newer step. It never takes one by itself, also when that step is for the same person. Opening the run again is the host's work:

- In an AI client, the person asks the assistant for the run, and gets a new view.
- On the server's own web page there is nobody to ask. So the page gives its view the newer step as soon as the view's check finds one, and the view there always ends on the run's step now.

## When a view checks

There is one rule.

> A finished view never checks. Any other view checks once when it comes into view, and after a refused press.

So a long chat with a hundred views doesn't ask the server a hundred things when it opens. Only the views on the screen ask. A view that is scrolled away and comes back asks once more.

The view uses the browser's `IntersectionObserver` to know that it is on the screen. Where there is none, it checks as soon as the client gives it its step.

A view doesn't keep asking while it is on the screen. The one exception is a run whose server is working, as said above.

## What you write, what they see

This view is from `flows/publish-post`. An editor decides about a draft.

```js
draft: {
  shows: { to_fix: "text?", title: "string", summary: "string", text: "text", link: "string", address: "url?" },
  actions: {
    publish: {},
    save_changes: { title: "string", summary: "string", text: "text", link: "string" },
    posted_by_hand: { posted_at: "url" },
    cancel: {},
  },
  labels: { to_fix: "Fix this first", address: "Goes to", posted_by_hand: "I posted it myself", posted_at: "Where is it?", cancel: "Don't publish" },
  text: ...
},
```

From top to bottom, the editor sees:

| Part | Where it comes from |
| --- | --- |
| The flow's title, small | `title` at the top of `flow.json` |
| The step's title, large | `title` of the state |
| The facts, one under the other | `shows`, in the order you wrote them |
| The buttons, in one row | `actions`, in the order you wrote them |
| A small note under the buttons | Written by the view. See [Choices that can't be undone](#choices-that-cant-be-undone) |

Here the buttons are **Publish**, **Save changes**, **I posted it myself** and **Don't publish**. Two of them ask for something, so they are off at first. The next sections say why.

A view at an `end` state has facts and no buttons. It is [finished](#the-five-states-of-a-view).

## Reading first

A view is for reading and confirming. Each fact is a label with its value under it.

| Type | How it is shown |
| --- | --- |
| `string`, `integer`, `number`, `date`, a list of words | As it is |
| `text` | With its line breaks. Over 300 characters, it gets an area of its own that scrolls |
| `money` | `12.50 EUR` |
| `boolean` | `Yes` or `No` |
| `url` | A link, when it starts with `http://` or `https://`. The client opens it |

A fact with no value is left out, and so is an empty one. So `to_fix: "text?"` takes no room when there is nothing to fix.

Everything from a run is set as text, never as HTML.

While a run is open, someone it doesn't wait for sees no facts. They see who it waits for, in the flow's own words: "Waiting for someone who may publish a post."

## Nothing to type in

A view has no boxes. Not for a first step, not for changing a value, not for a reason.

So a door without a chat can decide, but it can't give values. The engine's own web page is such a door: a manager can approve a refund there, but nobody can fill in a first request. A step that needs values needs a chat.

A form is only a way to get something that is already known, was looked up, or was said by a person. A flow lives in a chat, and there the AI client can take it from what the person said. So the view does one thing: it shows labels and values, and the person confirms them.

## Values come from the chat

Some actions ask for something. In the view above, `save_changes` asks for a title, a summary, a text and a link, and `posted_by_hand` asks where the post is. This is how such a choice is made:

1. The view draws the button, switched off, and says what it needs: `"I posted it myself" needs: Where is it?. Tell the assistant.`
2. The person says it in the chat, in their own words.
3. The AI client passes the values on with the tool `flows_propose`. That chooses nothing. A client that speaks the extension uses the method `flows/propose`, which does the same. Values the person gave before the run was started go with the start tool itself. See [Starting a run](05-running-and-waiting.md#starting-a-run).
4. The view shows the values under the name of the choice: "I posted it myself, with:" and then label and value. The button now works.
5. The person presses it. The press sends exactly the values the view showed.

Changing a fact goes the same way. The person says "make the title shorter: Hello there". The AI client proposes that one value for `save_changes`. A value it leaves out stays as the view shows it, so the view then shows all four, with the new title.

A few things follow from this:

- **The AI can propose, never confirm.** Only a press on the view sends the values. A choice that can't be undone still needs the person's own press, [held or made twice](#choices-that-cant-be-undone).
- **A part is kept.** "A refund for order 1004" gives the order and nothing else. The view shows the order, and says what the choice still needs. The button works once nothing is missing.
- **One proposal at a time.** A new one for the same choice adds to the last. One for another choice takes its place.
- **A value that is proposed as empty is shown as "(empty)".** Nothing is sent that the view didn't show.
- **A choice whose fields may all be left out needs nothing first.** Its button works from the start.
- **Anyone who may make the choice sees the proposal,** not only the person whose chat it came from.
- **A proposal is for one step.** Once the run moves, it is gone.
- **The server checks the values twice:** when they are proposed, and again when they are sent.

A first step that needs values works like any other. This view from `flows/refund-request` shows nothing at first but one button that is off and the line that says what it needs:

```js
request: {
  shows: { sent_back: "string?", order_id: "string?", amount: "money?", reason: "text?" },
  actions: { send: { order_id: "string", amount: "money", reason: "text" } },
  labels: { sent_back: "Sent back", order_id: "Order", amount: "To pay back", reason: "Why, in their own words", send: "Ask for this refund" },
  text: ...
},
```

The model reads `text`, asks the person, and proposes the three values. Then the view shows them.

**Only what is missing is asked for.** A field that the step already shows a value for, under the same name, is not missing: a proposal takes it over. When the order was given at the start, the line is `"Ask for this refund" needs: To pay back, Why, in their own words. Tell the assistant.` When a choice has everything and only changes what is there, the line says so: `"Save the kind" changes: Kind of reason, read by a model. Tell the assistant what to change.` Its button still waits for a proposal, because a press only sends what the view shows under the choice.

**Where there is no chat, the view says so.** The server's own web page has no assistant. There the line is: `"Save the kind" needs values, which come from a chat with an assistant. Open this run there.` A choice whose fields may all be left out still works there.

## When one choice is the only way on

A field whose type is a list of words is a choice. When a view has one action, and that action asks for one such list of ten words at most, the words themselves are pressed:

| Words | Drawn as |
| --- | --- |
| 1 to 4 | Tiles: large buttons in a grid |
| 5 to 10 | Chips: small rounded buttons in a row that wraps |

```js
plan: {
  shows: { prices: "text" },
  actions: { choose: { plan: choice.plan } },
  labels: { prices: "Plans, before tax", choose: "Choose this plan" },
  text: ({ prices }) => `Plans, before tax:\n${prices}`,
},
```

The customer sees the prices and three tiles: Starter, Team and Business. A press on a tile sends it. There is no **Choose this plan** button, so that label isn't on the view.

If the chat already named one, that tile gets a tick. It still has to be pressed.

Picking one of a few things is a press, not typing, so it stays on the view. A longer list, or a choice next to other buttons, comes through the chat like any other value.

## Buttons

Buttons stand in the order of `actions`. The words on them come from `labels`.

**One button is filled in.** It is the one whose values were proposed. If there is none, it is the first one that can't be undone. If there is none, it is the first that asks for nothing, or the only way on. An action named `cancel` is never filled in.

**A person only gets the buttons their permissions let them press.** The others are not drawn.

**A button can be there and not work.** The server tries the rule on a button's line before it shows the view. If the rule says no, the button is drawn and can't be pressed. A note under the buttons says so. This only happens for a button that asks for nothing. A button that asks for something is judged when it is pressed.

The view doesn't say why a button doesn't work. So show the reason as a fact. The draft view does: `publish` has the rule `draftIsReady`, and `to_fix` says what is wrong.

```js
shows: { to_fix: "text?", ... },
labels: { to_fix: "Fix this first", ... },
```

**Buttons you don't write.** The server adds them after yours.

| Button | Who gets it |
| --- | --- |
| **Cancel** | The person who started the run, and the flow's owner, while the run is open. If your view has its own `cancel` action, that one is used and you choose its words |
| **Try again** | The flow's owner, when the run needs a person |
| **Let it run without me** | Only in an experiment of this engine. See [An experiment: handing over](04-asking-a-person.md#an-experiment-handing-over) |

**While a press is on its way,** every button is off, and the view says "Working on it".

## Choices that can't be undone

A button is one that can't be undone when it can lead to a tool with `destructiveHint: true` before another person looks. You don't mark the button. The server works it out from the map. In the draft view it is **Publish**.

**It asks for more than a tap.** The note under the buttons says how:

> "Publish" can't be undone. Press and hold, or press twice.

- **Press and hold.** The button fills while it is held. After 0.6 seconds it counts. Letting go sooner sends nothing. Enter or the space bar, held down, does the same.
- **Press twice.** The first press only makes the button ready. It gets an outline, and the note says: `Press "Publish" again to confirm.` A second press within 5 seconds confirms.

A button doesn't stay ready. It goes back to normal after 5 seconds, when the person moves on to something else, and when they make another button ready. A second press less than 0.6 seconds after the first doesn't count, so a double click is one press.

Here is the reason for both ways. A slip of the finger should do nothing. And not everyone can hold a button: a screen reader, voice control and switch access can only press.

The same goes for a tile or a chip that is pressed to send, and for a button whose values were proposed, when that choice can't be undone. Every other button is a plain tap.

**It only counts from the view.** Each view gets a code for one run, one step and one person. The model never gets it. A press with the code is written in the run's history as `view`. One without it is written as `text`, and for a choice that can't be undone the server refuses it:

> This can't be undone, so it needs a press on the view itself.

If the view didn't get the code, it can't make such a choice either. The button is drawn and can't be pressed. The other buttons still work. The person can open the run on the server's own web page instead.

[Asking a person](04-asking-a-person.md#choices-that-cant-be-undone) has the reason for this rule.

## When a press is refused

A refusal is shown in a red line above the buttons, in the server's words.

A run can move while a view is open. So after every refused press the view [checks](#when-a-view-checks) where the run is, and its buttons are off until the answer is there.

- When the run is still at this step, the view is yours again, and the refusal stays in its red line.
- When the run went on, the view is moved. A press on a view from an earlier step is refused with "This view is from an earlier step. Open the run again.", and one after the time limit with "The time for this view has passed."
- When this person has no part in the run any more, the view is moved too: "This step is done. The run has moved on, and it's no longer with you."
- When the answer to the press didn't come back, the view says so, and checks the same way.

## After a press

After a press that worked, the view shows where the run stopped. It also does two things, when the client allows them:

- It tells the model what happened, in words. The code is never part of that.
- It says in the chat what the person did: `I pressed "Approve" on the view.` So the assistant answers at once, and the chat keeps a line of what was pressed. A client may ask the person before it lets a view say something.

## What a view can't do

- **No looks.** No colours, pictures, columns or order of your own. Facts go one under the other, as written in `shows`. The view takes the client's colours and fonts when the client gives them.
- **Nothing to type in.** Values come from the chat.
- **No say in how a choice is drawn.** The number of words decides. Four words are always tiles.
- **One word from a list.** A person can't pick two.
- **No other time to hold or wait.** It is 0.6 seconds and 5 seconds on every view.
- **No "why" on a button that doesn't work.** Show the reason as a fact.
- **No rules of its own.** A view that is wrong, or made by someone else, can't do more than the server allows.

## Data from before views

A view used to be called a card. A flow file with `card` or `cards` is refused, and so is a flow that was published in that form. A published copy can't be edited, and the same version can't be published again. So there is no way to carry a live data folder over: set it aside and start fresh.

A sandbox has no published copies. Rename the two keys in your flow files, and its database keeps its runs and their history.
