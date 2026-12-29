// The page: a chat from Laravel Converse, and the engine's view inside it.
//
// Converse holds the messages and the composer. This file gives it a connection to /chat, and
// draws each part of a message. A `data-view` part is drawn as the view of that run.

import { Chat, renderStreamingMarkdown, toolTitle } from "@laravel/converse-react";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { createHost } from "./host.js";
import "./page.css";

const json = (body, signal) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });

// One turn. The server streams AG-UI events, one JSON object on each line, and Converse folds
// them into the answer. It's over when the stream ends.
async function connection({ body, signal, onEvent }) {
  const response = await fetch("/chat", json(body, signal));
  if (!response.ok) throw new Error("The server didn't answer.");
  let rest = "";
  for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + part).split("\n");
    rest = lines.pop();
    for (const line of lines.filter(Boolean)) onEvent(JSON.parse(line));
  }
}

// The view's page is the same for every view, so it's fetched once.
let page = null;
const viewPage = () => (page ??= fetch("/view.html").then((response) => response.text()));

// The view of a run, in a frame that may run its script and nothing else.
function View({ view, threadId, onPress }) {
  const frame = useRef(null);
  const host = useRef(null);
  const thread = useRef(threadId);
  thread.current = threadId;
  const pressed = useRef(onPress);
  pressed.current = onPress;
  const [html, setHtml] = useState(null);
  const [height, setHeight] = useState(0);

  useEffect(() => {
    host.current = createHost({
      send: (message) => frame.current?.contentWindow?.postMessage(message, "*"),
      call: async (name, input) => {
        const result = await (await fetch("/view", json({ threadId: thread.current, name, arguments: input }))).json();
        // A press that worked moves the run, so what the model said under the view is out of date.
        if (name === "flows_press" && !result?.isError) pressed.current?.();
        return result;
      },
      resize: setHeight,
      open: (url) => window.open(url, "_blank", "noopener,noreferrer"),
      theme: window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
    });
    const listen = ({ data, source }) => frame.current && source === frame.current.contentWindow && host.current.handle(data);
    window.addEventListener("message", listen);
    viewPage().then(setHtml);
    return () => window.removeEventListener("message", listen);
  }, []);

  // The view changes when the model proposes values. A view that moved by a press already knows.
  const key = JSON.stringify(view);
  useEffect(() => host.current.show(view), [key]);

  return html ? <iframe ref={frame} className="view" title={`View: ${view.title}`} sandbox="allow-scripts" srcDoc={html} style={{ height }} /> : null;
}

function Part({ part, live, threadId, old, onPress }) {
  if (part.type === "text" && old) return null;
  if (part.type === "text") return <div className="text" dangerouslySetInnerHTML={{ __html: renderStreamingMarkdown(part.text) }} />;
  if (part.type === "dynamic-tool") {
    const state = { running: "…", complete: "done", error: "refused" }[part.state] ?? part.state;
    return (
      <p className={`tool ${part.state}`}>
        {toolTitle(part.toolName)}: {state}
        {part.errorText ? `. ${part.errorText}` : ""}
      </p>
    );
  }
  if (part.type === "data-view") return live ? <View view={part.data.view} threadId={threadId} onPress={onPress} /> : <p className="tool">The view of this run is further down.</p>;
  return null;
}

const EXAMPLE = "Refund order 1004: 129 euro. It arrived broken.";

function App() {
  // Messages whose view took a press. The words under such a view told the person what to press.
  const [pressed, setPressed] = useState(() => new Set());
  return (
    <Chat chat={{ endpoint: "/chat" }} connection={connection}>
      {({ messages, threadId, streaming, error, composer, isAwaitingNextPart, cancel }) => {
        // A run has one view that works: the newest. An older one of the same run only says so.
        const newest = new Map();
        for (const message of messages) message.parts.forEach((part, index) => part.type === "data-view" && newest.set(part.data.view.run, `${message.key}:${index}`));
        return (
          <>
            <header>
              <h1>Flows</h1>
              <p>A chat that runs flows. You say what you need, a view shows it, and you confirm on the view.</p>
            </header>
            <section className="transcript" ref={composer.container} aria-live="polite">
              {!messages.length && (
                <p className="empty">
                  Try: <button type="button" onClick={() => composer.setDraft(EXAMPLE)}>{EXAMPLE}</button>
                </p>
              )}
              {messages.map((message) => (
                <article key={message.key} className={message.role}>
                  {message.role === "user"
                    ? <p>{message.content}</p>
                    : message.parts.map((part, index) => (
                        <Part
                          key={index}
                          part={part}
                          threadId={threadId}
                          live={part.type !== "data-view" || newest.get(part.data.view.run) === `${message.key}:${index}`}
                          old={pressed.has(message.key) && message.parts.slice(0, index).some((earlier) => earlier.type === "data-view")}
                          onPress={() => setPressed((before) => new Set(before).add(message.key))}
                        />
                      ))}
                  {message.role === "assistant" && isAwaitingNextPart(message) && <p className="tool">Thinking…</p>}
                  {message.error && <p className="alert" role="alert">{message.error}</p>}
                </article>
              ))}
              {error && <p className="alert" role="alert">{error}</p>}
              <div style={composer.spacerStyle} />
            </section>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                composer.submit();
              }}
            >
              <label htmlFor="say">Say what you need</label>
              <input id="say" autoComplete="off" value={composer.draft} onChange={(event) => composer.setDraft(event.target.value)} placeholder="Such as: refund order 1004" />
              {streaming ? <button type="button" onClick={cancel}>Stop</button> : <button type="submit" disabled={!composer.draft.trim()}>Send</button>}
            </form>
          </>
        );
      }}
    </Chat>
  );
}

createRoot(document.getElementById("page")).render(<App />);
