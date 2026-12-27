// Who the person is. There's one list of users and their permissions, in the database, and both doors use it.
//
// A person proves who they are with a sign-in key: a long random text that `npm run user` made
// for them and showed once. Only its hash is kept.
//
//   The web page  the key gives a session, kept in a cookie.
//   MCP           the standard way, OAuth: the AI client sends the person to /oauth/authorize,
//                 they give their key there, and the client gets a token that says who they
//                 are. This program is the authorization server too, the smallest one that
//                 works: clients that register themselves and hold no secret, the code grant
//                 with PKCE, and refresh tokens that change at every use.
//
// A user, their permissions and their tokens are read from the database at every request, so a
// change by `npm run user` counts at once.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getOAuthProtectedResourceMetadataUrl, OAuthError, OAuthErrorCode, oauthMetadataResponse, requireBearerAuth } from "@modelcontextprotocol/server";
import { isPermission } from "./map.js";
import { Refusal } from "./refusal.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const LIVES = { code: 5 * MINUTE, access: 60 * MINUTE, refresh: 30 * DAY, session: 30 * DAY };
const MOST_CLIENTS = 1000;
const COOKIE = "flows_session";
const USER = /^[a-z][a-z0-9_.-]{0,39}$/;
const EVERY = "*";
const LOCAL = ["localhost", "127.0.0.1", "[::1]"];

const hash = (text) => createHash("sha256").update(text).digest("hex");
const fresh = () => randomBytes(32).toString("base64url");
const same = (one, other) => timingSafeEqual(Buffer.from(hash(one)), Buffer.from(hash(other)));
const words = (given) => (typeof given === "string" ? given : "");

/* ---------- The list of users ---------- */

// `permissions` is a list of names, such as refunds:approve. "all" stands for every permission
// there is, also later ones.
export function createUsers({ store, now = Date.now }) {
  const permissionsOf = (permissions) => {
    const list = [...new Set(permissions)].map((permission) => (permission === "all" ? EVERY : permission));
    const odd = list.find((permission) => permission !== EVERY && !isPermission(permission));
    if (!list.length) throw new Refusal(422, "bad_user", "A user needs a permission, such as refunds:approve. Say all for every permission.");
    if (odd !== undefined) throw new Refusal(422, "bad_user", `"${odd}" can't be a permission. A permission is in small letters, with a colon, such as refunds:approve.`);
    return list;
  };
  const known = (id) => {
    const user = store.user(id);
    if (!user) throw new Refusal(404, "no_user", `There's no user called ${id}.`);
    return user;
  };
  // The key is given back once, and only its hash is kept.
  const keyFor = (change) => {
    const key = fresh();
    change(hash(key));
    return key;
  };
  return {
    add(id, permissions) {
      if (!USER.test(words(id)) || id === "system") throw new Refusal(422, "bad_user", "A user's name is in small letters, and may have numbers, dots, dashes and underscores, such as ana.");
      if (store.user(id)) throw new Refusal(409, "user_exists", `There's a user called ${id} already. A name is never used twice, so the history stays true.`);
      const list = permissionsOf(permissions);
      return keyFor((key) => store.addUser({ id, permissions: list, key }));
    },
    // The old key and everything signed in with it stop working. A stopped user is let in again.
    newKey(id) {
      known(id);
      return keyFor((key) => store.together(() => (store.dropTokensOf(id), store.changeUser(id, { key, stopped_at: null }))));
    },
    setPermissions: (id, permissions) => void (known(id), store.changeUser(id, { permissions: permissionsOf(permissions) })),
    stop: (id) => void (known(id), store.together(() => (store.dropTokensOf(id), store.changeUser(id, { stopped_at: now() })))),
    list: () => store.users().map(({ id, permissions, stopped_at }) => ({ id, permissions: permissions.map((permission) => (permission === EVERY ? "all" : permission)), stopped: stopped_at !== null })),
  };
}

/* ---------- The pages a person signs in on ---------- */

// They look like the card and the web page, so they use the card's own style.
const STYLE = `${readFileSync(join(import.meta.dirname, "card/page.css"), "utf8")}
body { padding: 8vh 16px 0; background: var(--sunken); }
main { max-width: 420px; margin: 0 auto; padding: 24px; border: 1px solid var(--soft-line); border-radius: 12px; background: var(--page); }
main > p { margin: 14px 0 0; }
main > p.over { margin: 0; }
form { display: grid; gap: 6px; margin-top: 18px; }
form button { justify-self: start; margin-top: 12px; }
`;
const STYLE_MARK = `'sha256-${createHash("sha256").update(STYLE).digest("base64")}'`;
const safe = (text) => String(text).replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);

// `formTo` is where the page's form may lead. Left out, it may lead anywhere: after a sign-in
// for an AI client the browser is sent on to that client's own address.
function pageOf({ status = 200, title, body, formTo, headers = {} }) {
  const text = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safe(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<p class="over">Flows</p>
<h1>${safe(title)}</h1>
${body}
</main>
</body>
</html>
`;
  const policy = `default-src 'none'; style-src ${STYLE_MARK}; base-uri 'none'; frame-ancestors 'none'${formTo ? `; form-action ${formTo}` : ""}`;
  return new Response(text, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": policy, ...headers } });
}

const keyForm = ({ hidden = {}, problem, button }) => `${problem ? `<p class="alert" role="alert">${safe(problem)}</p>` : ""}
<form method="post">
${Object.entries(hidden).map(([name, value]) => `<input type="hidden" name="${safe(name)}" value="${safe(value)}">`).join("\n")}
<label class="label" for="key">Your sign-in key</label>
<input id="key" name="key" type="password" autocomplete="off" required autofocus>
<button class="main">${safe(button)}</button>
</form>
<p class="note">Whoever runs Flows here gave you this key. If it's lost, they can make you a new one.</p>`;

/* ---------- Signing in ---------- */

// `address` is where people reach this program, such as https://flows.example.com. `everyPermission`
// gives the permissions that the loaded flows name.
export function createLogin({ store, address, everyPermission, now = Date.now }) {
  const { origin, protocol, hostname, pathname } = new URL(address);
  if (pathname !== "/" || (protocol !== "https:" && !(protocol === "http:" && ["localhost", "127.0.0.1"].includes(hostname)))) throw new Refusal(422, "bad_address", "The address must start with https://, and have nothing after its name. Only a localhost address may start with http://.");
  const mcpAddress = `${origin}/mcp`;
  store.tidy(now() - DAY);
  const cookie = (value, life) => `${COOKIE}=${value}; Path=/flows; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(life / 1000)}${protocol === "https:" ? "; Secure" : ""}`;

  const person = (id) => {
    const user = store.user(id);
    return user && user.stopped_at === null ? { id: user.id, permissions: user.permissions.includes(EVERY) ? everyPermission() : user.permissions } : null;
  };
  const byKey = (key) => {
    const user = words(key).trim() && store.userByKey(hash(words(key).trim()));
    return user ? person(user.id) : null;
  };
  const issue = (kind, fields) => {
    const token = fresh();
    store.addToken({ hash: hash(token), kind, expires_at: now() + LIVES[kind], ...fields });
    return token;
  };

  const metadata = {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    // The permissions the loaded flows name. A token carries the ones its person holds.
    scopes_supported: everyPermission(),
  };
  const about = { oauthMetadata: metadata, resourceServerUrl: new URL(mcpAddress), resourceName: "Flows", scopesSupported: metadata.scopes_supported };

  // Gives who a request to the MCP address is from, or the answer that sends its client to sign in.
  const gate = requireBearerAuth({
    verifier: {
      async verifyAccessToken(token) {
        const held = store.token(hash(token), "access");
        const user = held && person(held.user);
        if (!user) throw new OAuthError(OAuthErrorCode.InvalidToken, "Sign in again.");
        return { token, clientId: held.client, scopes: user.permissions, expiresAt: Math.floor(held.expires_at / 1000), resource: new URL(mcpAddress), extra: { user } };
      },
    },
    expectedResource: new URL(mcpAddress),
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(new URL(mcpAddress)),
  });

  // An AI client may be a page in a browser, so these answers may be read from any site. No
  // cookie counts here.
  const OPEN = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "POST, OPTIONS" };
  const json = (status, value) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...OPEN } });
  const wrong = (title, text, status = 400) => pageOf({ status, title, body: `<p>${safe(text)}</p>`, formTo: "'none'" });

  // A client's own address: https, or this computer. On this computer the port may change.
  const redirectOf = (text) => {
    const url = URL.canParse(words(text)) ? new URL(text) : null;
    const local = url?.protocol === "http:" && LOCAL.includes(url.hostname);
    return url && !url.hash && (url.protocol === "https:" || local) ? { url, local } : null;
  };
  const withoutPort = (url) => Object.assign(new URL(url), { port: "" }).href;
  const sameRedirect = (kept, asked) => kept === asked.url.href || (asked.local && redirectOf(kept).local && withoutPort(kept) === withoutPort(asked.url));

  async function register(request) {
    const sent = await request.json().catch(() => null);
    const redirects = Array.isArray(sent?.redirect_uris) ? sent.redirect_uris.map(redirectOf) : [];
    if (!redirects.length || redirects.length > 10 || redirects.includes(null)) return json(400, { error: "invalid_redirect_uri", error_description: "Each redirect address must start with https://, or be on this computer." });
    // A stranger can register as often as they like. When it's full, the oldest ones that never
    // signed anyone in make room, so a flood can't keep a real client out for long.
    if (store.countClients() >= MOST_CLIENTS) store.dropUnusedClients(MOST_CLIENTS / 10);
    if (store.countClients() >= MOST_CLIENTS) return json(429, { error: "temporarily_unavailable" });
    const client = { id: fresh(), name: words(sent.client_name).trim().slice(0, 80) || "An AI client", redirects: redirects.map(({ url }) => url.href) };
    store.addClient(client);
    return json(201, { client_id: client.id, client_name: client.name, redirect_uris: client.redirects, grant_types: metadata.grant_types_supported, response_types: ["code"], token_endpoint_auth_method: "none" });
  }

  // What a client asks with. A client or an address that isn't known gets a page and nothing
  // else, because sending the browser on would hand a stranger the answer.
  function asked(fields) {
    const client = store.client(words(fields.get("client_id")));
    const redirect = redirectOf(fields.get("redirect_uri"));
    if (!client || !redirect || !client.redirects.some((kept) => sameRedirect(kept, redirect))) return { answer: wrong("This sign-in can't go on", "The request didn't come from an AI client that is known here. Start again from your AI client.") };
    const back = (more) => {
      const to = new URL(redirect.url);
      for (const [name, value] of Object.entries({ ...more, state: fields.get("state") })) if (value) to.searchParams.set(name, value);
      return new Response(null, { status: 303, headers: { Location: to.href, "Cache-Control": "no-store" } });
    };
    const challenge = words(fields.get("code_challenge"));
    if (fields.get("response_type") !== "code") return { answer: back({ error: "unsupported_response_type" }) };
    if (!/^[A-Za-z0-9_-]{43}$/.test(challenge) || fields.get("code_challenge_method") !== "S256") return { answer: back({ error: "invalid_request", error_description: "A code challenge with S256 is needed." }) };
    const resource = fields.get("resource");
    if (resource && resource.replace(/\/$/, "") !== mcpAddress) return { answer: back({ error: "invalid_target" }) };
    return { client, redirect: redirect.url.href, challenge, back };
  }

  const PASSED_ON = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "resource"];
  async function authorize(request, url) {
    const fields = request.method === "POST" ? new URLSearchParams(await request.text()) : url.searchParams;
    const { answer, client, redirect, challenge, back } = asked(fields);
    if (answer) return answer;
    const user = request.method === "POST" ? byKey(fields.get("key")) : null;
    if (user) return back({ code: issue("code", { user: user.id, client: client.id, about: { redirect, challenge } }) });
    const hidden = Object.fromEntries(PASSED_ON.filter((name) => fields.get(name)).map((name) => [name, fields.get(name)]));
    const body = `<p>${safe(client.name)} asks to work in Flows as you. It will go back to ${safe(new URL(redirect).host)}.</p>\n${keyForm({ hidden, problem: request.method === "POST" && "That key isn't right.", button: "Let it in" })}`;
    return pageOf({ status: request.method === "POST" ? 403 : 200, title: "Let an AI client in", body });
  }

  async function token(request) {
    const form = new URLSearchParams(await request.text());
    const client = store.client(words(form.get("client_id")));
    if (!client) return json(401, { error: "invalid_client" });
    const grant = form.get("grant_type");
    if (grant !== "authorization_code" && grant !== "refresh_token") return json(400, { error: "unsupported_grant_type" });
    // Taken away as it's read, so a code or a refresh token works once.
    const held = grant === "authorization_code" ? store.takeToken(hash(words(form.get("code"))), "code") : store.takeToken(hash(words(form.get("refresh_token"))), "refresh");
    let right = Boolean(held) && held.client === client.id && Boolean(person(held.user));
    if (right && grant === "authorization_code") {
      const proof = createHash("sha256").update(words(form.get("code_verifier"))).digest("base64url");
      // Compared as addresses, because the one that was kept is written the standard way.
      const redirect = form.get("redirect_uri");
      right = same(proof, held.about.challenge) && (redirect === null || redirectOf(redirect)?.url.href === held.about.redirect);
    }
    if (!right) return json(400, { error: "invalid_grant" });
    const fields = { user: held.user, client: client.id };
    // The token is for everything its person may do. A client can't ask for less yet.
    return json(200, { access_token: issue("access", fields), token_type: "Bearer", expires_in: LIVES.access / 1000, refresh_token: issue("refresh", fields), scope: person(held.user).permissions.join(" ") });
  }

  const sessionOf = (headers) => new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]+)`).exec(headers.get("cookie") ?? "")?.[1];

  async function signIn(request) {
    const form = keyForm({ button: "Sign in" });
    if (request.method === "GET") return pageOf({ title: "Sign in", body: form, formTo: "'self'" });
    const user = byKey(new URLSearchParams(await request.text()).get("key"));
    if (!user) return pageOf({ status: 403, title: "Sign in", body: keyForm({ problem: "That key isn't right.", button: "Sign in" }), formTo: "'self'" });
    return new Response(null, { status: 303, headers: { Location: "/flows", "Set-Cookie": cookie(issue("session", { user: user.id }), LIVES.session), "Cache-Control": "no-store" } });
  }

  function signOut(request) {
    const held = sessionOf(request.headers);
    if (held) store.dropToken(hash(held));
    return new Response(null, { status: 204, headers: { "Set-Cookie": cookie("", 0), "Cache-Control": "no-store" } });
  }

  return {
    address: origin,
    mcpAddress,
    gate,
    // Who is signed in on the web page, or null. A request that changes something must come
    // from the page itself, not from another site: `elsewhere` says that it didn't.
    elsewhere: (request) => request.method !== "GET" && ![null, origin].includes(request.headers.get("origin")),
    session(request) {
      if (this.elsewhere(request)) return null;
      const held = sessionOf(request.headers);
      const kept = held && store.token(hash(held), "session");
      return kept ? person(kept.user) : null;
    },
    // Answers what belongs to signing in, and gives nothing for anything else.
    async fetch(request) {
      const url = new URL(request.url);
      const found = oauthMetadataResponse(request, about);
      if (found) return found;
      const { method } = request;
      const route = { "/oauth/register": register, "/oauth/token": token }[url.pathname];
      if (route) return method === "POST" ? route(request) : method === "OPTIONS" ? new Response(null, { status: 204, headers: OPEN }) : undefined;
      if (url.pathname === "/oauth/authorize" && ["GET", "POST"].includes(method)) return authorize(request, url);
      if (url.pathname === "/flows/sign-in" && ["GET", "POST"].includes(method)) return signIn(request);
      if (url.pathname === "/flows/sign-out" && method === "POST") return signOut(request);
      return undefined;
    },
  };
}
