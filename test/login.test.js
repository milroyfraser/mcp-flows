import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createHttp } from "../src/http.js";
import { createEngine, createLogin, createMcp, createUsers, createWeb, loadFlow, openStore } from "../src/index.js";
import { form, signIn } from "./tools/sign-in.js";

const refund = await loadFlow(`${import.meta.dirname}/fixtures/refund`);
const HOUR = 3_600_000;

async function setUp(t, { address } = {}) {
  // From the real time on, because the MCP library looks at the real clock too.
  let time = Date.now();
  const now = () => time;
  const store = openStore({ environment: "sandbox", now });
  const connections = { database: { find: () => ({ known: true }) }, payments: { refund: () => ({ refund_id: "r-1" }) } };
  const engine = createEngine({ store, flows: [refund], environment: { name: "sandbox", connections }, now });
  const users = createUsers({ store, now });
  const keys = { ana: users.add("ana", ["refunds:request"]), kim: users.add("kim", ["refunds:approve"]), root: users.add("root", ["all"]) };
  const login = {};
  // What each call was let in with, so a test can see what its token carried.
  const seen = [];
  const mcp = createMcp({ engine, page: "<p>view</p>", userOf: (context) => (seen.push(context.http.authInfo), context.http.authInfo.extra.user) });
  const http = createHttp({ mcp, engine, web: createWeb({ engine }), login });
  await new Promise((done) => http.listen(0, "127.0.0.1", done));
  t.after(() => (http.close(), http.closeAllConnections()));
  const base = `http://localhost:${http.address().port}`;
  Object.assign(login, createLogin({ store, address: address ?? base, everyPermission: () => ["refunds:request", "refunds:approve", "refunds:support"], now }));
  const call = async (token, name, input = {}) => {
    const response = await fetch(`${base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } }) });
    const text = await response.text();
    const answered = response.status === 200 && JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text);
    return answered ? (answered.result ?? { error: answered.error }) : { status: response.status, challenge: response.headers.get("www-authenticate") };
  };
  const start = (token) => call(token, "start_test_refund", { order_id: "o-1", amount: { cents: 9000, currency: "EUR" } });
  const tokens = (fields) => fetch(`${base}/oauth/token`, form(fields)).then(async (response) => ({ status: response.status, ...(await response.json()) }));
  return { base, store, engine, users, keys, call, start, tokens, seen, later: (ms) => (time += ms) };
}

test("an AI client signs a person in, and each call then carries who they are", async (t) => {
  const { base, engine, keys, call, start } = await setUp(t);
  // Without a token, the answer says where to sign in.
  for (const token of ["", "a-guess"]) {
    const { status, challenge } = await call(token, "flows_runs");
    assert.equal(status, 401);
    assert.ok(challenge.includes(`resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`));
  }
  const resource = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json();
  assert.equal(resource.resource, `${base}/mcp`);
  assert.deepEqual(resource.authorization_servers, [base]);
  const server = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  assert.deepEqual([server.issuer, server.authorization_endpoint, server.token_endpoint, server.registration_endpoint], [base, `${base}/oauth/authorize`, `${base}/oauth/token`, `${base}/oauth/register`]);
  assert.deepEqual(server.code_challenge_methods_supported, ["S256"]);

  const ana = await signIn(base, keys.ana);
  assert.equal(ana.token_type, "Bearer");
  assert.equal(ana.expires_in, 3600);
  const { view } = (await start(ana.access_token)).structuredContent;
  assert.equal(engine.run(view.run).started_by, "ana");
  // Kim is a manager, and only a clerk may start this one. She isn't offered it, as with any
  // tool that isn't hers: it's not in her list, and a call says there's no such tool.
  const kim = await signIn(base, keys.kim);
  const listFor = async (token) => {
    const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` };
    const text = await (await fetch(`${base}/mcp`, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) })).text();
    return JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text).result.tools.map(({ name }) => name);
  };
  assert.deepEqual(await listFor(ana.access_token), ["start_test_refund", "flows_runs", "flows_open", "flows_propose", "flows_answer", "flows_press"]);
  assert.deepEqual(await listFor(kim.access_token), ["flows_runs", "flows_open", "flows_propose", "flows_answer", "flows_press"]);
  assert.deepEqual(await start(kim.access_token), { error: { code: -32602, message: "Tool start_test_refund not found" } });
  // Flows' own methods carry who is signed in too, for a client that names the extension.
  const flowsFor = async (token) => {
    const FLOWS = "io.github.milroyfraser/flows";
    const _meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "test", version: "0" }, "io.modelcontextprotocol/clientCapabilities": { extensions: { [FLOWS]: { revision: "0.1" } } } };
    const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "flows/list", Authorization: `Bearer ${token}` };
    const response = await fetch(`${base}/mcp`, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "flows/list", params: { _meta } }) });
    const text = await response.text();
    return response.status === 200 ? JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text).result.flows.map(({ name }) => name) : response.status;
  };
  assert.deepEqual(await flowsFor(ana.access_token), ["test.refund"]);
  assert.deepEqual(await flowsFor(kim.access_token), []);
  assert.equal(await flowsFor("no-such-token"), 401);
  // Who has every permission may, as themselves.
  const root = await signIn(base, keys.root);
  assert.equal(engine.run((await start(root.access_token)).structuredContent.view.run).started_by, "root");
});

test("a token's scopes are the permissions its person holds", async (t) => {
  const { base, users, keys, call, seen } = await setUp(t);
  const every = ["refunds:request", "refunds:approve", "refunds:support"];
  // The server says which scopes there are: the permissions the loaded flows name.
  assert.deepEqual((await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json()).scopes_supported, every);
  assert.deepEqual((await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json()).scopes_supported, every);
  const scopesOf = async (token) => (await call(token, "flows_runs"), seen.at(-1).scopes);

  const ana = await signIn(base, keys.ana);
  assert.equal(ana.scope, "refunds:request");
  assert.deepEqual(await scopesOf(ana.access_token), ["refunds:request"]);
  // Who has every permission gets each one by its name.
  const root = await signIn(base, keys.root);
  assert.equal(root.scope, every.join(" "));
  assert.deepEqual(await scopesOf(root.access_token), every);
  // They are read at every call, so the same token carries what its person holds now.
  users.setPermissions("ana", ["refunds:approve", "refunds:support"]);
  assert.deepEqual(await scopesOf(ana.access_token), ["refunds:approve", "refunds:support"]);
});

test("a code works once and needs its proof, and a refresh token changes at every use", async (t) => {
  const { base, keys, call, tokens, later } = await setUp(t);
  const { client, verifier, asks } = await signIn(base, keys.ana);
  const codeFor = async (more = {}) => new URL((await fetch(`${base}/oauth/authorize`, form({ ...asks, key: keys.ana, ...more }))).headers.get("location")).searchParams.get("code");
  const grant = { grant_type: "authorization_code", client_id: client, code_verifier: verifier, redirect_uri: asks.redirect_uri };

  const code = await codeFor();
  assert.equal((await tokens({ ...grant, code })).status, 200);
  assert.deepEqual(await tokens({ ...grant, code }), { status: 400, error: "invalid_grant" });
  // The proof is wrong, the address is another one, the client is another one, or it took too long.
  assert.equal((await tokens({ ...grant, code: await codeFor(), code_verifier: "another" })).error, "invalid_grant");
  assert.equal((await tokens({ ...grant, code: await codeFor(), redirect_uri: "http://localhost:9/other" })).error, "invalid_grant");
  const other = await signIn(base, keys.kim);
  assert.equal((await tokens({ ...grant, code: await codeFor(), client_id: other.client })).error, "invalid_grant");
  assert.deepEqual(await tokens({ ...grant, code: await codeFor(), client_id: "nobody" }), { status: 401, error: "invalid_client" });
  const late = await codeFor();
  later(6 * 60_000);
  assert.equal((await tokens({ ...grant, code: late })).error, "invalid_grant");
  assert.equal((await tokens({ ...grant, grant_type: "password" })).error, "unsupported_grant_type");

  const first = await tokens({ ...grant, code: await codeFor() });
  later(HOUR + 1);
  assert.equal((await call(first.access_token, "flows_runs")).status, 401);
  const refresh = { grant_type: "refresh_token", client_id: client };
  const second = await tokens({ ...refresh, refresh_token: first.refresh_token });
  assert.equal(second.status, 200);
  assert.ok((await call(second.access_token, "flows_runs")).content);
  assert.equal((await tokens({ ...refresh, refresh_token: first.refresh_token })).error, "invalid_grant");
  assert.equal((await tokens({ ...refresh, refresh_token: second.access_token })).error, "invalid_grant");
  later(31 * 24 * HOUR);
  assert.equal((await tokens({ ...refresh, refresh_token: second.refresh_token })).error, "invalid_grant");
});

test("a wrong key, an unknown client and a strange address get nowhere", async (t) => {
  const { base, keys, store } = await setUp(t);
  const register = (body) => fetch(`${base}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  for (const bad of [undefined, [], ["http://example.com/back"], ["javascript:alert(1)"], ["https://example.com/back#part"], ["not an address"], [7], Array(11).fill("https://example.com/back")]) assert.equal((await register({ redirect_uris: bad })).status, 400, String(bad));
  assert.equal((await fetch(`${base}/oauth/register`, { method: "POST", body: "not json" })).status, 400);
  const made = await register({ client_name: '<b>Shiny</b> "client"', redirect_uris: ["https://client.example/back", "http://127.0.0.1:1234/back"] });
  assert.equal(made.status, 201);
  const { client_id: client, token_endpoint_auth_method: secret } = await made.json();
  assert.equal(secret, "none");

  const asks = { client_id: client, redirect_uri: "https://client.example/back", response_type: "code", code_challenge: "c".repeat(43), code_challenge_method: "S256", state: "s-1" };
  const page = (more, method = "GET") => fetch(`${base}/oauth/authorize${method === "GET" ? `?${new URLSearchParams({ ...asks, ...more })}` : ""}`, method === "GET" ? { redirect: "manual" } : form({ ...asks, ...more }));
  const shown = await page();
  const text = await shown.text();
  assert.equal(shown.status, 200);
  assert.ok(text.includes("&#60;b&#62;Shiny&#60;/b&#62; &#34;client&#34;") && !text.includes("<b>Shiny"));
  assert.ok(text.includes("client.example"));
  assert.match(shown.headers.get("content-security-policy"), /^default-src 'none';.*frame-ancestors 'none'$/);
  assert.equal(shown.headers.get("cache-control"), "no-store");

  // Nothing is sent on to an address that the client didn't give when it registered.
  for (const more of [{ client_id: "nobody" }, { redirect_uri: "https://evil.example/back" }, { redirect_uri: "https://client.example/back/more" }, { redirect_uri: "" }]) {
    for (const method of ["GET", "POST"]) {
      const answer = await page({ ...more, key: keys.ana }, method);
      assert.equal(answer.status, 400);
      assert.equal(answer.headers.get("location"), null);
    }
  }
  // On this computer the port may be another one, and nothing else.
  assert.equal((await page({ redirect_uri: "http://127.0.0.1:5678/back" })).status, 200);
  assert.equal((await page({ redirect_uri: "http://127.0.0.1:5678/other" })).status, 400);
  assert.equal((await page({ redirect_uri: "https://client.example:8443/back" })).status, 400);

  // What the client asked wrongly goes back to the client, with its state.
  for (const [more, error] of [[{ response_type: "token" }, "unsupported_response_type"], [{ code_challenge_method: "plain" }, "invalid_request"], [{ code_challenge: "" }, "invalid_request"], [{ resource: "https://another.example/mcp" }, "invalid_target"]]) {
    const back = new URL((await page({ ...more, key: keys.ana }, "POST")).headers.get("location"));
    assert.equal(back.origin + back.pathname, "https://client.example/back");
    assert.deepEqual([back.searchParams.get("error"), back.searchParams.get("state"), back.searchParams.get("code")], [error, "s-1", null]);
  }

  for (const key of ["", "a guess", keys.ana.slice(1), `${keys.ana}x`]) {
    const answer = await page({ key }, "POST");
    assert.equal(answer.status, 403);
    assert.match(await answer.text(), /That key isn&#39;t right\./);
  }
  const right = await page({ key: ` ${keys.ana}\n` }, "POST");
  assert.equal(right.status, 303);
  assert.match(right.headers.get("location"), /^https:\/\/client\.example\/back\?code=[\w-]{43}&state=s-1$/);
  // No key or token is kept as it is.
  const kept = JSON.stringify([store.users(), store.token, store.client(client)]);
  assert.ok(!kept.includes(keys.ana));
});

test("a client's address is taken however it's written, and a page of another site can be the client", async (t) => {
  const { base, keys, call, store } = await setUp(t);
  // The address is kept the standard way, and the client may write it its own way.
  for (const redirect of ["https://client.example", "https://Client.Example/back", "https://client.example:443/back", "http://127.0.0.1:33418"]) assert.equal((await signIn(base, keys.ana, { redirect })).token_type, "Bearer", redirect);
  const { access_token: token } = await signIn(base, keys.ana);
  const asked = await fetch(`${base}/mcp`, { method: "OPTIONS", headers: { Origin: "https://client.example", "Access-Control-Request-Headers": "authorization" } });
  assert.deepEqual([asked.status, asked.headers.get("access-control-allow-origin")], [204, "*"]);
  const refused = await fetch(`${base}/mcp`, { method: "POST", body: "{}" });
  assert.deepEqual([refused.status, refused.headers.get("access-control-allow-origin")], [401, "*"]);
  assert.match(refused.headers.get("access-control-expose-headers"), /WWW-Authenticate/);
  assert.ok((await call(token, "flows_runs")).content);

  // A flood of clients that sign nobody in can't keep a new one out, or put out one that's in use.
  for (let count = store.countClients(); count < 1000; count += 1) store.addClient({ id: `flood-${count}`, name: "x", redirects: [] });
  assert.equal((await signIn(base, keys.kim)).token_type, "Bearer");
  assert.ok(store.countClients() <= 1000);
  assert.ok((await call(token, "flows_runs")).content);
});

test("stopping a user, or giving a new key, ends what was signed in, and permissions count at once", async (t) => {
  const { base, users, keys, call, start, tokens } = await setUp(t);
  const cookieOf = async (key) => (await fetch(`${base}/flows/sign-in`, form({ key }))).headers.get("set-cookie")?.split(";")[0];
  const sees = async (cookie) => (await fetch(`${base}/flows/flows`, { headers: { cookie } })).status;
  const ana = await signIn(base, keys.ana);
  const cookie = await cookieOf(keys.ana);
  assert.equal(await sees(cookie), 200);

  users.setPermissions("ana", ["refunds:approve"]);
  assert.equal((await start(ana.access_token)).error.message, "Tool start_test_refund not found");
  users.setPermissions("ana", ["all"]);
  assert.ok((await start(ana.access_token)).structuredContent.view);

  users.stop("ana");
  assert.equal((await call(ana.access_token, "flows_runs")).status, 401);
  assert.equal(await sees(cookie), 401);
  assert.equal((await tokens({ grant_type: "refresh_token", client_id: ana.client, refresh_token: ana.refresh_token })).error, "invalid_grant");
  assert.equal(await cookieOf(keys.ana), undefined);
  await assert.rejects(signIn(base, keys.ana), /403/);
  assert.deepEqual(users.list().find(({ id }) => id === "ana"), { id: "ana", permissions: ["all"], stopped: true });

  // A new key lets them in again, and the old one stays dead.
  const key = users.newKey("ana");
  assert.equal(await cookieOf(keys.ana), undefined);
  const again = await signIn(base, key);
  assert.ok((await call(again.access_token, "flows_runs")).content);
  users.newKey("ana");
  assert.equal((await call(again.access_token, "flows_runs")).status, 401);
  // Kim wasn't touched by any of it.
  assert.ok((await call((await signIn(base, keys.kim)).access_token, "flows_runs")).content);
});

test("the web page asks for the key, keeps a session, and lets go of it", async (t) => {
  const { base, keys, later } = await setUp(t);
  const page = await fetch(`${base}/flows/sign-in`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /name="key" type="password"/);
  assert.match(page.headers.get("content-security-policy"), /form-action 'self'$/);
  const wrong = await fetch(`${base}/flows/sign-in`, form({ key: "a guess" }));
  assert.deepEqual([wrong.status, wrong.headers.get("set-cookie")], [403, null]);

  const signed = await fetch(`${base}/flows/sign-in`, form({ key: keys.kim }));
  assert.deepEqual([signed.status, signed.headers.get("location")], [303, "/flows"]);
  assert.match(signed.headers.get("set-cookie"), /^flows_session=[\w-]{43}; Path=\/flows; HttpOnly; SameSite=Strict; Max-Age=2592000$/);
  const cookie = signed.headers.get("set-cookie").split(";")[0];
  const ask = (path, more = {}) => fetch(`${base}/flows${path}`, { ...more, headers: { cookie, ...more.headers } });
  assert.equal((await (await ask("/flows")).json()).you, "kim");
  assert.equal((await ask("")).status, 200);
  // A request that changes something from another site's page isn't taken, also with the cookie.
  const post = (origin) => ask("/flows/test.refund", { method: "POST", headers: origin ? { origin } : {}, body: "{}" });
  const elsewhere = await post("https://evil.example");
  assert.equal(elsewhere.status, 403);
  assert.match((await elsewhere.json()).message, new RegExp(`Open it at ${base}/flows`));
  assert.notEqual((await post(base)).status, 401);
  assert.notEqual((await post()).status, 401);
  for (const other of [`${cookie}x`, "flows_session=", "other=1"]) assert.equal((await fetch(`${base}/flows/flows`, { headers: { cookie: other } })).status, 401);

  const out = await ask("/sign-out", { method: "POST" });
  assert.equal(out.status, 204);
  assert.match(out.headers.get("set-cookie"), /^flows_session=; .*Max-Age=0$/);
  assert.equal((await ask("/flows")).status, 401);

  const old = (await fetch(`${base}/flows/sign-in`, form({ key: keys.kim }))).headers.get("set-cookie").split(";")[0];
  later(31 * 24 * HOUR);
  assert.equal((await fetch(`${base}/flows/flows`, { headers: { cookie: old } })).status, 401);
});

test("behind https the cookie is only sent safely, and other addresses are refused", async (t) => {
  const { base, keys } = await setUp(t, { address: "https://flows.example" });
  assert.match((await fetch(`${base}/flows/sign-in`, form({ key: keys.kim }))).headers.get("set-cookie"), /; Secure$/);
  assert.equal((await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json()).issuer, "https://flows.example");
  const store = openStore({ environment: "sandbox" });
  for (const address of ["http://flows.example", "https://flows.example/here", "ftp://localhost", "http://[::1]:8170", "flows.example"]) assert.throws(() => createLogin({ store, address, everyPermission: () => [] }), address === "flows.example" ? TypeError : { code: "bad_address" });
});

test("the list of users takes proper names and permissions, and never uses a name twice", () => {
  const users = createUsers({ store: openStore({ environment: "sandbox" }) });
  for (const name of ["", "Ana", "1ana", "ana smith", "system", "a".repeat(41), undefined]) assert.throws(() => users.add(name, ["refunds:request"]), { code: "bad_user" }, String(name));
  // A permission is named like refunds:approve. A bare word, as a role was, is not one.
  for (const permissions of [[], ["Refunds:approve"], ["system"], ["clerk"], ["refunds:"], [":approve"], ["refunds approve"], [`refunds:${"a".repeat(60)}`], ["refunds:request", ""]]) assert.throws(() => users.add("ana", permissions), { code: "bad_user" }, String(permissions));
  assert.match(users.add("ana", ["refunds:request", "refunds:request", "refunds:approve"]), /^[\w-]{43}$/);
  assert.throws(() => users.add("ana", ["refunds:request"]), { code: "user_exists" });
  users.stop("ana");
  assert.throws(() => users.add("ana", ["refunds:request"]), { code: "user_exists" });
  for (const work of [() => users.stop("bo"), () => users.newKey("bo"), () => users.setPermissions("bo", ["refunds:request"])]) assert.throws(work, { code: "no_user" });
  assert.throws(() => users.setPermissions("ana", []), { code: "bad_user" });
  assert.deepEqual(users.list(), [{ id: "ana", permissions: ["refunds:request", "refunds:approve"], stopped: true }]);
});

test("npm run user keeps the list from the command line", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "flows-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const { FLOWS_ENVIRONMENT, ...env } = process.env;
  const user = (...words) => spawnSync(process.execPath, [join(import.meta.dirname, "../src/user.js"), ...words], { env: { ...env, FLOWS_DATA: folder }, encoding: "utf8" });
  assert.equal(user("list").stdout, "There are no users yet.\n");
  const added = user("add", "ana", "posts:publish", "posts:write");
  assert.match(added.stdout, /^Added ana, in sandbox\.\nTheir sign-in key: [\w-]{43}\n/);
  assert.equal(user("add", "kim", "all").status, 0);
  assert.equal(user("permissions", "ana", "posts:publish").status, 0);
  assert.equal(user("stop", "kim").status, 0);
  assert.equal(user("list").stdout, "ana: posts:publish\nkim: all (stopped)\n");
  assert.match(user("key", "kim").stdout, /new key.*\n.*key: [\w-]{43}\n/);
  assert.equal(user("list").stdout, "ana: posts:publish\nkim: all\n");
  for (const words of [[], ["add", "ana"], ["add"], ["list", "ana", "x"], ["stop"], ["stop", "ana", "posts:publish"], ["roles", "ana", "posts:publish"], ["remove", "ana"]]) {
    const { status, stderr } = user(...words);
    assert.equal(status, 1, words.join(" "));
    assert.match(stderr, /Say what to do/);
  }
  // A bare word, as a role was, is no permission.
  for (const words of [["add", "bo", "editor"], ["permissions", "ana", "Posts:publish"], ["permissions", "ana", "system"]]) {
    const { status, stderr } = user(...words);
    assert.equal(status, 1, words.join(" "));
    assert.match(stderr, /can't be a permission\. A permission is in small letters, with a colon, such as refunds:approve\./);
  }
  assert.equal(user("list").stdout, "ana: posts:publish\nkim: all\n");
  const twice = user("add", "ana", "posts:publish");
  assert.equal(twice.status, 1);
  assert.match(twice.stderr, /already/);
  assert.match(user("stop", "bo").stderr, /no user called bo/);
});
