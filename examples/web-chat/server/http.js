// The HTTP side: the built page, and two addresses of its own.
//
//   POST /chat  one turn. The answer streams back as AG-UI events, one JSON object on each line
//   POST /card  a call from a card's frame: flows_open or flows_press
//
// There is no sign-in, so it has to be sure a request comes from its own page on this computer:
//   - The `Host` must be this computer's own name and port. A page of another site that points
//     its own name at 127.0.0.1 (DNS rebinding) sends its own name, and is refused.
//   - A POST must be JSON. A page of another site can't send that without asking first, and
//     nothing here allows it.
// No request may stop the server: everything is inside one try.

import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };
const MOST_BYTES = 100_000;
const MOST_TEXT = 10_000;

// A refusal with its status, for the one place that answers.
const refuse = (status, message) => Object.assign(new Error(message), { status });

// The body as JSON, up to a size.
async function jsonOf(request) {
  let text = "";
  let size = 0;
  // What is over the size is read and dropped, so the sender gets the answer and not a cut line.
  for await (const part of request.setEncoding("utf8")) if ((size += part.length) <= MOST_BYTES) text += part;
  if (size > MOST_BYTES) throw refuse(413, "That's too much.");
  try {
    return JSON.parse(text);
  } catch {
    throw refuse(400, "Send JSON.");
  }
}

// `chat` is from chat.js, `page` is the card's HTML, and `built` is the folder of the built page.
export function createHttp({ chat, page, built, onProblem = () => {} }) {
  const server = createServer(async (request, response) => {
    const give = (status, type, body) => (response.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" }), response.end(body));
    try {
      const { port } = server.address();
      if (![`localhost:${port}`, `127.0.0.1:${port}`].includes(request.headers.host)) throw refuse(403, "This page is only for this computer.");
      // A path such as "//" is no address at all.
      if (!URL.canParse(request.url, "http://localhost")) throw refuse(400, "That's no address.");
      const { pathname } = new URL(request.url, "http://localhost");

      if (request.method === "POST") {
        if (!request.headers["content-type"]?.startsWith("application/json")) throw refuse(415, "Send JSON.");
        if (pathname !== "/chat" && pathname !== "/card") throw refuse(404, "Not found.");
        const body = await jsonOf(request);
        if (body === null || typeof body !== "object") throw refuse(400, "Send JSON.");

        if (pathname === "/card") return give(200, "application/json", JSON.stringify(await chat.fromCard({ threadId: body.threadId, name: String(body.name), input: body.arguments })));

        // Converse sends the new message only. The thread is kept here.
        const said = Array.isArray(body.messages) ? body.messages.findLast((one) => one?.role === "user")?.content : "";
        const stop = new AbortController();
        response.on("close", () => stop.abort());
        response.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" });
        for await (const event of chat.turn({ threadId: body.threadId, text: String(said ?? "").slice(0, MOST_TEXT), signal: stop.signal })) response.write(`${JSON.stringify(event)}\n`);
        return response.end();
      }
      if (request.method !== "GET") throw refuse(405, "Not allowed.");

      // The card's page, for the frame.
      if (pathname === "/card.html") return give(200, "text/plain; charset=utf-8", page);
      const file = normalize(join(built, pathname === "/" ? "index.html" : pathname));
      if (!file.startsWith(built + sep) || !TYPES[extname(file)] || !existsSync(file)) throw refuse(404, "Not found.");
      give(200, TYPES[extname(file)], readFileSync(file));
    } catch (error) {
      if (!error.status) onProblem(error);
      if (response.headersSent) response.end();
      else give(error.status ?? 500, "text/plain; charset=utf-8", error.status ? error.message : "Something went wrong.");
    }
  });
  return server;
}
