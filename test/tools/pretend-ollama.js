// Ollama's two addresses that src/model.js uses, with a made-up model. `answer` gets the data
// and the whole question, and gives the model's answer: an object, or text as it is.
// `about` is what it says about the model, and null means it doesn't have it.

import { once } from "node:events";
import { createServer } from "node:http";
import { json } from "node:stream/consumers";

export async function pretendOllama({ answer = () => ({}), about = {} } = {}) {
  const asked = [];
  const server = createServer(async (request, response) => {
    const body = await json(request);
    const give = (status, value) => (response.writeHead(status, { "Content-Type": "application/json" }), response.end(JSON.stringify(value)));
    if (request.url === "/api/show") return about ? give(200, { capabilities: ["completion"], ...about }) : give(404, { error: `model '${body.model}' not found` });
    asked.push(body);
    const given = await answer(JSON.parse(body.messages[1].content), body, response);
    if (given === undefined) return; // Never answers.
    give(200, { message: { role: "assistant", content: typeof given === "string" ? given : JSON.stringify(given) }, done: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { address: `http://127.0.0.1:${server.address().port}`, asked, close: () => (server.closeAllConnections(), server.close()) };
}
