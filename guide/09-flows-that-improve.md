# Flows that improve

- [The idea](#the-idea)
- [The rule](#the-rule)
- [Why the rule matters](#why-the-rule-matters)
- [What is there today](#what-is-there-today)

## Introduction

**Not built yet.** The idea is that a flow gets better as it runs. This page says how that is meant to work, and the one rule that keeps it honest.

## The idea

Some steps in a flow are prompts: a small model reads a text and gives one of a few fixed answers. Each such step has examples with the right answer, and a pass mark.

The loop would go like this:

1. A person changes a model's answer on a view. That is a sign the prompt was wrong.
2. The case becomes a new example, once the owner of the examples confirms it.
3. An improver proposes a change to the prompt.
4. The changed prompt must pass all the examples, old and new, in the sandbox.
5. A person says yes before it goes live.
6. Every version can be taken back.

The improver would itself be a flow, so the same loop could test and improve it.

## The rule

From the design document:

- The loop may change prompts. It may **never** change examples, tests, rules, labels or permissions.
- It never sees the hidden examples.

A hidden example is one the improver isn't shown. A prompt can't be fitted to an example it has never seen.

## Why the rule matters

The part that learns can't mark its own homework.

If the loop could change the examples or the tests, the easy way to "improve" would be to make the tests easier. If it could change rules, labels or permissions, it could give itself more to do. So it may only change the words of a prompt, and people keep the measure.

> **Warning**
> Don't call a flow "self-improving" until there is a real case with its numbers: one flow that got better or cheaper.

## What is there today

The loop and the improver are not built. Some of what they would stand on is:

- Every run keeps a history of who did what.
- A changed answer on a view is kept as a possible example, for the owner to confirm or drop.
- An example can be marked `"hidden": true`.
- `npm run score` asks the model about every example and says how many are right.
- A flow with a prompt isn't published unless its score reaches the pass mark.
