# Flows

Flows an AI follows, step by step. A step can stop for a person where the flow says so. Tested like software, run on low-cost AI models.

**It isn't ready to use yet.** The engine works and is tested. An AI client can reach it over MCP, and a person can use it in a browser. Most of it only runs in the sandbox so far, with made-up connections. One example can run live: publishing a post to a blog. [PROGRESS.md](PROGRESS.md) says what works and what's next.

![An AI client follows a flow over MCP, and a person decides at a card](docs/images/mcp-flows.svg)

[The guide](guide/README.md) explains flows in thirteen short pages. [The spec](spec/README.md) is a first draft that proposes flows as an extension of MCP.

## The idea

- A flow is a fixed map of states, and lines between them. It doesn't change while it runs.
- Code does the exact work: sums, permissions, payments. A prompt may only read and sort, and answers with a value of a fixed shape.
- When a person must decide, the run waits at a card. No AI is awake while it waits.
- Nothing that can't be undone happens without a person right before it, or a limit the file declares.
- A tool that fails is never repeated by itself. The run goes to a person.

[docs/quickstart.md](docs/quickstart.md) makes a first flow in five minutes, and [docs/flow-file.md](docs/flow-file.md) describes the flow file.

## Use made-up data only

**The database isn't encrypted.** Anyone who can read the SQLite file can read every run in it. Until that's solved, don't put real customer data in it.

## Try the sandbox

You need Node 24 or newer.

```bash
npm ci
```

```bash
npm start
```

It prints two addresses: an MCP address for an AI client, and a web page for your browser. The web page lists the runs, and shows each one's card and history. A card has nothing to type in: the values a step needs come from the chat in your AI client, and you confirm them on the card. So start the flows from an AI client. The web page has no chat yet. [examples/web-chat](examples/web-chat/README.md) is a web page that has one, with a model on your own computer.

The first start also makes a user called `operator`, with every permission, and prints its sign-in key once. You sign in with that key at both addresses: on the web page, and in the browser page your AI client opens when you add the MCP address to it. **Keep the key to yourself:** whoever has it can do what you can. See [Who may sign in](#who-may-sign-in) for more people, or for a new key.

There are five example flows, all with made-up services that only write to files in `data/sandbox`. Nothing leaves your computer.

- `flows/publish-post` publishes a post on a fake blog.
- `flows/sign-up` signs a customer up for a plan, with a fake payment.
- `flows/failed-payment` follows up a failed payment. An event starts it, not a person.
- `flows/refund-request` pays back a fake order, such as 1004. A model reads the reason, so it needs [Ollama](https://ollama.com) with the model `gemma4:12b`. Without it, the run waits for a person.
- `flows/new-lead` sorts a new lead with the same model. An event starts it: `npm run fake-lead`.

To try the failed payment, start with short waits, so three days become ten seconds. It makes the time for cards just as short.

```bash
FLOWS_LONGEST_WAIT=10s npm start
```

Then let a payment fail, in another terminal:

```bash
npm run fake-payment
```

The reminder is in `data/sandbox/fake-mail.jsonl`. Within a minute the account is paused, in `data/sandbox/fake-payments.jsonl`. To pay before that, use the payment's name that was printed:

```bash
npm run fake-payment -- paid <payment>
```

To see a card in your browser without an AI client, run this and open http://localhost:8164, or add `?example=sign-up` or `?example=refund-request`. It uses a pretend model.

```bash
npm run preview
```

## Run it live

Live runs only published flows, with real services. For now there is one real service: a blog whose posts are files in a GitHub repository.

Publish the flow first. This tests a copy of it in the sandbox and keeps that copy:

```bash
npm run go-live -- flows/publish-post
```

Then start it with the blog's settings. The token needs "Contents: read and write" on the blog's repository and nothing else. Keep it in an environment setting, never in a file here.

```bash
FLOWS_ENVIRONMENT=live FLOWS_BLOG_REPOSITORY=you/blog FLOWS_BLOG_SITE=https://blog.example.com npm start
```

Live has its own list of users, so its first start makes its own `operator` and prints that key once. A post that is published there is public, and can't be taken back by Flows.

## Who may sign in

There is one list of users and their permissions, in the database. A permission is named like an OAuth scope, such as `refunds:approve`. A flow's map says which permission starts it and which one each button needs, and a person can only do what their permissions allow. The history of a run names who did each step.

```bash
npm run user -- add ana posts:write posts:publish
```

That prints Ana's sign-in key, once. Only a hash of it is kept. The other commands:

- `npm run user -- list` shows everyone and their permissions.
- `npm run user -- permissions ana posts:publish` gives Ana other permissions. `all` is every permission.
- `npm run user -- key ana` makes a new key. The old one stops working, and so does everything that was signed in with it.
- `npm run user -- stop ana` ends everything of Ana's at once. A new key lets her in again.

A change counts at once, also while Flows runs. For live, put `FLOWS_ENVIRONMENT=live` in front.

An AI client signs a person in with OAuth, the standard way for MCP: it registers itself, sends the person to a page of Flows where they give their key, and gets a token that says who they are. Flows is its own small authorization server for this, so no other service is needed.

When people reach it at another address than `http://localhost:8170`, such as through a tunnel, say so at the start. It has to be `https`:

```bash
FLOWS_ADDRESS=https://flows.example.com npm start
```

## Work on it

The tests need no network.

```bash
npm test
```

This walks every example flow through the sandbox, and plays the people in it.

```bash
npm run check
```

To see how well the models do on their examples, with Ollama running:

```bash
npm run score
```

Node 24 may print that its built-in SQLite is experimental. That's expected.

## Licence

Apache 2.0. See [LICENSE](LICENSE).
