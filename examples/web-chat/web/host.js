// Plays the client for one view: the MCP Apps host, in as few lines as possible.
//
// The view is the engine's own page, in a frame that may run its script and nothing else. It
// talks in JSON messages between windows, and this answers them:
//
//   send(message)      posts a message into the frame
//   call(name, input)  asks the server for the view: flows_open or flows_press
//   resize(height)     the view says how tall it is
//   open(url)          the view asks to open a link
//
// The proof for a press is in `_meta` of what `call` gives. It goes from the server into the
// frame, in one line below, and is kept nowhere on this page. What the chat knows of a view is
// what it shows, which `show` passes on.

const VIEW_TOOLS = ["flows_open", "flows_press"];

export function createHost({ send, call, resize, open, theme = "light" }) {
  let ready = false;
  let shown = null;
  const post = (message) => send({ jsonrpc: "2.0", ...message });
  // A view is drawn from what it shows only. It then asks where the run is, and gets its code.
  const draw = () => post({ method: "ui/notifications/tool-result", params: { structuredContent: { view: shown } } });

  return {
    // A view from the chat: the first one, or a newer one after the model proposed something.
    show(view) {
      shown = view;
      if (ready) draw();
    },

    async handle(message) {
      if (message?.jsonrpc !== "2.0" || message.method === undefined) return;
      const { id, method, params } = message;
      if (method === "ui/initialize") {
        // What the view says to the model and in the chat isn't used here: the server tells the
        // model what a press led to. See server/chat.js.
        post({ id, result: { protocolVersion: "2026-01-26", hostInfo: { name: "mcp-flows-web-chat", version: "0.1.0" }, hostCapabilities: {}, hostContext: { theme } } });
      } else if (method === "ui/notifications/initialized") {
        ready = true;
        if (shown) draw();
      } else if (method === "ui/notifications/size-changed") {
        resize(Math.max(0, Number(params?.height) || 0));
      } else if (method === "tools/call") {
        if (!VIEW_TOOLS.includes(params?.name)) return post({ id, error: { code: -32601, message: "A view can't call this." } });
        try {
          // Whole, with the code, and only into the frame.
          post({ id, result: await call(params.name, params.arguments ?? {}) });
        } catch {
          post({ id, error: { code: -32000, message: "The server didn't answer." } });
        }
      } else if (method === "ui/open-link") {
        if (/^https?:\/\//.test(params?.url)) open(params.url);
        post({ id, result: {} });
      } else if (id !== undefined) {
        post({ id, result: {} });
      }
    },
  };
}
