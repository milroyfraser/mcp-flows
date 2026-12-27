# Your first flow in five minutes

You'll make a small flow: someone asks for a day off, code checks the day, and a manager decides on a card. You need Node 24 or newer.

## 1. Get the code

```bash
git clone https://github.com/milroyfraser/mcp-flows.git
```

```bash
cd mcp-flows && npm ci
```

## 2. Draw the map

Make a folder `flows/day-off`, with this in `flow.json`. It holds the states, the lines between them, and the permission each move needs. `permissions` says each one in plain words, for the people who read a card. There's no code in it.

```json flow.json
{
  "format": "0.1",
  "flow": "day.off",
  "version": "1.0.0",
  "title": "Ask for a day off",
  "description": "Asks a manager for a day off. Weekends need no asking.",
  "input": { "name": "string", "day": "date", "reason": "text?" },
  "permissions": { "days_off:request": "ask for a day off", "days_off:approve": "say yes or no to a day off" },
  "starts": ["days_off:request"],
  "owner": "days_off:approve",
  "start": "check_day",
  "states": {
    "check_day": { "type": "work", "title": "Check the day", "tool": "day.check", "takes": { "day": "input.day" } },
    "review": {
      "type": "wait",
      "title": "Can they have this day off?",
      "card": "request",
      "takes": { "name": "input.name", "day": "input.day", "weekday": "check_day.weekday", "reason": "input.reason" },
      "time_limit": "3d"
    },
    "approved": { "type": "end", "title": "The day is free" },
    "refused": { "type": "end", "title": "Not this day" }
  },
  "lines": [
    { "from": "check_day", "to": "approved", "who": "system", "rule": "isWeekend" },
    { "from": "check_day", "to": "review", "who": "system", "rule": "always" },
    { "from": "review", "to": "approved", "who": "days_off:approve", "action": "approve" },
    { "from": "review", "to": "refused", "who": "days_off:approve", "action": "refuse" }
  ]
}
```

## 3. Write the code it names

This goes in `index.js`, next to it: one tool, one rule and one card.

```js index.js
export const tools = {
  "day.check": {
    description: "Says which day of the week a date is.",
    labels: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    deterministic: true,
    input: { day: "date" },
    output: { weekday: "string", weekend: "boolean" },
    run({ input }) {
      const day = new Date(input.day);
      return { weekday: day.toLocaleDateString("en", { weekday: "long", timeZone: "UTC" }), weekend: [0, 6].includes(day.getUTCDay()) };
    },
  },
};

export const rules = {
  isWeekend: ({ check_day }) => check_day.weekend,
};

export const cards = {
  request: {
    shows: { name: "string", day: "date", weekday: "string", reason: "text?" },
    actions: { approve: {}, refuse: { why: "text" } },
    text: ({ name, day, weekday, reason }) => [`${name} asks for ${weekday} ${day} off.`, reason].filter(Boolean).join("\n"),
  },
};
```

## 4. Say how it should go

`walks.json` holds ways through the map. Together they must take every line.

```json walks.json
[
  { "name": "A weekend needs no asking", "input": { "name": "Ana", "day": "2027-01-02" }, "steps": [], "ends": "approved" },
  { "name": "The manager says yes", "input": { "name": "Ana", "day": "2027-01-04" }, "steps": [{ "action": "approve" }], "ends": "approved" },
  { "name": "The manager says no", "input": { "name": "Ana", "day": "2027-01-04" }, "steps": [{ "action": "refuse", "data": { "why": "It's the big launch." } }], "ends": "refused" }
]
```

Now check it. Nothing is asked of you: the walks play both people.

```bash
npm run check -- flows/day-off
```

Take one walk out and run it again, and it says which line nobody took.

## 5. Use it

```bash
npm start
```

It prints an MCP address. The first time, it also makes a user called `operator`, with every permission, and prints its sign-in key once. Keep that key to yourself. With Claude Code, in another terminal:

```bash
claude mcp add --transport http mcp-flows http://localhost:8170/mcp
```

In Claude Code, type `/mcp`, choose `mcp-flows` and sign in. A browser page opens and asks for the key. The Claude desktop app won't open a sign-in page that isn't `https`, so there the program needs an `https` address (a tunnel, say) and `FLOWS_ADDRESS` set to it. If the key is gone, this makes a new one:

```bash
npm run user -- key operator
```

Then ask Claude: "I'm Ana. Ask for 4 January 2027 off, I'm moving house." The run stops and waits for the manager, which is also you for now. Say yes or no, or leave it: no AI is awake while it waits.

## What to read next

- [The flow file](flow-file.md) has every part of the format.
- `flows/sign-up` has tax, a payment and a customer list, all made up.
