# Introduction

- [What a flow is](#what-a-flow-is)
- [A small picture](#a-small-picture)
- [Fixed map, dynamic path](#fixed-map-dynamic-path)
- [When to use one](#when-to-use-one)

## Introduction

Flows an AI follows, step by step. A step can stop for a person where the flow says so. Tested like software, run on low-cost AI models.

## What a flow is

A flow is a fixed map of steps that an AI client follows. A step can stop for a person where the flow says so. Technically it is a state machine, drawn as a graph.

The flow says exactly where a person is needed. Everything else runs at machine speed. Code does the exact work, such as sums and payments. A person decides on a card, which is a small screen with the facts and a few buttons. The AI client starts the flow and explains what is on the card. It doesn't choose the path.

A flow may have no person in it at all. Then it runs from start to end by itself, and only stops for a person when something goes wrong.

## A small picture

This flow asks for a day off. A weekend needs no asking. Any other day waits for a manager.

```mermaid
graph LR
  check_day[Check the day] -->|weekend| approved([The day is free])
  check_day -->|any other day| review{{Manager decides}}
  review -->|approve| approved
  review -->|refuse| refused([Not this day])
```

The boxes are steps. The arrows are the only ways a run can go. A run is one trip through the flow.

## Fixed map, dynamic path

Isn't a fixed map too rigid? No. Each run takes its own path. It can branch, loop, and go back a step, such as the manager correcting a value in the refund example. Rules, data and people's choices decide the way.

But every path is drawn ahead of time, and the tests walk every line. Nobody, and no AI, adds a step while a run is going. To change the map, you publish a new version, which is tested first.

## When to use one

Use a flow when:

- you know the steps before you start, and
- some of them need a person's yes, or
- something in it can't be undone, such as paying money or sending a message.

Don't use a flow for open work, such as "look into this and tell me what you find". There the model should choose its own steps. Plain tools are the right thing for that.

Two more things follow from a flow being fixed and tested. It can be [shared like a template](08-sharing-a-flow.md). And it can [get better as it runs](09-flows-that-improve.md). Neither is fully built yet.

> **Note**
> A flow isn't only for work. Locking the doors at sunset is a flow. So is a customer signing up for a plan. [Examples](10-examples.md) has four.
