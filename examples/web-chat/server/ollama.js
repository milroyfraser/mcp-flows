// A model on this computer, through Ollama's chat address. It gives the answer in pieces.

// A problem a person can read. chat.js shows `problem` in the chat.
const problem = (message) => Object.assign(new Error(message), { problem: message });

export const ollama = ({ address, name }) =>
  async function* model(messages, tools, signal) {
    let response;
    try {
      response = await fetch(`${address}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: name, messages, tools, stream: true, think: false, options: { temperature: 0 } }), signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw problem(`Ollama didn't answer at ${address}. Is it running?`);
    }
    if (!response.ok) throw problem(`Ollama refused: ${(await response.json().catch(() => ({}))).error ?? response.status}`);

    // One JSON object on each line.
    let rest = "";
    for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + part).split("\n");
      rest = lines.pop();
      for (const line of lines.filter(Boolean)) {
        const chunk = JSON.parse(line);
        if (chunk.error) throw problem(`Ollama refused: ${chunk.error}`);
        yield chunk;
      }
    }
  };
