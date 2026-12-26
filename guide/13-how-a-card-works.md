# How a card works

- [What you write, what they see](#what-you-write-what-they-see)
- [Reading first](#reading-first)
- [Changing what the card shows](#changing-what-the-card-shows)
- [Buttons that ask for something](#buttons-that-ask-for-something)
- [A list of words](#a-list-of-words)
- [The other boxes](#the-other-boxes)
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

Here the buttons are **Publish**, **Edit**, **I posted it myself** and **Don't publish**. The next sections say why.

A card at an `end` state has facts and no buttons. The word "finished" stands next to the flow's title.

## Reading first

A card opens for reading. Each fact is a label with its value under it. No box is on the card yet.

| Type | How it is shown |
| --- | --- |
| `string`, `integer`, `number`, `date`, a list of words | As it is |
| `text` | With its line breaks. Over 300 characters, it gets a box of its own that scrolls |
| `money` | `12.50 EUR` |
| `boolean` | `Yes` or `No` |
| `url` | A link, when it starts with `http://` or `https://`. The client opens it |

A fact with no value is left out, and so is an empty one. So `to_fix: "text?"` takes no room when there is nothing to fix. It gets its box when the person edits.

Everything from a run is set as text, never as HTML.

While a run is open, someone it doesn't wait for sees no facts. They see who it waits for: "Waiting for editor."

## Changing what the card shows

When every field of one action is also in `shows`, that action changes facts in place. In the card above it is `save_changes`: `title`, `summary`, `text` and `link` are all in `shows`.

The card doesn't draw that action as its own button. It draws **Edit**. A press on **Edit** changes the card:

- The four facts become boxes, with their values in them. The other facts stay as they were.
- The only buttons are **Save changes** and **Don't change**.
- **Save changes** can't be pressed until something is changed.
- **Don't change** drops what was typed and goes back to reading.

The other buttons are gone while the person edits. Here is the reason. A press sends what was saved, not what is in the boxes. If **Publish** worked next to a changed box, the person would publish a text they can no longer see.

A card has one such action at most: the first in `actions` that fits. A fact with no value yet counts as well: it takes no room while the person reads, and gets an empty box when they edit.

## Buttons that ask for something

An action whose fields are not in `shows` keeps its boxes away until they are needed. In the card above, `posted_by_hand` asks for `posted_at`, which isn't in `shows`.

A press on **I posted it myself** sends nothing. It opens a panel under the buttons, with one box, "Where is it?", and the same button again. That second button sends. A press on the first button again closes the panel.

There is one exception. When such an action is the only way on, its boxes are on the card from the start. An action named `cancel` doesn't count as a way on, and neither does the action behind **Edit**. This card from `flows/refund-request` is all boxes and one button:

```js
request: {
  shows: {},
  actions: { send: { order_id: "string", amount: "money", reason: "text" } },
  labels: { order_id: "Order", reason: "Why, in their own words", send: "Ask for this refund" },
  text: () => "Which order, how much should be paid back, and why?",
},
```

## A list of words

A field whose type is a list of words is a choice. How it is drawn depends on how many words there are.

| Words | Drawn as |
| --- | --- |
| 1 to 4 | Tiles: large boxes in a grid. The chosen one gets a tick |
| 5 to 10 | Chips: small rounded labels in a row that wraps. The chosen one is filled in |
| 11 or more | A drop-down that starts at "Choose" |

In `flows/sign-up`, a plan is one of three words, and a country is one of five:

```js
const customer = { name: "string", email: "string", country: COUNTRIES };
const choice = { plan: Object.keys(PLANS), tokens: Object.keys(TOKENS) };
```

So when the customer edits their order, the plan is three tiles and the country is five chips.

Tiles and chips are radio buttons underneath. The keyboard and a screen reader work as usual.

**When one choice is the only way on, the choice itself is pressed.** This card has one action, and that action asks for one list of ten words at most:

```js
plan: {
  shows: { prices: "text" },
  actions: { choose: { plan: choice.plan } },
  labels: { prices: "Plans, before tax", choose: "Choose this plan" },
  text: ({ prices }) => `Plans, before tax:\n${prices}`,
},
```

The customer sees the prices and three tiles: Starter, Team and Business. A press on a tile sends it. There is no **Choose this plan** button, so that label isn't on the card. With eleven words or more, the card shows a drop-down and the button.

## The other boxes

| Type | Box |
| --- | --- |
| `string` | One line, 500 characters at most |
| `text` | Several lines, 50,000 characters at most |
| `integer`, `number` | One line |
| `money` | One line for the amount. The currency is in the label: "Amount (EUR)" |
| `boolean` | A checkbox |
| `date` | The browser's date box |
| `url` | One line |

A money box takes `12.50` or `12,50`. It keeps the currency the value had. A new amount is in the currency the card already shows, and in EUR on a card that shows none. To name another one, write its code after the amount: `12.50 USD`. Three letters that aren't a currency's code are refused.

The card checks two things before it sends, and says what is wrong in a red line above the buttons:

- A field with no `?` is empty: "Order: fill this in." For a list of words: "choose one".
- A number isn't a number: "Amount: write a number, such as 12.50."

The server checks every value again.

## Buttons

Buttons stand in the order of `actions`. The words on them come from `labels`.

**One button is filled in.** It is the first one that can't be undone. If there is none, it is the first that asks for nothing, or the only way on. An action named `cancel` is never filled in.

**A person only gets the buttons their role may press.** The others are not drawn.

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

**While a press is on its way,** every button and box is off, and the card says "Working on it".

## Choices that can't be undone

A button is one that can't be undone when it can lead to a tool with `destructiveHint: true` before another person looks. You don't mark the button. The server works it out from the map. In the draft card it is **Publish**.

**It asks for more than a tap.** The note under the buttons says how:

> "Publish" can't be undone. Press and hold, or press twice.

- **Press and hold.** The button fills while it is held. After 0.6 seconds it counts. Letting go sooner sends nothing. Enter or the space bar, held down, does the same.
- **Press twice.** The first press only makes the button ready. It gets an outline, and the note says: `Press "Publish" again to confirm.` A second press within 5 seconds confirms.

A button doesn't stay ready. It goes back to normal after 5 seconds, when the person moves on to something else, and when they make another button ready. A second press less than 0.6 seconds after the first doesn't count, so a double click is one press.

Here is the reason for both ways. A slip of the finger should do nothing. And not everyone can hold a button: a screen reader, voice control and switch access can only press.

The same goes for a tile or a chip that is pressed to send, and for the button in a panel, when that choice can't be undone. Every other button is a plain tap.

**It only counts from the card.** Each card gets a code for one run, one step and one person. The model never gets it. A press with the code is written in the run's history as `card`. One without it is written as `text`, and for a choice that can't be undone the server refuses it:

> This can't be undone, so it needs a press on the card itself.

If the card didn't get the code, it can't make such a choice either. The button is drawn and can't be pressed. The other buttons still work. The person can open the run on the server's own web page instead.

[Asking a person](04-asking-a-person.md#choices-that-cant-be-undone) has the reason for this rule.

## When a press is refused

A refusal is shown in a red line above the buttons, in the server's words.

A card can be old. A client shows it again when someone opens an old chat, and a run can move while a card is open. So:

- Every card asks the server where the run is, as soon as it opens, and draws that.
- A press on a card from an earlier step is refused: "This card is from an earlier step. Open the run again." The card then gets the run's step now.
- A press after the time limit is refused: "The time for this card has passed."
- When the run has gone on to someone else, the facts and buttons go: "This run has moved on. It's no longer with you."

After a press that worked, the card tells the model what happened, in words, when the client allows it. The code is never part of that.

## What a card can't do

- **No looks.** No colours, pictures, columns or order of your own. Facts go one under the other, as written in `shows`. The card takes the client's colours and fonts when the client gives them.
- **No say in how a choice is drawn.** The number of words decides. Four words are always tiles.
- **One word from a list.** A person can't pick two.
- **No other time to hold or wait.** It is 0.6 seconds and 5 seconds on every card.
- **No "why" on a button that doesn't work.** Show the reason as a fact.
- **No more than one action that changes facts in place.**
- **No rules of its own.** A card that is wrong, or made by someone else, can't do more than the server allows.
