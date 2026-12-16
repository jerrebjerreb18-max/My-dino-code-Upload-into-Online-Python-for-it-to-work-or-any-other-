import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "./index.js";

const HOME = "100000000000000001";
const OTHER = "100000000000000002";
const OWNER = "200000000000000001";
const STAFF = "200000000000000002";
const OUTSIDER = "200000000000000003";
const BOT = "200000000000000004";
const ROLE = "300000000000000001";
const HOME_LOG = "400000000000000001";
const OTHER_LOG = "400000000000000002";
const PUBLIC = "400000000000000003";
const OTHER_ARCHIVE = "400000000000000004";
const MANAGER = "200000000000000005";
const MANAGER_ROLE = "300000000000000002";
const origin = "https://potentialmillionaires.xyz";
const testToken = "fixture-bot-token";
const testSecret = "fixture-encryption-secret-at-least-32-characters";
const bridgePath = "/internal/discord/erlc";
const hash = value => createHash("sha256").update(value).digest("hex");

function memoryDatabase() {
  const raw = new DatabaseSync(":memory:");
  for (const migration of ["0001_initial.sql", "0002_guild_scopes.sql", "0003_site_policy_acceptance.sql", "0004_moderation.sql", "0005_saved_login.sql", "0006_shift_avatar.sql"]) {
    raw.exec(readFileSync(new URL("./migrations/" + migration, import.meta.url), "utf8"));
  }
  const prepare = sql => {
    const statement = raw.prepare(sql);
    const bound = args => ({
      first: () => statement.get(...args) ?? null,
      run: () => statement.run(...args),
      all: () => ({ results: statement.all(...args) }),
    });
    return { ...bound([]), bind: (...args) => bound(args) };
  };
  return {
    raw, prepare,
    batch: async statements => {
      raw.exec("BEGIN");
      try {
        const results = statements.map(statement => statement.all());
        raw.exec("COMMIT");
        return results;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function fixture(t) {
  const db = memoryDatabase();
  const env = {
    DB: db,
    DISCORD_BOT_TOKEN: testToken,
    DISCORD_GUILD_ID: HOME,
    DISCORD_STAFF_ROLE_ID: ROLE,
    ERLC_KEY_ENCRYPTION_SECRET: testSecret,
  };
  const discordCalls = [];
  const erlcCalls = [];
  const members = new Map([
    [`${HOME}/${OWNER}`, []],
    [`${OTHER}/${OWNER}`, []],
    [`${HOME}/${STAFF}`, [ROLE]],
    [`${OTHER}/${STAFF}`, []],
    [`${HOME}/${BOT}`, [ROLE]],
    [`${OTHER}/${BOT}`, []],
    [`${OTHER}/${MANAGER}`, [MANAGER_ROLE]],
  ]);
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    db.raw.close();
  });
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.hostname === "api.erlc.gg") {
      const key = options.headers["server-key"];
      erlcCalls.push({ key, path: url.pathname, body: options.body });
      if (url.pathname === "/v2/server") return Response.json({ Name: key === "home-key" ? "Home ER:LC" : "Other ER:LC" });
      if (url.pathname === "/v1/server/bans") return Response.json({ "42": key === "home-key" ? "HomeUser" : "OtherUser" });
      return Response.json({});
    }
    assert.equal(url.hostname, "discord.com");
    const path = url.pathname.replace("/api/v10", "");
    discordCalls.push({ path, method: options.method || "GET" });
    if (path === "/users/@me") return Response.json({ id: BOT });
    const [, id, kind, userId] = path.split("/").slice(1);
    if (id !== HOME && id !== OTHER) return Response.json({}, { status: 404 });
    const roles = [
      { id, name: "@everyone", permissions: "3072" },
      { id: ROLE, name: "Team Lead", permissions: "0", mentionable:true },
      { id: MANAGER_ROLE, name: "Server manager", permissions: "32" },
    ];
    if (!kind) return Response.json({ id, name: id === HOME ? "Home Discord" : "Other Discord", owner_id: OWNER, roles });
    if (kind === "members") {
      const assigned = members.get(id + "/" + userId);
      return assigned ? Response.json({ user: { id: userId }, roles: assigned }) : Response.json({}, { status: 404 });
    }
    if (kind === "channels") {
      return Response.json([
        {
          guild_id: id, id: id === HOME ? HOME_LOG : OTHER_LOG, name: "private", type: 0,
          permission_overwrites: [{ id, type: 0, deny: "1024", allow: "0" }, { id: BOT, type: 1, deny: "0", allow: "3072" }],
        },
        { guild_id: id, id: PUBLIC, name: "general", type: 0, permission_overwrites: [] },
        ...(id === OTHER ? [{
          guild_id: id, id: OTHER_ARCHIVE, name: "ticket-archive", type: 0,
          permission_overwrites: [
            { id, type: 0, deny: "1024", allow: "0" },
            { id: ROLE, type: 0, deny: "0", allow: "66560" },
            { id: BOT, type: 1, deny: "0", allow: "117760" },
          ],
        }] : []),
      ]);
    }
    throw new Error("Unexpected Discord route in fixture.");
  };

  function session(user, character, guildIds = [HOME, OTHER], policyVersion = "2026-12-11") {
    const token = character.repeat(64);
    const sql = "INSERT INTO dashboard_sessions (token_hash, user_id, username, created_at, expires_at, guilds_json, policy_version) VALUES (?, ?, ?, ?, ?, ?, ?)";
    db.raw.prepare(sql).run(hash(token), user, "Test user", Date.now(), Date.now() + 60000,
      JSON.stringify(guildIds.map(id => ({ id, name: "Server " + id }))), policyVersion);
    return token;
  }

  async function web(token, path, method = "GET", data) {
    const response = await worker.fetch(new Request("https://worker.local" + path, {
      method,
      headers: { authorization: "Bearer " + token, origin, "content-type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
    }), env);
    return { status: response.status, body: await response.json() };
  }

  async function bridge(body, { sent = body, timestamp = String(Math.floor(Date.now() / 1000)), origin: browserOrigin } = {}) {
    const signature = createHmac("sha256", testToken).update("pm-erlc-v1\n" + timestamp + "\n" + JSON.stringify(body)).digest("hex");
    const headers = { "content-type": "application/json", "x-pm-timestamp": timestamp, "x-pm-signature": signature };
    if (browserOrigin) headers.origin = browserOrigin;
    const response = await worker.fetch(new Request("https://worker.local" + bridgePath, {
      method: "POST", headers, body: JSON.stringify(sent),
    }), env);
    return { status: response.status, body: await response.json() };
  }

  return { env, db, session, web, bridge, discordCalls, erlcCalls };
}

test("dashboard keys, access and private log settings stay within the selected Discord guild", async t => {
  const { db, session, web, bridge, discordCalls, erlcCalls } = fixture(t);
  const owner = session(OWNER, "a");
  const staff = session(STAFF, "b");
  const outsider = session(OUTSIDER, "c", []);
  const home = "?guild_id=" + HOME;
  const other = "?guild_id=" + OTHER;

  assert.equal((await web(outsider, "/api/settings" + other)).status, 403);
  assert.equal((await web(staff, "/api/health" + other)).status, 403);
  assert.equal((await web(owner, "/api/erlc/key" + home, "POST", { server_key: "home-key" })).status, 200);
  const previous = db.raw.prepare("SELECT value FROM private_settings WHERE key = ?").get("ERLC_SERVER_KEY:" + HOME);
  db.raw.prepare("INSERT INTO private_settings (key, value, updated_at) VALUES (?, ?, ?)").run("ERLC_SERVER_KEY", previous.value, Date.now());
  db.raw.prepare("DELETE FROM private_settings WHERE key = ?").run("ERLC_SERVER_KEY:" + HOME);

  assert.equal((await web(owner, "/api/health" + home)).body.server.name, "Home ER:LC");
  assert.equal((await web(owner, "/api/access" + home)).body.erlcConfigured, true);
  assert.equal((await web(owner, "/api/access" + other)).body.erlcConfigured, false);
  const before = erlcCalls.length;
  assert.equal((await web(owner, "/api/health" + other)).status, 503);
  assert.equal(erlcCalls.length, before);
  assert.equal((await web(owner, "/api/erlc/key" + other, "POST", { server_key: "other-key" })).status, 200);
  assert.equal((await web(owner, "/api/bans" + other)).body.bans[0].name, "OtherUser");
  assert.equal((await web(owner, "/api/bans" + home)).body.bans[0].name, "HomeUser");
  assert.equal((await web(owner, "/api/membership/requests" + other)).status, 403);

  const setLogs = (guild, channel) => web(owner, "/api/settings" + guild, "PUT", {
    rolePermissions: { [ROLE]: ["monitor"] },
    logChannels: { shift_logs: channel, command_logs: "", moderation_logs: channel },
  });
  assert.equal((await setLogs(other, HOME_LOG)).status, 400);
  assert.equal((await setLogs(other, PUBLIC)).status, 400);
  assert.equal((await setLogs(other, OTHER_LOG)).status, 200);
  assert.equal((await setLogs(home, HOME_LOG)).status, 200);
  const chatLogs = (actor, guild, channel) => web(actor, "/api/settings" + guild, "PUT", {
    rolePermissions: { [ROLE]: ["monitor"] },
    logChannels: { chat_logs: channel },
  });
  assert.equal((await chatLogs(owner, other, HOME_LOG)).status, 400);
  assert.equal((await chatLogs(owner, other, PUBLIC)).status, 400);
  assert.equal((await chatLogs(staff, other, OTHER_LOG)).status, 403);
  assert.equal((await chatLogs(owner, other, OTHER_LOG)).body.logChannels.chat_logs, OTHER_LOG);
  assert.equal((await setLogs(other, OTHER_LOG)).status, 200);
  assert.deepEqual((await bridge({ guild_id: OTHER, action: "settings" })).body.logChannels, {
    shift_logs: OTHER_LOG, command_logs: "", moderation_logs: OTHER_LOG, chat_logs: OTHER_LOG,
  });
  const homeLogs = (await bridge({ guild_id: HOME, action: "settings" })).body.logChannels;
  assert.equal(homeLogs.shift_logs, HOME_LOG);
  assert.equal(homeLogs.chat_logs, "");
  assert.equal((await chatLogs(owner, other, "")).body.logChannels.chat_logs, "");
  assert.equal((await web(staff, "/api/access" + other)).body.canView, false);
  assert.equal((await web(staff, "/api/access" + home)).body.canView, true);
  assert.equal((await web(staff, "/api/access" + home)).body.canModerate, false);
  assert.equal((await bridge({ guild_id: OTHER, actor_id: STAFF, action: "bans" })).status, 403);
  assert.equal((await bridge({ guild_id: OTHER, actor_id: OUTSIDER, action: "access" })).status, 404);
  assert.equal((await web(staff, "/api/settings" + home)).status, 403);
  assert.ok(discordCalls.every(call => call.method === "GET" && !call.path.includes("/messages")));
});

test("dashboard sign-in and sessions require acceptance of the current website policies", async t => {
  const { session, web, discordCalls } = fixture(t);
  const old = session(OWNER, "d", [HOME], null);
  const missing = await web("", "/auth/discord/url", "POST", { return_to: origin + "/dashboard.html?workspace=erlc" });
  assert.equal(missing.status, 403);
  assert.match(missing.body.error, /accept the current website policies/i);
  assert.equal((await web(old, "/api/access")).status, 401);
  assert.equal(discordCalls.length, 0);
});

test("dashboard commands and signed bot commands use the same tenant checks without message logs", async t => {
  const { session, web, bridge, discordCalls, erlcCalls } = fixture(t);
  const owner = session(OWNER, "a");
  assert.equal((await web(owner, "/api/erlc/key?guild_id=" + OTHER, "POST", { server_key: "other-key" })).status, 200);
  assert.equal((await web(owner, "/api/erlc/key?guild_id=" + HOME, "POST", { server_key: "home-key" })).status, 200);
  assert.equal((await web(owner, "/api/command?guild_id=" + OTHER, "POST", {
    action: "ban", roblox_id: "42", reason: "Test", confirmation: true, senior_ack: true,
  })).status, 200);
  const body = { guild_id: HOME, actor_id: OWNER, action: "unban", roblox_id: "42" };
  const timestamp = String(Math.floor(Date.now() / 1000));
  assert.equal((await bridge(body, { sent: { ...body, guild_id: OTHER } })).status, 401);
  assert.equal((await bridge(body, { timestamp: String(Math.floor(Date.now() / 1000) - 120) })).status, 401);
  assert.equal((await bridge(body, { origin })).status, 403);
  assert.equal((await bridge(body, { timestamp })).status, 200);
  assert.equal((await bridge(body, { timestamp })).status, 409);
  assert.deepEqual(erlcCalls.filter(call => call.path === "/v2/server/command").map(call => call.key), ["other-key", "home-key"]);
  assert.ok(discordCalls.every(call => call.method === "GET" && !call.path.includes("/messages")));
});

test("CommunityDesk settings work without ER:LC and keep ticket access admin-only", async t => {
  const { session, web, bridge, discordCalls, erlcCalls } = fixture(t);
  const owner = session(OWNER, "a");
  const staff = session(STAFF, "b");
  const manager = session(MANAGER, "d");
  const home = "/api/bot/settings?guild_id=" + HOME;
  const other = "/api/bot/settings?guild_id=" + OTHER;
  const modules = { leveling: false, raidProtection: true, shifts: false, ticketAI: false };
  const ticket = { staffRole: ROLE, archiveChannel: OTHER_ARCHIVE };
  assert.equal((await web(staff, other)).status, 403);
  assert.equal((await web(manager, other, "PUT", { modules, ticket })).status, 403);
  assert.equal((await web(manager, other, "PUT", { modules })).status, 200);
  assert.equal((await web(owner, home, "PUT", { modules, ticket })).status, 400);
  assert.equal((await web(owner, other, "PUT", { modules, ticket: { ...ticket, archiveChannel: PUBLIC } })).status, 400);
  assert.equal((await web(owner, other, "PUT", { modules, ticket: { ...ticket, staffRole: MANAGER_ROLE } })).status, 400);
  assert.deepEqual((await web(owner, other, "PUT", { modules, ticket })).body.ticket, ticket);
  assert.equal((await web(manager, other)).body.ticket, null);
  assert.deepEqual((await bridge({ guild_id: OTHER, action: "settings" })).body.botSettings, { modules, ticket });
  assert.equal((await bridge({ guild_id: HOME, action: "settings" })).body.botSettings.modules.leveling, true);
  assert.equal(erlcCalls.length, 0);
  assert.ok(discordCalls.every(call => call.method === "GET"));
});

test("ER:LC session editor requires a connected guild and admin and rejects mismatched or unsafe content", async t => {
  const {web, bridge, session, env} = fixture(t);
  env.DISCORD_BOT_TOKEN = " Bot " + testToken + " ";
  const owner=session(OWNER,"a"), manager=session(MANAGER,"b");
  const path="/api/erlc/session?guild_id=" + OTHER;
  assert.equal((await web(owner,path)).status,409);
  assert.equal((await web(owner,"/api/erlc/key?guild_id="+OTHER,"POST",{server_key:"other-key"})).status,200);
  assert.equal((await web(manager,path)).status,403);
  const data={guildId:OTHER,channel:PUBLIC,hosts:[ROLE],ping:"roles",mentions:[ROLE,ROLE],
    format:"text",title:"",message:"{server} is open with {host} at {time}. Code {code}",color:"#ff5577",
    code:"JOIN",interaction:"button",role:"",poll:{question:"Join?",answers:["Yes","No"],hours:1}};
  for(const change of [{guildId:HOME},{channel:HOME_LOG},{hosts:[HOME]},{role:MANAGER_ROLE},{message:"@everyone"},
    {ping:"here"},{message:"{secret}"},{interaction:"reaction"},{interaction:"wat"},{format:"embed",title:"Hi"}]){
    assert.equal((await web(owner,path,"PUT",{...data,...change})).status,400, JSON.stringify(change));
  }
  assert.equal((await web(owner,path,"PUT",data)).status,200);
  const cfg=(await web(owner,path)).body.config;
  assert.deepEqual(cfg.mentions,[ROLE]);
  assert.deepEqual((await bridge({action:"settings",guild_id:OTHER})).body.session,cfg);
  assert.equal((await bridge({action:"settings",guild_id:HOME})).body.session,null);
  assert.equal((await web(owner,path,"PUT",{guildId:OTHER,enabled:false})).body.config,null);
});

test("Connect & test uses Workers-compatible redirect protection and never replaces a key after a failed check", async t => {
  const {web, session, db} = fixture(t);
  const admin = session(OWNER,"a");
  const path = "/api/erlc/key?guild_id=" + HOME;
  const connect = server_key => web(admin,path,"POST",{server_key});
  const stored = () => db.raw.prepare("SELECT value FROM private_settings WHERE key=?").get("ERLC_SERVER_KEY:"+HOME).value;
  assert.equal((await connect("home-key")).status,200);
  const previous = stored();
  assert.ok(!previous.includes("home-key"));
  const fallback = globalThis.fetch;
  let calls = 0, simulate;
  globalThis.fetch = async (input, options) => {
    if (new URL(input).hostname !== "api.erlc.gg") return fallback(input,options);
    calls++;
    assert.equal(String(input),"https://api.erlc.gg/v2/server");
    assert.equal(options.redirect,"manual");
    assert.equal(options.headers["server-key"],"replacement");
    return simulate();
  };
  for (const bad of ["test key","test\u200bkey","a\nb", {}, 123]) assert.equal((await connect(bad)).status,400);
  assert.equal(calls,0);
  for (const [reply,status,reason] of [
    [()=>Response.redirect("https://example.invalid/",307),502,/redirect/],
    [()=>new Response("<html>challenge</html>"),502,/valid server/],
    [()=>Response.json({code:2002,message:"replacement"},{status:403}),400,/rejected/],
    [()=>Response.json({code:3002,message:"replacement"},{status:400}),503,/offline/],
    [()=>Response.json({code:4001},{status:429}),429,/rate limiting/],
    [()=>{throw new DOMException("replacement","TimeoutError");},504,/too long/],
    [()=>{throw new TypeError("replacement");},502,/could not reach/],
  ]) {
    simulate=reply;
    const result = await connect("replacement");
    assert.equal(result.status,status);
    assert.match(result.body.error,reason);
    assert.doesNotMatch(result.body.error,/replacement/);
    assert.equal(stored(),previous);
  }
  assert.equal(calls,7);
  simulate=()=>Response.json({Name:"My server", CurrentPlayers:0, MaxPlayers:40});
  const result = await connect("replacement");
  assert.deepEqual(result.body,{connected:true,server:{name:"My server",players:0,maxPlayers:40}});
  assert.notEqual(stored(),previous);
  assert.ok(!stored().includes("replacement"));
});

test("signed deploy check exercises keyless ER:LC transport without sending stored credentials", async t => {
  const {web,session,bridge} = fixture(t);
  const admin = session(OWNER,"a");
  await web(admin,"/api/erlc/key?guild_id="+HOME,"POST",{server_key:"home-key"});
  const fallback=globalThis.fetch;
  let calls=0;
  globalThis.fetch=async (input,options) => {
    if (new URL(input).hostname!=="api.erlc.gg") return fallback(input,options);
    calls++;
    assert.equal(options.redirect,"manual");
    assert.deepEqual(options.headers,{accept:"application/json"});
    return Response.json({code:2000},{status:403});
  };
  const check={action:"settings",guild_id:HOME,verifyErlc:true};
  assert.equal((await bridge(check,{origin})).status,403);
  const result=await bridge(check);
  assert.deepEqual(result.body,{cryptoReady:true,erlcReachable:true,upstreamStatus:403});
  assert.equal(calls,1);
});

test("panel links only grant manual moderation in the selected guild and revocation takes effect immediately", async t => {
  const {web,session,erlcCalls,discordCalls} = fixture(t);
  const a=session(OWNER,"a"), b=session(STAFF,"b"), home="?guild_id="+HOME;
  const route= (token,key,body,guildId=HOME) => web(token,"/api/panel/"+key+"?guild_id="+guildId,body?"POST":"GET",
    body ? {guildId,...body}:undefined);
  const original=globalThis.fetch;
  globalThis.fetch=async (url,opts)=>{
    const {hostname}=new URL(url);
    if (!["users.roblox.com","thumbnails.roblox.com"].includes(hostname)) return original(url,opts);
    assert.equal(opts.headers?.authorization,undefined);
    assert.equal(opts.redirect,"manual");
    if (hostname==="thumbnails.roblox.com") return Response.json({data:[
      {targetId:999,state:"Completed",imageUrl:"https://tr.rbxcdn.com/other"},
      {targetId:123,state:"Completed",imageUrl:"https://tr.rbxcdn.com/face"}
    ]});
    return Response.json({data:[{id:123,name:"Real_User",displayName:"Real User"}]});
  };
  assert.equal((await route(b,"logs")).status,403);
  const role={action:"save",name:"Trainee",color:"#79ff9f",discord_id:ROLE,permissions:["warn"]};
  assert.equal((await route(b,"roles",role)).status,403);
  assert.equal((await route(a,"roles",{...role,discord_id:HOME})).status,400);
  assert.equal((await route(a,"roles",{...role,guildId:OTHER})).status,409);
  const result=await route(a,"roles",role);
  assert.equal(result.status,200);
  const id=result.body.roles[0].id;
  assert.equal((await route(a,"roles",role)).status,409);
  const staff=(await web(b,"/api/access"+home)).body;
  assert.deepEqual(staff.panel.permissions,["warn"]);
  assert.equal(staff.canModerate,false);
  assert.equal(staff.canView,false);
  assert.equal((await web(b,"/api/players"+home)).status,403);
  assert.equal((await web(b,"/api/panel/players"+home+"&roster=1")).status,403);
  assert.deepEqual((await web(b,"/api/panel/players"+home+"&q=Real")).body.players,
    [{id:"123",name:"Real_User",displayName:"Real User",headshot:"https://tr.rbxcdn.com/face"}]);
  const payload={action:"create",kind:"warn",target:"123",username:"Fake",reason:"Fail roleplay",actor:OWNER};
  assert.equal((await route(b,"logs",{...payload,kind:"ban"})).status,403);
  const created=(await route(b,"logs",payload)).body.log;
  assert.equal(created.actor,STAFF);
  assert.equal(created.username,"Real_User");
  assert.equal(created.previous,0);
  assert.equal((await route(b,"logs",payload)).body.log.previous,1);
  assert.equal((await route(a,"logs",undefined,OTHER)).body.logs.length,0);
  assert.equal((await route(a,"logs",{action:"delete",id:created.id},OTHER)).status,404);
  assert.equal((await route(b,"logs",{action:"delete",id:created.id})).status,403);
  assert.equal((await route(a,"logs",{action:"edit",id:created.id,reason:"Updated"})).status,200);
  assert.equal((await route(a,"logs",{action:"hide",id:created.id,hidden:true})).status,200);
  assert.equal((await route(b,"logs")).body.logs.length,1);
  assert.equal((await route(a,"logs",{action:"reset",target:"123"})).status,200);
  assert.equal((await route(b,"logs",payload)).body.log.previous,0);
  const bolo=(await route(a,"logs",{...payload,kind:"bolo"})).body.log;
  assert.equal((await route(a,"logs",{action:"complete",id:bolo.id})).status,200);
  assert.equal((await route(a,"logs",{action:"complete",id:bolo.id})).status,404);
  assert.equal((await route(a,"roles",{action:"delete",id})).status,200);
  assert.equal((await route(b,"logs")).status,403);
  assert.equal(erlcCalls.length,0);
  assert.ok(discordCalls.every(call=>call.method==="GET"));
});

test("shift timers reject invalid transitions and respect server boundaries",async t=>{
  const {session,web}=fixture(t), owner=session(OWNER,"a");
  const request=(action,guild=HOME)=>web(owner,"/api/panel/shifts?guild_id="+guild,"POST",{action,guildId:guild});
  assert.equal((await request("break")).status,409);
  assert.ok((await request("start")).body.mine.started);
  assert.equal((await request("start")).status,409);
  assert.equal((await request("break",OTHER)).status,409);
  assert.ok((await request("break")).body.mine.paused);
  assert.equal((await request("resume")).body.mine.paused,null);
  assert.equal((await request("end")).body.mine.started,null);
  assert.equal((await request("end")).status,409);
});

test("saved sign-in is origin-bound, outlives only the short token and is revoked at sign-out",async t=>{
  const {env,session,web,db}=fixture(t), owner=session(OWNER,"a");
  function cookieRequest(path, cookie, method="GET", from=origin, token="") {
    return worker.fetch(new Request("https://worker.local/api/"+path,{method,headers:{cookie,origin:from,
      ...(token?{authorization:"Bearer "+token}:{})}}),env);
  }
  const login=await cookieRequest("session/remember","","POST",origin,owner);
  assert.equal(login.status,200);
  assert.equal(login.headers.get("access-control-allow-credentials"),"true");
  const raw=login.headers.get("set-cookie");
  assert.match(raw,/Secure; HttpOnly; SameSite=None; Partitioned/);
  const cookie=raw.split(";")[0];
  assert.equal((await cookieRequest("access",cookie,"GET","https://untrusted.invalid")).status,403);
  assert.equal((await cookieRequest("access",cookie,"GET","")).status,401);
  assert.equal((await cookieRequest("access","")).status,401);
  assert.equal((await cookieRequest("session/saved",cookie)).status,200);
  db.raw.prepare("UPDATE dashboard_sessions SET expires_at=1").run();
  assert.equal((await web(owner,"/api/access")).status,401);
  assert.equal((await cookieRequest("access",cookie)).status,200);
  const out=await cookieRequest("logout",cookie,"POST");
  assert.match(out.headers.get("set-cookie"),/Max-Age=0/);
  assert.equal((await cookieRequest("access",cookie)).status,401);
});

test("session polls are separate from startup and validate reaction permissions",async t=>{
  const {web,session,bridge}=fixture(t), owner=session(OWNER,"a");
  const poll={question:"Can you join?",answers:["Yes","No"],hours:1};
  const data={guildId:HOME,channel:HOME_LOG,hosts:[],format:"text",message:"Session",color:"#123456",
    ping:"none",interaction:"button",poll};
  const path="/api/erlc/session?guild_id="+HOME;
  assert.equal((await web(owner,"/api/erlc/key?guild_id="+HOME,"POST",{server_key:"home-key"})).status,200);
  assert.equal((await web(owner,path,"PUT",{...data,channel:PUBLIC,interaction:"reaction",emoji:"✅"})).status,400);
  for(const values of [{hours:0},{answers:["Yes"]},{answers:["Yes","yes "]},{question:"@everyone"},{answers:["Go","{code}"]}])
    assert.equal((await web(owner,path,"PUT",{...data,poll:{...poll,...values}})).status,400);
  const saved=await web(owner,path,"PUT",data);
  assert.deepEqual(saved.body.config?.poll,poll,JSON.stringify(saved.body.error));
  assert.deepEqual((await bridge({action:"settings",guild_id:HOME})).body.session.poll,poll);
  const startupOnly=(await web(owner,path,"PUT",{...data,poll:null})).body.config;
  assert.equal(startupOnly.poll,null);
  assert.equal(startupOnly.interaction,"none");
  assert.equal(startupOnly.role,"");
});
