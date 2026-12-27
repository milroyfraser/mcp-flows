// Who may call which tool, and what each reader gets of a result.

import assert from "node:assert/strict";
import { test } from "node:test";
import { mayViewCall, mayModelCall, toolsForModel, viewOf, wordsOf } from "../server/tools.js";

const tool = (name, more = {}) => ({ name, description: `About ${name}.`, inputSchema: { type: "object", properties: {} }, ...more });
const LISTED = [tool("start_refund_request"), tool("flows_runs"), tool("flows_open"), tool("flows_propose"), tool("flows_answer"), tool("flows_press", { _meta: { ui: { visibility: ["app"] } } })];

test("the model gets the flows tools, and never the press", () => {
  const names = toolsForModel(LISTED).map((one) => one.function.name);
  assert.deepEqual(names, ["start_refund_request", "flows_runs", "flows_open", "flows_propose", "flows_answer"]);
});

test("a tool that is only for the view is left out, whatever its name", () => {
  const names = toolsForModel([tool("start_hidden", { _meta: { ui: { visibility: ["app"] } } }), tool("something_else")]).map((one) => one.function.name);
  assert.deepEqual(names, []);
});

test("a tool is passed on in Ollama's shape", () => {
  assert.deepEqual(toolsForModel([tool("flows_open")]), [{ type: "function", function: { name: "flows_open", description: "About flows_open.", parameters: { type: "object", properties: {} } } }]);
});

test("the model may not press, and the view may only look and press", () => {
  assert.equal(mayModelCall("flows_press"), false);
  assert.equal(mayModelCall("start_post_publish"), true);
  assert.equal(mayModelCall("flows_propose"), true);
  assert.deepEqual(["flows_open", "flows_press", "flows_propose", "flows_answer", "start_refund_request"].map(mayViewCall), [true, true, false, false, false]);
});

test("the words and the view of a result never hold the code", () => {
  const result = { content: [{ type: "text", text: "Ask for a refund" }], structuredContent: { view: { run: "r1", step: 1 } }, _meta: { "mcp-flows/code": "secret-code" } };
  assert.equal(wordsOf(result), "Ask for a refund");
  assert.deepEqual(viewOf(result), { run: "r1", step: 1 });
  assert.equal(viewOf({ isError: true, structuredContent: { refused: "no_run" } }), null);
});
