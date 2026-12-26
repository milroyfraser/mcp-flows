// A web page with a chat that runs flows:  npm start
//
//   CHAT_MODEL    the Ollama model that talks and calls the tools, gemma4:12b by default
//   FLOWS_OLLAMA  where Ollama is on this computer, http://127.0.0.1:11434 by default
//   PORT          8171
//
// There is no sign-in: it listens on this computer only, for one made-up person.
// server/http.js has the addresses, and says how it keeps other pages out.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { createChat } from "./server/chat.js";
import { createFlows } from "./server/flows.js";
import { createHttp } from "./server/http.js";
import { ollama } from "./server/ollama.js";

const address = process.env.FLOWS_OLLAMA ?? "http://127.0.0.1:11434";
const name = process.env.CHAT_MODEL ?? "gemma4:12b";
const built = join(import.meta.dirname, "dist");

const onProblem = (problem) => console.error(new Date().toISOString(), problem);
const flows = await createFlows({ ollama: address, onProblem });
const chat = createChat({ flows, model: ollama({ address, name }), onProblem });
const server = createHttp({ chat, page: flows.page, built, onProblem });

server.listen(Number(process.env.PORT ?? 8171), "127.0.0.1", () => {
  if (!existsSync(join(built, "index.html"))) console.log("The page isn't built yet. Run: npm run build");
  console.log(`Chat: http://localhost:${server.address().port}`);
  console.log(`Model: ${name}, through Ollama at ${address}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => (flows.close(), server.close(() => process.exit(0)), server.closeAllConnections()));
