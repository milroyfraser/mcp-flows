// Who may call which tool, and what each reader gets of a tool's result.
//
// A result of the engine has three parts: words for the model, the view of the step, and a code
// in `_meta` that proves a press came from the view. The model gets the words. The chat gets
// the words and the view. Only the view's own frame gets the code.

const FOR_MODEL = ["flows_runs", "flows_open", "flows_propose", "flows_answer"];
const FOR_VIEW = ["flows_open", "flows_press"];

// The model starts flows, looks at runs, and passes on what the person said. It never presses.
export const mayModelCall = (name) => name.startsWith("start_") || FOR_MODEL.includes(name);
// The view looks where its run is, and presses.
export const mayViewCall = (name) => FOR_VIEW.includes(name);

// The engine's tools, as Ollama wants them.
export const toolsForModel = (tools) =>
  tools
    .filter(({ name, _meta }) => mayModelCall(name) && _meta?.ui?.visibility?.includes("model") !== false)
    .map(({ name, description, inputSchema }) => ({ type: "function", function: { name, description, parameters: inputSchema } }));

// What the model reads of a result.
export const wordsOf = (result) => (result?.content ?? []).filter(({ type }) => type === "text").map(({ text }) => text).join("\n") || "There was no answer.";

// What the chat draws: the view, and never its code.
export const viewOf = (result) => (result?.isError ? null : (result?.structuredContent?.view ?? null));
