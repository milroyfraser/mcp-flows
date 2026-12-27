# Sharing a flow

- [A flow is a folder](#a-flow-is-a-folder)
- [The fingerprint](#the-fingerprint)
- [Sharing with others](#sharing-with-others)
- [A sketch: a server for a Laravel app](#a-sketch-a-server-for-a-laravel-app)

## Introduction

A flow is a folder of files, so it can be passed on like a template. Someone works out a good way to do a job once, tests it, and others use the same steps. Publishing on your own computer is built. Sharing with other people isn't.

## A flow is a folder

A folder holds everything a flow needs: the map, the code and the walks. Publishing refuses a folder whose code uses a file from outside it, other than parts of Node. So a published flow stands on its own.

```bash
npm run go-live -- flows/publish-post
```

## The fingerprint

Publishing copies the folder, tests the copy, and keeps a fingerprint of it. A fingerprint is one short text worked out from every file's path and contents (a SHA-256 checksum). If one byte of one file changes, the fingerprint changes.

What the build does with it:

- The copy that was tested is the copy that runs live.
- If the files change while they are tested, nothing is published.
- Publishing the same version again with other files is refused. They need a new version number.
- When live starts, each published folder is checked against its fingerprint. If one doesn't match, live doesn't start.

> **Note**
> A fingerprint proves one thing: these are the same files that were tested. It doesn't prove that the files are safe.

## Sharing with others

**Not built yet:**

- sharing a flow in public,
- a place to find shared flows,
- checking someone else's fingerprint when you take their flow.

> **Warning**
> A flow folder holds code, in `index.js`. Taking a stranger's flow means running their code on your computer, with your connections. A matching fingerprint only says that you got the files they meant to give you.

To use a shared flow with confidence, you would need three more things:

1. **Who published it.** A name you can check, tied to the fingerprint.
2. **Their tests, run again on your side.** The walks come in the folder. They should pass in your sandbox before anything runs for real.
3. **What it may call, shown before you accept.** Every tool, every connection, and every tool that can't be undone.

None of these is built.

## A sketch: a server for a Laravel app

**Not built yet.** This is only a sketch of a flow file that could be shared. It makes a Linux server, installs what a Laravel app needs, and puts the app on it. A person confirms once, after seeing the price.

```json
{
  "format": "0.1",
  "flow": "server.laravel",
  "version": "0.1.0",
  "title": "Set up a server for a Laravel app",
  "description": "Makes a Linux server, installs what a Laravel app needs, and puts the app on it.",
  "input": { "name": "string", "size": ["small", "medium", "large"], "repository": "url" },
  "permissions": { "servers:create": "make a server" },
  "starts": ["servers:create"],
  "owner": "servers:create",
  "start": "price",
  "states": {
    "price": { "type": "work", "title": "Look up the price", "tool": "server.price", "takes": { "size": "input.size" } },
    "confirm": {
      "type": "wait",
      "title": "Make this server?",
      "view": "plan",
      "takes": { "name": "input.name", "size": "input.size", "monthly": "price.monthly" },
      "time_limit": "1d",
      "on_timeout": "stopped"
    },
    "create": { "type": "work", "title": "Make the server", "tool": "server.create", "takes": { "name": "input.name", "size": "input.size" } },
    "install": { "type": "work", "title": "Install PHP, a web server and a database", "tool": "server.install", "takes": { "server": "create.server" } },
    "deploy": { "type": "work", "title": "Put the app on it", "tool": "app.deploy", "takes": { "server": "create.server", "repository": "input.repository" } },
    "done": { "type": "end", "title": "The app is up" },
    "stopped": { "type": "end", "title": "No server was made" }
  },
  "lines": [
    { "from": "price", "to": "confirm", "who": "system", "rule": "always" },
    { "from": "confirm", "to": "create", "who": "servers:create", "action": "go" },
    { "from": "confirm", "to": "stopped", "who": "servers:create", "action": "stop" },
    { "from": "create", "to": "install", "who": "system", "rule": "always" },
    { "from": "install", "to": "deploy", "who": "system", "rule": "always" },
    { "from": "deploy", "to": "done", "who": "system", "rule": "always" }
  ]
}
```

The map passes the loader's checks. Its tools and its view don't exist.
