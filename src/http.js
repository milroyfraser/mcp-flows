// One port, plain HTTP, meant to sit behind a tunnel or a web server that adds HTTPS.
//
//   /mcp                 the MCP address. Each request carries a token that says who it's from
//   /flows               the web page, for whoever is signed in. See web.js
//   /oauth, /.well-known how a person signs in. See login.js
//   /events/<connection> events from outside systems. There the signature is the key, and
//                        the connection checks it
//   /up                  says that the program runs

import { createServer } from "node:http";
import { Readable } from "node:stream";
import { Refusal } from "./refusal.js";

const MOST = 1_000_000;

async function bodyOf(request) {
  const parts = [];
  let size = 0;
  for await (const part of request) {
    size += part.length;
    if (size > MOST) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

// `login` says who a request is from (login.js). Without it there's no MCP address and no web
// page, only events.
export function createHttp({ mcp, engine, web, login, onProblem = () => {}, now = Date.now }) {
  // A stranger can send as much as they like, so each connection's refused events are told at
  // most once a minute, with how many were left out since.
  const told = new Map();
  function tellNowAndThen(connection, message) {
    const held = told.get(connection) ?? { until: 0, left: 0 };
    told.set(connection, held);
    if (now() < held.until) return void (held.left += 1);
    onProblem(held.left ? `${message} ${held.left} more were refused since the last line.` : message);
    Object.assign(held, { until: now() + 60_000, left: 0 });
  }

  async function hear(connection, request, plain) {
    const body = await bodyOf(request);
    if (body === null) return plain(413, "Too large");
    let run;
    try {
      run = await engine.receive({ connection, headers: request.headers, body });
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      // No connection and a wrong signature look the same, so a stranger learns nothing from it.
      const stranger = error.status === 404 || error.status === 400;
      // The reason is for whoever runs this, not for whoever sent it.
      if (error.status === 400) tellNowAndThen(connection, error.message);
      else if (!stranger) onProblem(error.message);
      return stranger ? plain(404, "Not found") : plain(error.status, "Refused");
    }
    // The run is kept by now, so the sender doesn't have to wait for the work.
    plain(200, "ok");
    if (run) engine.goOn(run).catch(onProblem);
  }

  const headersOf = (request) => new Headers(Object.entries(request.headers).flatMap(([name, value]) => [value].flat().map((one) => [name, one])));
  // A web answer, sent on. One that streams goes on until its end.
  function pass(result, response, more = {}) {
    // A cookie is taken apart from the rest, which would put two of them into one.
    const cookies = result.headers.getSetCookie();
    const { "set-cookie": _, ...headers } = { ...Object.fromEntries(result.headers), ...more };
    response.writeHead(result.status, cookies.length ? { ...headers, "Set-Cookie": cookies } : headers);
    if (!result.body) return response.end();
    Readable.fromWeb(result.body).on("error", () => response.destroy()).pipe(response);
  }

  async function show(path, user, request, response, plain) {
    if (!["GET", "POST"].includes(request.method)) return plain(405, "Not allowed");
    const body = request.method === "POST" ? await bodyOf(request) : undefined;
    if (body === null) return plain(413, "Too large");
    const { status, type, text, policy } = await web({ method: request.method, path, body: body?.toString("utf8"), user });
    response.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", ...(policy ? { "Content-Security-Policy": policy } : {}) });
    response.end(text);
  }

  return createServer(async (request, response) => {
    const plain = (status, text) => {
      response.writeHead(status, { "Content-Type": "text/plain", Connection: "close" });
      response.end(text);
    };
    try {
      const { pathname: path, search } = new URL(request.url, "http://localhost");
      if (path === "/up") return plain(200, "ok");
      const connection = /^\/events\/([a-z][a-z0-9_]*)$/.exec(path)?.[1];
      if (engine && connection && request.method === "POST") return await hear(connection, request, plain);
      if (!login) return plain(404, "Not found");
      // A web request can't have these methods.
      if (["TRACE", "TRACK", "CONNECT"].includes(request.method)) return plain(405, "Not allowed");

      const address = `${login.address}${path}${search}`;
      const headers = headersOf(request);
      const bare = new Request(address, { method: request.method === "GET" ? "GET" : "POST", headers });
      const signIn = ["/flows/sign-in", "/flows/sign-out"].includes(path);
      if (web && !signIn && (path === "/flows" || path.startsWith("/flows/"))) {
        const user = login.session(bare);
        if (user) return await show(path.slice("/flows".length), user, request, response, plain);
        if (request.method === "GET" && ["/flows", "/flows/"].includes(path)) return pass(new Response(null, { status: 303, headers: { Location: "/flows/sign-in" } }), response);
        const elsewhere = login.elsewhere(bare);
        response.writeHead(elsewhere ? 403 : 401, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        return response.end(JSON.stringify(elsewhere ? { refused: "other_address", message: `Nothing was done, because this page isn't open at the address Flows was started with. Open it at ${login.address}/flows.` } : { refused: "signed_out", message: "You're not signed in here any more. Open the page again to sign in." }));
      }

      // An AI client may be a page in a browser. The token is what counts at the MCP address,
      // and no cookie does, so a page of any site may call it and read the answer.
      const open = { "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id" };
      if (path === "/mcp" && request.method === "OPTIONS") return pass(new Response(null, { status: 204, headers: { ...open, "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS" } }), response);
      // Who it's from is settled before anything of it is read.
      const who = path === "/mcp" && (await login.gate(bare));
      if (who instanceof Response) return pass(who, response, open);
      const hasBody = !["GET", "HEAD"].includes(request.method);
      const body = hasBody ? await bodyOf(request) : undefined;
      if (body === null) return plain(413, "Too large");
      const gone = new AbortController();
      response.on("close", () => gone.abort());
      const whole = new Request(address, { method: request.method, headers, body, signal: gone.signal });
      const result = who ? await mcp.fetch(whole, { authInfo: who }) : await login.fetch(whole);
      if (!result) return plain(404, "Not found");
      pass(result, response, who ? { "Cache-Control": "no-store", ...open } : {});
    } catch (error) {
      onProblem(error);
      if (response.headersSent) response.destroy();
      else plain(500, "Something went wrong.");
    }
  });
}
