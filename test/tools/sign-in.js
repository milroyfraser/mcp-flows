// Signs in the way an AI client does, and gives what it got: { access_token, refresh_token, client }.

import { createHash, randomBytes } from "node:crypto";

export const form = (fields) => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields), redirect: "manual" });

export async function signIn(base, key, { redirect = "http://localhost:9/back" } = {}) {
  const { client_id: client } = await (await fetch(`${base}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "A test client", redirect_uris: [redirect] }) })).json();
  const verifier = randomBytes(32).toString("base64url");
  const asks = { client_id: client, redirect_uri: redirect, response_type: "code", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state: "s-1", resource: `${base}/mcp` };
  const sent = await fetch(`${base}/oauth/authorize`, form({ ...asks, key }));
  if (sent.status !== 303) throw new Error(`The sign-in wasn't taken: ${sent.status}`);
  const code = new URL(sent.headers.get("location")).searchParams.get("code");
  const tokens = await (await fetch(`${base}/oauth/token`, form({ grant_type: "authorization_code", client_id: client, code, code_verifier: verifier, redirect_uri: redirect }))).json();
  return { ...tokens, client, verifier, asks };
}

// A login that lets everything in as one user, for tests that are about something else.
export const letIn = (user) => ({ address: "http://localhost", gate: async () => ({ extra: { user } }), session: () => user, elsewhere: () => false, fetch: async () => undefined });

// What a started program said, up to its last line, with the key of its first user.
export async function saidBy(child, last = /events\/payments\n/) {
  let words = "";
  for await (const part of child.stdout) if (last.test((words += part))) break;
  return { words, base: /MCP address: (\S+)\/mcp\n/.exec(words)[1], key: /sign-in key: (\S+)/.exec(words)?.[1] };
}
