# How a card works

- [What you write, what they see](#what-you-write-what-they-see)
- [Reading first](#reading-first)
- [Nothing to type in](#nothing-to-type-in)
- [Values come from the chat](#values-come-from-the-chat)
- [When one choice is the only way on](#when-one-choice-is-the-only-way-on)
- [Buttons](#buttons)
- [Choices that can't be undone](#choices-that-cant-be-undone)
- [When a press is refused](#when-a-press-is-refused)
- [What a card can't do](#what-a-card-cant-do)

## Introduction

[Asking a person](04-asking-a-person.md) says what you write for a card. This page says what the person then sees, and why. One page, `src/card/page.js`, draws every card. It draws the same card inside an AI client and on the server's own web page.

The card holds no rules. The server says what to show and which buttons there are, and it checks every press again.

## What you write, what they see

This card is from `flows/publish-post`. An editor decides about a draft.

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
| A small note under the buttons | Written by the card. See [Choices that can't be undone](#choices-that-cant-be-undone) |

Here the buttons are **Publish**, **Save changes**, **I posted it myself** and **Don't publish**. Two of them ask for something, so they are off at first. The next sections say why.

A card at an `end` state has facts and no buttons. The word "finished" stands next to the flow's title.

## Reading first

A card is for reading and confirming. Each fact is a label with its value under it.

| Type | How it is shown |
| --- | --- |
| `string`, `integer`, `number`, `date`, a list of words | As it is |
| `text` | With its line breaks. Over 300 characters, it gets an area of its own that scrolls |
| `money` | `12.50 EUR` |
| `boolean` | `Yes` or `No` |
| `url` | A link, when it starts with `http://` or `https://`. The client opens it |

A fact with no value is left out, and so is an empty one. So `to_fix: "text?"` takes no room when there is nothing to fix.

Everything from a run is set as text, never as HTML.

While a run is open, someone it doesn't wait for sees no facts. They see who it waits for: "Waiting for editor."

## Nothing to type in

A card has no boxes. Not for a first step, not for changing a value, not for a reason.

A form is only a way to get something that is already known, was looked up, or was said by a person. A flow lives in a chat, and there the AI client can take it from what the person said. So the card does one thing: it shows labels and values, and the person confirms them.

## Values come from the chat

Some actions ask for something. In the card above, `save_changes` asks for a title, a summary, a text and a link, and `posted_by_hand` asks where the post is. This is how such a choice is made:

1. The card draws the button, switched off, and says what it needs: `"I posted it myself" needs: Where is it?. Tell the assistant.`
2. The person says it in the chat, in their own words.
3. The AI client passes the values on with the tool `flows_propose`. That chooses nothing.
4. The card shows the values under the name of the choice: "I posted it myself, with:" and then label and value. The button now works.
5. The person presses it. The press sends exactly the values the card showed.

Changing a fact goes the same way. The person says "make the title shorter: Hello there". The AI client proposes that one value for `save_changes`. A value it leaves out stays as the card shows it, so the card then shows all four, with the new title.

A few things follow from this:

- **The AI can propose, never confirm.** Only a press on the card sends the values. A choice that can't be undone still needs the person's own press, [held or made twice](#choices-that-cant-be-undone).
- **A part is kept.** "A refund for order 1004" gives the order and nothing else. The card shows the order, and says what the choice still needs. The button works once nothing is missing.
- **One proposal at a time.** A new one for the same choice adds to the last. One for another choice takes its place.
- **A value that is proposed as empty is shown as "(empty)".** Nothing is sent that the card didn't show.
- **A choice whose fields may all be left out needs nothing first.** Its button works from the start.
- **Anyone who may make the choice sees the proposal,** not only the person whose chat it came from.
- **A proposal is for one step.** Once the run moves, it is gone.
- **The server checks the values twice:** when they are proposed, and again when they are sent.

A first step that needs values works like any other. This card from `flows/refund-request` shows nothing at first but one button that is off and the line that says what it needs:

```js
request: {
  shows: {},
  actions: { send: { order_id: "string", amount: "money", reason: "text" } },
  labels: { order_id: "Order", reason: "Why, in their own words", send: "Ask for this refund" },
  text: () => "Which order, how much should be paid back, and why?",
},
```

The model reads `text`, asks the person, and proposes the three values. Then the card shows them.

## When one choice is the only way on

A field whose type is a list of words is a choice. When a card has one action, and that action asks for one such list of ten words at most, the words themselves are pressed:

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

The customer sees the prices and three tiles: Starter, Team and Business. A press on a tile sends it. There is no **Choose this plan** button, so that label isn't on the card.

If the chat already named one, that tile gets a tick. It still has to be pressed.

Picking one of a few things is a press, not typing, so it stays on the card. A longer list, or a choice next to other buttons, comes through the chat like any other value.

## Buttons

Buttons stand in the order of `actions`. The words on them come from `labels`.

**One button is filled in.** It is the one whose values were proposed. If there is none, it is the first one that can't be undone. If there is none, it is the first that asks for nothing, or the only way on. An action named `cancel` is never filled in.

**A person only gets the buttons their permissions let them press.** The others are not drawn.

**A button can be there and not work.** The server tries the rule on a button's line before it shows the card. If the rule says no, the button is drawn and can't be pressed. A note under the buttons says so. This only happens for a button that asks for nothing. A button that asks for something is judged when it is pressed.

The card doesn't say why a button doesn't work. So show the reason as a fact. The draft card does: `publish` has the rule `draftIsReady`, and `to_fix` says what is wrong.

```js
shows: { to_fix: "text?", ... },
labels: { to_fix: "Fix this first", ... },
```

**Buttons you don't write.** The server adds them after yours.

| Button | Who gets it |
| --- | --- |
| **Cancel** | The person who started the run, and the flow's owner, while the run is open. If your card has its own `cancel` action, that one is used and you choose its words |
| **Try again** | The flow's owner, when the run needs a person |
| **Let it run without me** | See [Handing over](04-asking-a-person.md#handing-over) |

**While a press is on its way,** every button is off, and the card says "Working on it".

## Choices that can't be undone

A button is one that can't be undone when it can lead to a tool with `destructiveHint: true` before another person looks. You don't mark the button. The server works it out from the map. In the draft card it is **Publish**.

**It asks for more than a tap.** The note under the buttons says how:

> "Publish" can't be undone. Press and hold, or press twice.

- **Press and hold.** The button fills while it is held. After 0.6 seconds it counts. Letting go sooner sends nothing. Enter or the space bar, held down, does the same.
- **Press twice.** The first press only makes the button ready. It gets an outline, and the note says: `Press "Publish" again to confirm.` A second press within 5 seconds confirms.

A button doesn't stay ready. It goes back to normal after 5 seconds, when the person moves on to something else, and when they make another button ready. A second press less than 0.6 seconds after the first doesn't count, so a double click is one press.

Here is the reason for both ways. A slip of the finger should do nothing. And not everyone can hold a button: a screen reader, voice control and switch access can only press.

The same goes for a tile or a chip that is pressed to send, and for a button whose values were proposed, when that choice can't be undone. Every other button is a plain tap.

**It only counts from the card.** Each card gets a code for one run, one step and one person. The model never gets it. A press with the code is written in the run's history as `card`. One without it is written as `text`, and for a choice that can't be undone the server refuses it:

> This can't be undone, so it needs a press on the card itself.

If the card didn't get the code, it can't make such a choice either. The button is drawn and can't be pressed. The other buttons still work. The person can open the run on the server's own web page instead.

[Asking a person](04-asking-a-person.md#choices-that-cant-be-undone) has the reason for this rule.

## When a press is refused

A refusal is shown in a red line above the buttons, in the server's words.

A card can be old. A client shows it again when someone opens an old chat, and a run can move while a card is open. So:

- Every card asks the server where the run is, as soon as it opens, and draws that. Until the answer is there, its buttons are off. When no answer comes, they stay off, and the card says: "This card couldn't check where the run is now. Ask the assistant to open it again."
- A press on a card from an earlier step is refused: "This card is from an earlier step. Open the run again." The card then gets the run's step now.
- A press after the time limit is refused: "The time for this card has passed."
- When the run has gone on to someone else, the facts and buttons go: "This run has moved on. It's no longer with you."

After a press that worked, the card does two things, when the client allows them:

- It tells the model what happened, in words. The code is never part of that.
- It says in the chat what the person did: `I pressed "Approve" on the card.` So the assistant answers at once, and the chat keeps a line of what was pressed. A client may ask the person before it lets a card say something.

## What a card can't do

- **No looks.** No colours, pictures, columns or order of your own. Facts go one under the other, as written in `shows`. The card takes the client's colours and fonts when the client gives them.
- **Nothing to type in.** Values come from the chat.
- **No say in how a choice is drawn.** The number of words decides. Four words are always tiles.
- **One word from a list.** A person can't pick two.
- **No other time to hold or wait.** It is 0.6 seconds and 5 seconds on every card.
- **No "why" on a button that doesn't work.** Show the reason as a fact.
- **No rules of its own.** A card that is wrong, or made by someone else, can't do more than the server allows.
