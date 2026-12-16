import { moderation } from "./moderation.js";
const DISCORD_API = "https://discord.com/api/v10";
const ERLC_API = "https://api.erlc.gg";
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const DEFAULT_STAFF_ROLE = "1568344466375442604";
const DEFAULT_HR_ROLE = "1568344448612569119";
const SNOWFLAKE = /^\d{15,22}$/;
const ADMINISTRATOR = 1n << 3n;
const MANAGE_GUILD = 1n << 5n;
const VIEW_CHANNEL = 1n << 10n;
const SEND_MESSAGES = 1n << 11n;
const ROLE_GRANTS = ["monitor", "moderate", "ban"];
const LOG_CHANNELS = ["shift_logs", "command_logs", "moderation_logs", "chat_logs"];
const BOT_MODULES = ["leveling", "raidProtection", "shifts", "ticketAI"];
const ARCHIVE_PERMISSIONS = 1n << 14n | 1n << 15n | 1n << 16n;
const BOT_BRIDGE_PATH = "/internal/discord/erlc";
const SAVED_TTL = 30 * 24 * 60 * 60 * 1000;
const SESSION_TTL = 6 * 60 * 60 * 1000;
const SITE_POLICY_VERSION = "2026-12-11";
const JOIN_CODE_TTL = 7 * 24 * 60 * 60 * 1000;
const JOIN_CODE_LIMIT = 50;
const encoder = new TextEncoder();

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function serverPlayers(env, guildId) {
  return normalizePlayers(await erlcRequest(env, guildId, "/v1/server/players"));
}
const panel = moderation({ HttpError, sessionConfig, readJson, json, roster:serverPlayers });

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "same-origin",
      ...headers,
    },
  });
}

async function readBody(request, maxBytes = 4096) {
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > maxBytes) throw new HttpError(413, "The request is too large.");
  if (!(request.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "Send this request as JSON.");
  }
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel();
      throw new HttpError(413, "The request is too large.");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new HttpError(400, "Request body must be valid UTF-8 JSON."); }
}

function jsonObject(text) {
  const body = parseJson(text, null);
  if (!plainObject(body)) throw new HttpError(400, "Invalid request body.");
  return body;
}

async function readJson(request, maxBytes = 4096) {
  return jsonObject(await readBody(request, maxBytes));
}

function turnstileConfigured(env) {
  return Boolean(String(env.TURNSTILE_SITE_KEY || "").trim() && String(env.TURNSTILE_SECRET_KEY || "").trim());
}

async function verifyTurnstile(env, token, expectedAction) {
  const siteKey = String(env.TURNSTILE_SITE_KEY || "").trim();
  const secret = String(env.TURNSTILE_SECRET_KEY || "").trim();
  if (!siteKey || !secret) throw new HttpError(503, "Cloudflare bot verification is not configured. The owner must finish Turnstile setup before continuing.");
  const responseToken = String(token || "").trim();
  if (!responseToken || responseToken.length > 2048 || /[\r\n\u0000-\u001f]/.test(responseToken)) {
    throw new HttpError(400, "Complete the Cloudflare bot check and try again.");
  }
  let response;
  try {
    response = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: responseToken, idempotency_key: randomHex(16) }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new HttpError(503, "Cloudflare bot verification is temporarily unavailable. Please try again.");
  }
  const result = parseJson(await response.text(), {});
  const allowedHostnames = new Set(["potentialmillionaires.xyz", "www.potentialmillionaires.xyz"]);
  if (!response.ok || result.success !== true || !allowedHostnames.has(String(result.hostname || "")) || String(result.action || "") !== expectedAction) {
    throw new HttpError(403, "Cloudflare could not verify this request. Complete a fresh bot check and try again.");
  }
}

function html(message, status = 400) {
  const safe = String(message).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
  return new Response("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><title>Discord sign-in</title><main style='font:16px system-ui;max-width:620px;margin:12vh auto;padding:28px;background:#171d26;color:#f2f5f8;border-radius:16px'><h1>Sign-in needs attention</h1><p>" + safe + "</p><p><a style='color:#c8f06a' href='https://potentialmillionaires.xyz/dashboard.html'>Return to the Potential Millionaires dashboard</a></p><p>Need help? Email <a style='color:#c8f06a' href='mailto:potentialmillionairesofficial@gmail.com'>potentialmillionairesofficial@gmail.com</a>.</p></main>", {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

function allowedOrigins(env) {
  const configured = String(env.ALLOWED_SITE_ORIGINS || "https://potentialmillionaires.xyz,https://www.potentialmillionaires.xyz");
  return new Set(configured.split(",").map(value => value.trim()).filter(Boolean));
}

function corsHeaders(request, env) {
  const origin = request.headers.get("origin") || "";
  const allowed = allowedOrigins(env);
  const headers = { vary: "Origin", "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS", "access-control-allow-headers": "Authorization, Content-Type", "access-control-max-age": "86400" };
  if (allowed.has(origin)) {
    headers["access-control-allow-origin"] = origin;
    if (new URL(request.url).pathname.startsWith("/api/")) headers["access-control-allow-credentials"] = "true";
  }
  return headers;
}

function safeMessage(value, env) {
  let result = String(value || "");
  for (const secret of [env.DISCORD_BOT_TOKEN, env.DISCORD_OAUTH_CLIENT_SECRET, env.ERLC_KEY_ENCRYPTION_SECRET]) {
    if (secret) result = result.split(String(secret)).join("[redacted]");
  }
  return result.replaceAll("@", "@\u200b").replaceAll("`", "ˋ").slice(0, 500);
}

function parseJson(text, fallback = {}) {
  try { return text ? JSON.parse(text) : fallback; } catch { return fallback; }
}

function plainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function bytesToHex(bytes) {
  return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, "0")).join("");
}

function randomHex(byteCount) {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

async function sha256Hex(value) {
  return bytesToHex(await crypto.subtle.digest("SHA-256", encoder.encode(String(value))));
}

function bytesToBase64(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value) {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

async function encryptionKey(env) {
  const secret = String(env.ERLC_KEY_ENCRYPTION_SECRET || "");
  if (secret.length < 32) throw new HttpError(503, "The owner must configure the ERLC_KEY_ENCRYPTION_SECRET backend secret before connecting ER:LC.");
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptServerKey(env, value) {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await encryptionKey(env), encoder.encode(value));
  return JSON.stringify({ iv: bytesToBase64(iv), ciphertext: bytesToBase64(ciphertext) });
}

async function decryptServerKey(env, packed) {
  const record = parseJson(packed, null);
  if (!record || !record.iv || !record.ciphertext) throw new HttpError(503, "The saved ER:LC key could not be read. Ask the owner to reconnect it.");
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: base64ToBytes(record.iv) }, await encryptionKey(env), base64ToBytes(record.ciphertext));
    return new TextDecoder().decode(plain);
  } catch {
    throw new HttpError(503, "The ER:LC key could not be decrypted. Restore the original encryption secret or reconnect the key.");
  }
}

async function requireDatabase(env) {
  if (!env.DB) throw new HttpError(503, "The backend database is not configured. Follow worker/README.md to bind the D1 database.");
}

async function discordRequest(path, token, scheme = "Bot", options = {}) {
  const response = await fetch(DISCORD_API + path, {
    ...options,
    headers: { authorization: scheme + " " + token, accept: "application/json", ...(options.headers || {}) },
    signal: AbortSignal.timeout(12000),
  });
  const bodyText = await response.text();
  const body = parseJson(bodyText, {});
  if (!response.ok) {
    const status = response.status === 404 ? 404 : response.status === 401 || response.status === 403 ? 503 : 502;
    let message;
    if (response.status === 404) {
      message = "The Discord account is not in the configured server.";
    } else if (response.status === 401 && scheme === "Bot") {
      message = "The dashboard could not authenticate its Discord bot (HTTP 401). Please contact the site owner. Your Discord account is unaffected.";
    } else if (response.status === 403 && scheme === "Bot") {
      message = "Discord denied the dashboard bot access (HTTP 403). Confirm that the bot is in the configured server and can access server membership.";
    } else if (response.status === 401) {
      message = "Discord rejected this sign-in token (HTTP 401). Return to the dashboard and start a fresh sign-in.";
    } else if (response.status === 403) {
      message = "Discord denied this sign-in (HTTP 403). Return to the dashboard and start a fresh sign-in.";
    } else {
      message = "Discord API returned HTTP " + response.status + ". Try again later.";
    }
    throw new HttpError(status, message);
  }
  return body;
}

function discordToken(env) {
  return String(env.DISCORD_BOT_TOKEN || "").trim().replace(/^Bot\s+/i, "").trim();
}

async function botRequest(env, path, options = {}) {
  const token = discordToken(env);
  if (!token) throw new HttpError(503, "Add DISCORD_BOT_TOKEN as a private backend secret before enabling Discord membership checks.");
  return discordRequest(path, token, "Bot", options);
}

function homeGuildId(env) {
  const id = String(env.DISCORD_GUILD_ID || "").trim();
  if (!SNOWFLAKE.test(id)) throw new HttpError(503, "Configure the home Discord server ID.");
  return id;
}

function permissionBits(value) {
  return typeof value === "string" && /^\d{1,32}$/.test(value) ? BigInt(value) : 0n;
}

function guildPermissions(guild, member) {
  const ids = new Set([guild.id, ...member.roles]);
  return guild.roles.reduce((bits, role) => ids.has(role.id) ? bits | permissionBits(role.permissions) : bits, 0n);
}

async function privateSetting(env, key) {
  return env.DB.prepare("SELECT value FROM private_settings WHERE key = ?").bind(key).first();
}

async function writePrivateSetting(env, key, value) {
  return env.DB.prepare("INSERT INTO private_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(key, value, Date.now()).run();
}

async function readGuildSettings(env, guildId) {
  const row = await privateSetting(env, "GUILD_SETTINGS:" + guildId);
  const parsed = parseJson(row?.value, null);
  const settings = plainObject(parsed) ? parsed : {};
  const rolePermissions = plainObject(settings.rolePermissions) ? settings.rolePermissions : {};
  const logChannels = Object.fromEntries(LOG_CHANNELS.map(key => {
    const id = settings.logChannels?.[key];
    return [key, typeof id === "string" && SNOWFLAKE.test(id) ? id : ""];
  }));
  return { rolePermissions, logChannels };
}

async function fetchGuild(env, id) {
  if (typeof id !== "string" || !SNOWFLAKE.test(id)) throw new HttpError(400, "Select a valid Discord server.");
  const guild = await botRequest(env, "/guilds/" + id);
  if (guild.id !== id || !SNOWFLAKE.test(guild.owner_id || "") || !Array.isArray(guild.roles)) {
    throw new HttpError(503, "Could not verify the Discord server.");
  }
  return guild;
}

function discordAvatar(guildId, member) {
  const {id, avatar, discriminator} = member.user;
  const cdn = "https://cdn.discordapp.com/";
  const valid = hash => /^(?:a_)?[a-f0-9]{32}$/i.test(hash);
  if (valid(member.avatar)) return cdn+"guilds/"+guildId+"/users/"+id+"/avatars/"+member.avatar+".webp?size=128";
  if (valid(avatar)) return cdn+"avatars/"+id+"/"+avatar+".webp?size=128";
  const index = Number(discriminator) ? Number(discriminator)%5 : (BigInt(id)>>22n)%6n;
  return cdn+"embed/avatars/"+index+".png";
}

async function guildAccess(env, id, userId, userName = "", { dashboard = true } = {}) {
  const [guild, member] = await Promise.all([
    fetchGuild(env, id),
    botRequest(env, "/guilds/" + id + "/members/" + userId),
  ]);
  if (member.user?.id !== userId || !Array.isArray(member.roles)) {
    throw new HttpError(403, "Could not verify your membership in this Discord server.");
  }

  const isHome = id === homeGuildId(env);
  const isOwner = userId === guild.owner_id;
  const bits = guildPermissions(guild, member);
  const canManageSettings = isOwner || Boolean(bits & (ADMINISTRATOR | MANAGE_GUILD));
  const { rolePermissions, logChannels } = await readGuildSettings(env, id);
  const roleIds = new Set(guild.roles.map(role => role.id));
  const memberRoles = member.roles.filter(roleId => roleIds.has(roleId) && roleId !== id);
  const grants = new Set();
  for (const roleId of memberRoles) {
    const assigned = rolePermissions[roleId];
    if (Array.isArray(assigned)) for (const grant of assigned) if (ROLE_GRANTS.includes(grant)) grants.add(grant);
  }

  const seniorRole = isHome && memberRoles.includes(String(env.DISCORD_HR_ROLE_ID || DEFAULT_HR_ROLE));
  const staffRole = seniorRole || (isHome && memberRoles.includes(String(env.DISCORD_STAFF_ROLE_ID || DEFAULT_STAFF_ROLE)));
  const homeApproved = dashboard && isHome && !canManageSettings && Boolean(
    await env.DB.prepare("SELECT user_id FROM approved_moderators WHERE user_id = ?").bind(userId).first()
  );
  const isPending = dashboard && isHome && !canManageSettings && !homeApproved && !grants.size && Boolean(
    await env.DB.prepare("SELECT user_id FROM moderator_requests WHERE user_id = ?").bind(userId).first()
  );

  const canSenior = canManageSettings || grants.has("ban") || (seniorRole && (!dashboard || homeApproved));
  const canModerate = canSenior || grants.has("moderate") || (staffRole && (!dashboard || homeApproved));
  const canView = canModerate || grants.has("monitor") || homeApproved;
  return {
    user: { id: userId, name: String(userName || member.user.global_name || member.user.username || "Discord member"),
      avatar: discordAvatar(id, member) },
    guild,
    member,
    isHome,
    isOwner,
    isPending,
    isApproved: canView,
    canView,
    canModerate,
    canSenior,
    canManageSettings,
    hasStaffRole: staffRole,
    hasSeniorRole: seniorRole,
    logChannels,
    rolePermissions,
  };
}

function savedCookie(secret = "") {
  return "__Host-pm_session="+secret+"; Max-Age="+(secret ? SAVED_TTL/1000 : 0)+"; Path=/; Secure; HttpOnly; SameSite=None; Partitioned";
}
function bearer(request) {
  return /^Bearer\s+([a-f0-9]{64})$/i.exec(request.headers.get("authorization") || "")?.[1];
}
async function savedHash(request,env) {
  const origin = request.headers.get("origin");
  if (!allowedOrigins(env).has(origin)) return null;
  const secret = /(?:^|;\s*)__Host-pm_session=([a-f0-9]{64})(?:;|$)/i.exec(request.headers.get("cookie") || "")?.[1];
  return secret ? sha256Hex(origin+"|"+secret) : null;
}
async function rememberLogin(request,env) {
  const token = bearer(request);
  if (!token) throw new HttpError(401,"Sign in with Discord first.");
  const secret = randomHex(32), now=Date.now();
  const hash = await sha256Hex(request.headers.get("origin")+"|"+secret);
  // Preserve the short lifetime of the redirect token even for remembered devices.
  const row = await env.DB.prepare("UPDATE dashboard_sessions SET remember_hash=?, remember_until=? "+
    "WHERE token_hash=? AND expires_at>? AND policy_version=? AND remember_hash IS NULL RETURNING user_id")
    .bind(hash, now+SAVED_TTL, await sha256Hex(token), now, SITE_POLICY_VERSION).first();
  if (!row) throw new HttpError(401,"Sign in again to remember this device.");
  return json({saved:true},200,{"set-cookie":savedCookie(secret)});
}

async function getSession(request, env) {
  await requireDatabase(env);
  const authorization = request.headers.has("authorization");
  const token = bearer(request);
  const hash = authorization ? token && await sha256Hex(token) : await savedHash(request,env);
  if (!hash) throw new HttpError(401, "Sign in with Discord to continue.");
  const where = authorization ? "token_hash=? AND expires_at>?" : "remember_hash=? AND remember_until>?";
  const row = await env.DB.prepare("SELECT user_id, username, guilds_json, policy_version FROM dashboard_sessions WHERE "+where)
    .bind(hash,Date.now()).first();
  if (!row) throw new HttpError(401, "Your dashboard session expired. Sign in with Discord again.");
  if (row.policy_version !== SITE_POLICY_VERSION) {
    throw new HttpError(401, "Accept the current website policies and sign in again.");
  }
  const persistedGuilds = parseJson(row.guilds_json, null);
  const guilds = Array.isArray(persistedGuilds) ? persistedGuilds : [];
  const home = homeGuildId(env);
  const selected = new URL(request.url).searchParams.get("guild_id");
  const guildId = selected ?? (guilds.some(guild => guild.id === home) ? home : guilds[0]?.id || home);
  if (!SNOWFLAKE.test(guildId)) throw new HttpError(400, "Select a valid Discord server.");
  if (!guilds.some(guild => guild.id === guildId) && !(guilds.length === 0 && guildId === home)) {
    throw new HttpError(403, "Sign in again to select that Discord server.");
  }
  const session = await guildAccess(env, guildId, String(row.user_id), row.username);
  session.guilds = guilds.length ? guilds : [{ id: session.guild.id, name: session.guild.name }];
  return session;
}

async function requireAccess(request, env) {
  const session = await getSession(request, env);
  if (!session.canView) throw new HttpError(403, "Ask this Discord server's admins to grant ER:LC dashboard access.");
  return session;
}

async function requireModerator(request, env) {
  const session = await requireAccess(request, env);
  if (!session.canModerate) throw new HttpError(403, "Your role needs the ER:LC moderation permission.");
  return session;
}

async function requireSettings(request, env) {
  const session = await getSession(request, env);
  if (!session.canManageSettings) throw new HttpError(403, "Managing this dashboard requires Manage Server.");
  return session;
}

async function requireOwner(request, env) {
  const session = await getSession(request, env);
  if (!session.isHome || !session.isOwner) throw new HttpError(403, "Only the home Discord server owner manages join codes and approvals.");
  return session;
}

function accessSummary(session) {
  const status = session.isOwner ? "owner" : session.canView ? "approved" : session.isPending ? "pending" : session.isHome ? "join_required" : "forbidden";
  const commandPermissions = {
    monitor: session.canView,
    moderate: session.canModerate,
    ban: session.canSenior,
  };
  return {
    user: session.user,
    status,
    canView: session.canView,
    canModerate: session.canModerate,
    canSenior: session.canSenior,
    isOwner: session.isOwner,
    hasStaffRole: session.hasStaffRole,
    hasSeniorRole: session.hasSeniorRole,
    guildName: session.guild.name,
    guildId: session.guild.id,
    guilds: session.guilds,
    usesJoinCodes: session.isHome,
    canManageSettings: session.canManageSettings,
    canConfigureSessions: session.isOwner || Boolean(guildPermissions(session.guild, session.member) & ADMINISTRATOR),
    commandPermissions,
  };
}


async function createDiscordLoginUrl(request, env, body) {
  if (body.policy_version !== SITE_POLICY_VERSION) {
    throw new HttpError(403, "Review and accept the current website policies before signing in.");
  }
  await requireDatabase(env);
  const clientId = String(env.DISCORD_OAUTH_CLIENT_ID || "1568360900648243281").trim();
  const clientSecret = String(env.DISCORD_OAUTH_CLIENT_SECRET || "").trim();
  const apiOrigin = new URL(request.url).origin;
  if (!clientId || !clientSecret) throw new HttpError(503, "The owner must configure DISCORD_OAUTH_CLIENT_SECRET in the backend before Discord sign-in can work.");
  const returnTo = String(body.return_to || "");
  let target;
  try { target = new URL(returnTo); } catch { throw new HttpError(400, "The dashboard return URL is invalid."); }
  const workspace = target.searchParams.get("workspace");
  if (!allowedOrigins(env).has(target.origin) || target.pathname !== "/dashboard.html" || target.username
      || target.password || target.hash || (target.search && (!["bot", "erlc"].includes(workspace)
      || [...target.searchParams].length !== 1))) {
    throw new HttpError(400, "The dashboard return URL is not on the approved site list.");
  }
  await verifyTurnstile(env, body.turnstile_token, "dashboard_login");
  const state = randomHex(24);
  await env.DB.prepare("INSERT INTO oauth_states (state_hash, return_to, expires_at, consumed_at, policy_version) VALUES (?, ?, ?, NULL, ?)")
    .bind(await sha256Hex(state), target.href, Date.now() + 10 * 60 * 1000, SITE_POLICY_VERSION).run();
  const redirectUri = apiOrigin + "/auth/discord/callback";
  const authorize = new URL("https://discord.com/oauth2/authorize");
  authorize.searchParams.set("client_id", clientId);
  authorize.searchParams.set("redirect_uri", redirectUri);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", "identify guilds");
  authorize.searchParams.set("state", state);
  return { url: authorize.toString() };
}

async function discordOAuthCallback(request, env) {
  const url = new URL(request.url);
  if (url.searchParams.has("error")) return html("Discord sign-in was cancelled. Return to the dashboard and try again.");
  const state = String(url.searchParams.get("state") || "");
  const code = String(url.searchParams.get("code") || "");
  if (!/^[a-f0-9]{48}$/i.test(state) || !code) return html("Discord did not return a valid sign-in response.");
  await requireDatabase(env);
  const now = Date.now();
  const stateRow = await env.DB.prepare("UPDATE oauth_states SET consumed_at = ? WHERE state_hash = ? AND consumed_at IS NULL AND expires_at > ? RETURNING return_to, policy_version").bind(now, await sha256Hex(state), now).first();
  if (!stateRow) return html("This Discord sign-in request expired or was already used. Start a new sign-in from the dashboard.");
  if (stateRow.policy_version !== SITE_POLICY_VERSION) return html("Accept the current website policies and start a new Discord sign-in.", 403);
  const clientId = String(env.DISCORD_OAUTH_CLIENT_ID || "1568360900648243281").trim();
  const clientSecret = String(env.DISCORD_OAUTH_CLIENT_SECRET || "").trim();
  const apiOrigin = url.origin;
  const redirectUri = apiOrigin + "/auth/discord/callback";
  const form = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri });
  const clientCredentials = btoa(clientId + ":" + clientSecret);
  const tokenResponse = await fetch(DISCORD_API + "/oauth2/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", authorization: "Basic " + clientCredentials }, body: form, signal: AbortSignal.timeout(12000) });
  const tokenBody = parseJson(await tokenResponse.text(), {});
  if (!tokenResponse.ok || !tokenBody.access_token) {
    const knownErrors = new Set(["invalid_client", "invalid_grant", "invalid_request", "unauthorized_client", "unsupported_grant_type"]);
    const reportedError = String(tokenBody.error || "").toLowerCase();
    const safeError = knownErrors.has(reportedError) ? reportedError : "unknown_error";
    if (safeError === "invalid_client") {
      return html("Discord rejected the dashboard OAuth client credentials (invalid_client). The owner must update the GitHub Actions secret DISCORD_OAUTH_CLIENT_SECRET with the OAuth2 Client Secret for application " + clientId + ", then redeploy. This is separate from the Discord bot token.", 502);
    }
    return html("Discord rejected the OAuth code exchange (HTTP " + tokenResponse.status + "; " + safeError + "). Start a fresh sign-in from the dashboard.");
  }
  const profile = await discordRequest("/users/@me", tokenBody.access_token, "Bearer");
  const userId = String(profile.id || "");
  if (!/^\d{15,22}$/.test(userId)) return html("Discord did not return a valid account ID.");
  const memberGuilds = await discordRequest("/users/@me/guilds?limit=200", tokenBody.access_token, "Bearer");
  if (!Array.isArray(memberGuilds)) throw new HttpError(503, "Discord could not verify your server list.");
  const candidateIds = new Set(memberGuilds.map(guild => guild.id).filter(id => SNOWFLAKE.test(id)));
  const guilds = [];
  let after = "";
  while (candidateIds.size) {
    const installed = await botRequest(env, "/users/@me/guilds?limit=200" + (after ? "&after=" + after : ""));
    if (!Array.isArray(installed)) throw new HttpError(503, "Discord could not verify where the bot is installed.");
    for (const guild of installed) {
      if (candidateIds.delete(guild.id)) guilds.push({ id: guild.id, name: String(guild.name || "Discord server").slice(0, 100) });
    }
    const next = installed.at(-1)?.id;
    if (installed.length < 200 || !SNOWFLAKE.test(next || "") || (after && BigInt(next) <= BigInt(after))) break;
    after = next;
  }
  if (!guilds.length) return html("You need to belong to a Discord server where the bot is installed.", 403);
  const sessionToken = randomHex(32);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM dashboard_sessions WHERE COALESCE(remember_until, expires_at) <= ?").bind(now),
    env.DB.prepare("DELETE FROM oauth_states WHERE expires_at <= ?").bind(now),
    env.DB.prepare("INSERT INTO dashboard_sessions (token_hash, user_id, username, created_at, expires_at, guilds_json, policy_version) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(await sha256Hex(sessionToken), userId, String(profile.global_name || profile.username || "Discord member").slice(0, 80), now, now + SESSION_TTL, JSON.stringify(guilds), stateRow.policy_version),
  ]);
  const target = new URL(String(stateRow.return_to));
  target.hash = "pm_session=" + encodeURIComponent(sessionToken) + "&panel=join";
  return Response.redirect(target.toString(), 302);
}

function pick(object, names, fallback = null) {
  for (const name of names) if (object && object[name] !== undefined && object[name] !== null) return object[name];
  return fallback;
}

function normalizePlayers(payload) {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap(item => {
    let raw = typeof item === "string" ? item : pick(item, ["Player", "player", "Username", "Name"], "");
    if (raw && typeof raw === "object") raw = pick(raw, ["Username", "Name"], "");
    const match = String(raw || "").trim().match(/^(.+):([0-9]{1,20})$/);
    if (!match || !/^[A-Za-z0-9_]{1,20}$/.test(match[1].trim())) return [];
    return [{ name: match[1].trim(), id: match[2], team: typeof item === "string" ? "" : String(pick(item, ["Team"], "")).slice(0, 50), permission: typeof item === "string" ? "" : String(pick(item, ["Permission"], "")).slice(0, 40) }];
  });
}

function normalizeBans(payload) {
  let value = payload;
  const out = [];
  if (value && !Array.isArray(value) && typeof value === "object") {
    const nested = pick(value, ["Bans", "bans"], null);
    if (nested && (Array.isArray(nested) || typeof nested === "object")) value = nested;
    else {
      for (const [id, name] of Object.entries(value)) if (/^[0-9]{1,20}$/.test(id)) out.push({ id, name: String(name).slice(0, 80) });
      return out;
    }
  }
  if (Array.isArray(value)) for (const item of value) {
    if (typeof item === "string") {
      const match = item.trim().match(/^(.+):([0-9]{1,20})$/);
      if (match) out.push({ name: match[1].slice(0, 80), id: match[2] });
    } else if (item && typeof item === "object") {
      const id = String(pick(item, ["PlayerId", "UserId", "Id"], ""));
      if (/^[0-9]{1,20}$/.test(id)) out.push({ id, name: String(pick(item, ["PlayerName", "Username", "Name"], "Unknown")).slice(0, 80) });
    }
  }
  else if (value && typeof value === "object") for (const [id, name] of Object.entries(value)) if (/^[0-9]{1,20}$/.test(id)) out.push({ id, name: String(name).slice(0, 80) });
  return out;
}

function serverSummary(payload) {
  const rawPlayers = pick(payload, ["CurrentPlayers", "Players"], null);
  const players = Array.isArray(rawPlayers) ? rawPlayers.length : rawPlayers !== null && Number.isFinite(Number(rawPlayers)) ? Number(rawPlayers) : null;
  const maxPlayers = Number(pick(payload, ["MaxPlayers"], NaN));
  return { name: String(pick(payload, ["Name", "ServerName"], "ER:LC private server")).slice(0, 100), players, maxPlayers: Number.isFinite(maxPlayers) ? maxPlayers : null };
}

async function savedServerKey(env, guildId) {
  const tenantKey = await privateSetting(env, "ERLC_SERVER_KEY:" + guildId);
  // The key written before multiple servers were supported belongs only to the home guild.
  if (!tenantKey && guildId === homeGuildId(env)) return privateSetting(env, "ERLC_SERVER_KEY");
  return tenantKey;
}

async function erlcFetch(path, key, options = {}) {
  // The pinned Workers runtime supports "manual". Never forward server-key to a redirect.
  try {
    const response = await fetch(ERLC_API + path, {
      ...options,
      redirect: "manual",
      headers: { ...(key ? { "server-key": key } : {}), accept: "application/json",
        ...(options.body ? { "content-type": "application/json" } : {}) },
      signal: AbortSignal.timeout(15000),
    });
    if (response.status >= 300 && response.status < 400) {
      throw new HttpError(502, "ER:LC returned a redirect. The dashboard stopped without forwarding the key.");
    }
    const data = parseJson(await response.text(), null);
    return { status: response.status, ok: response.ok, data };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error?.name === "TimeoutError" || error?.name === "AbortError")
      throw new HttpError(504, "ER:LC took too long to respond. Check the server status and try again.");
    throw new HttpError(502, "The dashboard could not reach ER:LC. Check the server status and try again.");
  }
}

async function erlcRequest(env, guildId, path, options = {}, overrideKey = "") {
  const record = overrideKey ? null : await savedServerKey(env, guildId);
  if (!overrideKey && !record) {
    throw new HttpError(503, "This Discord server has no ER:LC connection. Ask a server manager to connect it on the dashboard.");
  }
  const key = overrideKey || await decryptServerKey(env, record.value);
  const { status, ok, data } = await erlcFetch(path, key, options);
  // Only surface known causes. The upstream response can contain private details.
  const code = Number(data?.code);
  if (status === 429 || code === 4001) throw new HttpError(429, "ER:LC is rate limiting requests. Wait a moment before trying again.");
  if (code === 3002) throw new HttpError(503, "This ER:LC server is offline. Join the private server in Roblox, then try again.");
  if (code === 1001) throw new HttpError(503, "ER:LC could not reach the Roblox server. Check that the server is running.");
  if (code === 2003 || code === 2005) throw new HttpError(503, "ER:LC requires the dashboard operator to check its application access (code " + code + ").");
  if (code === 2004) throw new HttpError(403, "ER:LC has suspended API access for this key. Contact ER:LC support.");
  if (code === 2001 || code === 2002) throw new HttpError(400, "ER:LC rejected the server key. Check that it is current and that you copied the whole key.");
  if (code === 2000) throw new HttpError(502, "ER:LC did not receive a server key. Please contact the dashboard owner.");
  if (!ok || (plainObject(data) && data.code != null && data.message)) {
    if (status === 401 || status === 403) throw new HttpError(403, "ER:LC denied access. Check this server's API permissions.");
    throw new HttpError(502, "ER:LC could not complete the request (HTTP " + status + "). Try again later.");
  }
  if (path === "/v2/server" && (!plainObject(data) || typeof (data.Name ?? data.ServerName) !== "string"
      || !(data.Name ?? data.ServerName).trim())) {
    throw new HttpError(502, "ER:LC did not return valid server information. Check the server status and retry.");
  }
  return data ?? {};
}

function channelBits(guild, channel, member) {
  let bits = guildPermissions(guild, member);
  if (member.user.id === guild.owner_id || bits & ADMINISTRATOR) return VIEW_CHANNEL | SEND_MESSAGES | ARCHIVE_PERMISSIONS | (1n<<6n) | (1n<<17n);
  const overwrites = Array.isArray(channel.permission_overwrites) ? channel.permission_overwrites : [];
  function apply(deny, allow) {
    bits = (bits & ~deny) | allow;
  }
  const everybody = overwrites.find(row => row.id === guild.id && row.type === 0);
  if (everybody) apply(permissionBits(everybody.deny), permissionBits(everybody.allow));
  let deny = 0n;
  let allow = 0n;
  const roles = new Set(member.roles);
  for (const row of overwrites) {
    if (row.type === 0 && roles.has(row.id)) {
      deny |= permissionBits(row.deny);
      allow |= permissionBits(row.allow);
    }
  }
  apply(deny, allow);
  const individual = overwrites.find(row => row.type === 1 && row.id === member.user.id);
  if (individual) apply(permissionBits(individual.deny), permissionBits(individual.allow));
  return bits;
}

async function settingsChoices(env, session, forSession = false) {
  const bot = await botRequest(env, "/users/@me");
  if (!SNOWFLAKE.test(bot.id || "")) throw new HttpError(503, "Could not verify the dashboard bot.");
  const guild = session.guild;
  const [channels, member] = await Promise.all([
    botRequest(env, "/guilds/" + guild.id + "/channels"),
    botRequest(env, "/guilds/" + guild.id + "/members/" + bot.id),
  ]);
  if (!Array.isArray(channels) || !Array.isArray(member.roles) || member.user?.id !== bot.id
      || !guild.roles.some(role => role.id === guild.id)) {
    throw new HttpError(503, "Could not verify this Discord server's channels.");
  }
  const toOption = record => ({ id: record.id, name: String(record.name || "").slice(0, 100) });
  if (forSession) {
    const links = await env.DB.prepare("SELECT discord_id FROM panel_roles WHERE guild=? AND discord_id IS NOT NULL").bind(guild.id).all();
    const staffLinks = new Set(links.results.map(r => r.discord_id));
    const usable = guild.roles.filter(r => r.id !== guild.id && !r.managed && SNOWFLAKE.test(r.id || ""));
    const position = Math.max(0, ...guild.roles.filter(r => member.roles.includes(r.id)).map(r => Number(r.position || 0)));
    const canAssign = Boolean(guildPermissions(guild, member) & (ADMINISTRATOR | (1n << 28n)));
    return {
      roles: usable.map(r => ({...toOption(r), mentionable:!!r.mentionable})),
      participants: usable.filter(r => canAssign && !staffLinks.has(r.id) && r.position < position && r.permissions === "0" &&
        !session.rolePermissions[r.id]?.length && ![env.DISCORD_STAFF_ROLE_ID, env.DISCORD_HR_ROLE_ID].includes(r.id) &&
        !channels.some(c => c.permission_overwrites?.some(o => o.id === r.id && permissionBits(o.allow)))).map(toOption),
      channels: channels.flatMap(c => {
        if (c.guild_id !== guild.id || ![0,5].includes(c.type) || !SNOWFLAKE.test(c.id || "") ||
            !(channelBits(guild,c,session.member) & VIEW_CHANNEL)) return [];
        const bits = channelBits(guild,c,member);
        if ((bits & (VIEW_CHANNEL|SEND_MESSAGES)) !== (VIEW_CHANNEL|SEND_MESSAGES)) return [];
        return [{...toOption(c), embed:!!(bits & (1n<<14n)), broadcast:!!(bits & (1n<<17n)),
          react:!!(bits & (1n<<6n)) && !!(bits & (1n<<16n))}];
      }),
    };
  }
  const eligible = channels.filter(channel => {
    if (channel.guild_id !== guild.id || channel.type !== 0 || !SNOWFLAKE.test(channel.id || "")) return false;
    const everybody = { user: { id: "" }, roles: [] };
    const required = VIEW_CHANNEL | SEND_MESSAGES;
    return !(channelBits(guild, channel, everybody) & VIEW_CHANNEL)
      && Boolean(channelBits(guild, channel, session.member) & VIEW_CHANNEL)
      && (channelBits(guild, channel, member) & required) === required;
  });
  return {
    roles: guild.roles.filter(role => role.id !== guild.id && SNOWFLAKE.test(role.id || "")).map(toOption),
    channels: eligible.map(toOption),
    archiveChoices: eligible.map(channel => ({
      ...toOption(channel),
      staffRoles: (channel.permission_overwrites || []).filter(row => row.type === 0 && row.id !== guild.id
        && Boolean(permissionBits(row.allow) & VIEW_CHANNEL)).map(row => row.id),
      safe: (channel.permission_overwrites || []).some(row => row.id === guild.id && row.type === 0
        && Boolean(permissionBits(row.deny) & VIEW_CHANNEL))
        && !(channel.permission_overwrites || []).some(row => row.type === 1 && row.id !== bot.id
          && Boolean(permissionBits(row.allow) & VIEW_CHANNEL))
        && (channelBits(guild, channel, member) & ARCHIVE_PERMISSIONS) === ARCHIVE_PERMISSIONS,
    })),
    staffRoles: guild.roles.filter(role => role.id !== guild.id && !role.managed && SNOWFLAKE.test(role.id || "")).map(toOption),
  };
}

// Discord session announcements are managed separately from the ER:LC server key.
async function sessionConfig(env, guildId) {
  const saved = parseJson((await privateSetting(env, "SESSION:" + guildId))?.value, null);
  return plainObject(saved) && saved.guildId === guildId ? saved : null;
}

function cleanSession(body, guildId, choices) {
  const bad = message => { throw new HttpError(400, message); };
  const select = (value, list) => list.includes(value) ? value : bad("Choose a supported session option.");
  const text = (value, limit, required = true) => {
    if (typeof value !== "string" || value.trim().length > limit || (required && !value.trim()))
      bad("Check your message and field lengths.");
    if (/@(?:here|everyone)\b|<@[!&]?\d+>/i.test(value)) bad("Use the notification picker for mentions.");
    if (/\{[^{}]*\}/.test(value.replace(/\{(server|host|code|time)\}/g, ""))) bad("Use only {server}, {host}, {code} or {time}.");
    return value.trim();
  };
  const ids = (values, options) => {
    if (!Array.isArray(values) || values.length > 5 || values.some(id => !options.some(o => o.id === id)))
      bad("Select up to five roles belonging to this server.");
    return [...new Set(values)];
  };
  const channel = choices.channels.find(c => c.id === body.channel);
  if (!channel) bad("Choose a channel you and the bot can see where the bot can post.");
  const format = select(body.format, ["text", "embed"]);
  const ping = select(body.ping, ["none", "roles", "everyone", "here"]);
  const method = select(body.interaction, ["none", "button", "reaction"]);
  const interaction = body.poll == null ? "none" : method === "reaction" ? "reaction" : "button";
  const hosts = ids(body.hosts, choices.roles);
  const mentions = ping === "roles" ? ids(body.mentions, choices.roles) : [];
  if (ping === "roles" && !mentions.length) bad("Choose at least one role to notify.");
  if (format === "embed" && !channel.embed) bad("Give the bot Embed Links in this channel, or use plain text.");
  if (interaction === "reaction" && !channel.react) bad("Give the bot Add Reactions and Read Message History here.");
  if (!channel.broadcast && (["everyone","here"].includes(ping) ||
      mentions.some(id => !choices.roles.find(r => r.id === id)?.mentionable)))
    bad("The bot needs permission to mention that audience in this channel.");
  const role = interaction === "none" ? "" : body.role || "";
  if (role && (hosts.includes(role) || !choices.participants.some(r => r.id === role)))
    bad("Choose a separate, unprivileged participant role below the bot.");
  const code = body.code || "";
  if (typeof code !== "string" || (code && !/^[a-zA-Z0-9_-]{1,20}$/.test(code))) bad("Enter a public join code, never the API key.");
  const title = format === "embed" ? text(body.title, 120) : "";
  const message = text(body.message, 1200);
  if ((title + message).includes("{code}") && !code) bad("Set a public join code or remove {code}.");
  if (typeof body.color !== "string" || !/^#[a-f0-9]{6}$/i.test(body.color)) bad("Choose an embed color.");
  const emoji = interaction === "reaction" ? select(body.emoji, ["✅","🚓","🗳️","👍","🚦","🙋"]) : "";
  let poll = null;
  if (body.poll != null) {
    const {question,answers,hours} = body.poll;
    if (!Array.isArray(answers) || answers.length < 2 || answers.length > 6 || ![1,4,8,24].includes(hours))
      bad("Choose a poll duration and enter 2 to 6 answers.");
    const options = answers.map(a => text(a,55));
    if (new Set(options.map(a => a.toLowerCase())).size !== options.length) bad("Poll answers must be different.");
    poll = {question:text(question,200),answers:options,hours};
    if (/[{}]/.test([poll.question,...options].join(""))) bad("Use plain text in poll questions and answers.");
  }
  return {guildId, channel:channel.id, hosts, format, title, message, color:body.color, code, poll,
    ping, mentions, interaction, role, button:interaction==="button"?poll.answers[0]:"", emoji};
}

async function editSession(request, env) {
  const session = await requireSettings(request, env);
  const {guild, member, isOwner} = session;
  if (!isOwner && !(guildPermissions(guild, member) & ADMINISTRATOR))
    throw new HttpError(403, "A Discord administrator must configure session posts and roles.");
  if (!(await savedServerKey(env, guild.id))) throw new HttpError(409, "Connect ER:LC for this server first.");
  const choices = await settingsChoices(env, session, true);
  let config = await sessionConfig(env, guild.id);
  if (request.method === "PUT") {
    const body = await readJson(request, 10000);
    if (body.guildId !== guild.id) throw new HttpError(400, "The selected server changed. Reload this editor.");
    config = body.enabled === false ? null : cleanSession(body, guild.id, choices);
    await writePrivateSetting(env, "SESSION:" + guild.id, JSON.stringify(config));
  }
  return json({config, ...choices});
}

async function readBotSettings(env, guildId) {
  const row = await privateSetting(env, "BOT_SETTINGS:" + guildId);
  const saved = parseJson(row?.value, null) || {};
  const modules = Object.fromEntries(BOT_MODULES.map(name => [name, saved.modules?.[name] !== false]));
  const ticket = saved.ticket;
  return {
    modules,
    ticket: SNOWFLAKE.test(ticket?.staffRole || "") && SNOWFLAKE.test(ticket?.archiveChannel || "")
      ? { staffRole: ticket.staffRole, archiveChannel: ticket.archiveChannel }
      : null,
  };
}

async function botSettings(request, env) {
  const session = await requireSettings(request, env);
  const guildId = session.guild.id;
  const canManageTickets = session.isOwner || Boolean(guildPermissions(session.guild, session.member) & ADMINISTRATOR);
  let settings = await readBotSettings(env, guildId);
  const choices = canManageTickets ? await settingsChoices(env, session) : null;
  const roles = choices?.staffRoles ?? [];
  const archives = choices?.archiveChoices.filter(channel => channel.safe && channel.staffRoles.length === 1)
    .map(channel => ({ id: channel.id, name: channel.name, staffRole: channel.staffRoles[0] })) ?? [];
  if (request.method === "PUT") {
    const body = await readJson(request);
    if (!plainObject(body.modules) || Object.keys(body.modules).length !== BOT_MODULES.length
        || !BOT_MODULES.every(name => typeof body.modules[name] === "boolean")) {
      throw new HttpError(400, "Provide valid CommunityDesk module switches.");
    }
    let ticket = settings.ticket;
    if (Object.hasOwn(body, "ticket")) {
      if (!canManageTickets) throw new HttpError(403, "Discord Administrator is required to change ticket access.");
      const { staffRole, archiveChannel } = body.ticket || {};
      if (body.ticket === null) {
        ticket = null;
      } else {
        if (!roles.some(role => role.id === staffRole)
            || !archives.some(channel => channel.id === archiveChannel && channel.staffRole === staffRole)) {
          throw new HttpError(400, "Select a private archive that only the bot and selected staff role can view.");
        }
        ticket = { staffRole, archiveChannel };
      }
    }
    settings = { modules: body.modules, ticket };
    await writePrivateSetting(env, "BOT_SETTINGS:" + guildId, JSON.stringify(settings));
  }
  return json({ guildId, modules: settings.modules, canManageTickets, roles, archives,
    ticket: canManageTickets ? settings.ticket : null });
}

async function dashboardSettings(request, env) {
  const session = await requireSettings(request, env);
  const choices = await settingsChoices(env, session);
  let { rolePermissions, logChannels } = session;
  const roleIds = new Set(choices.roles.map(role => role.id));
  const channelIds = new Set(choices.channels.map(channel => channel.id));
  if (request.method === "PUT") {
    const body = await readJson(request, 16384);
    if (!plainObject(body.rolePermissions) || !plainObject(body.logChannels)) {
      throw new HttpError(400, "Provide role permissions and the log channels for this server.");
    }
    rolePermissions = {};
    for (const [id, grants] of Object.entries(body.rolePermissions)) {
      if (!roleIds.has(id) || !Array.isArray(grants) || grants.length > ROLE_GRANTS.length ||
          grants.some(grant => !ROLE_GRANTS.includes(grant))) {
        throw new HttpError(400, "Choose roles that belong to this server and supported permissions.");
      }
      if (grants.length) rolePermissions[id] = [...new Set(grants)];
    }
    const updatedLogChannels = {};
    for (const key of LOG_CHANNELS) {
      if (!Object.hasOwn(body.logChannels, key)) {
        updatedLogChannels[key] = channelIds.has(logChannels[key]) ? logChannels[key] : "";
        continue;
      }
      const id = body.logChannels[key];
      if (id !== "" && !channelIds.has(id)) {
        throw new HttpError(400, "Choose a private text channel from this server that the bot can post in.");
      }
      updatedLogChannels[key] = id;
    }
    if (Object.keys(body.logChannels).some(key => !LOG_CHANNELS.includes(key))) {
      throw new HttpError(400, "Choose a supported log category.");
    }
    const participant = (await sessionConfig(env, session.guild.id))?.role;
    if (participant && rolePermissions[participant]?.length) throw new HttpError(400, "A session participant role cannot receive dashboard access.");
    logChannels = updatedLogChannels;
    await writePrivateSetting(env, "GUILD_SETTINGS:" + session.guild.id, JSON.stringify({ rolePermissions, logChannels }));
  }

  return json({ guildId: session.guild.id, ...choices,
    rolePermissions: Object.fromEntries(Object.entries(rolePermissions).filter(([id]) => roleIds.has(id))),
    logChannels: Object.fromEntries(LOG_CHANNELS.map(key => [key, channelIds.has(logChannels[key]) ? logChannels[key] : ""])),
  });
}

async function runCommand(env, guildId, action, robloxId, rawReason) {
  if (typeof robloxId !== "string" || !/^\d{1,20}$/.test(robloxId)) throw new HttpError(400, "Enter a numeric Roblox user ID.");
  const id = robloxId;
  const reason = typeof rawReason === "string" ? rawReason.trim() : "";
  if ((action !== "unban" && !reason) || reason.length > 300 || /[\u0000-\u001f\u007f;\u2028\u2029]/.test(reason)) {
    throw new HttpError(400, "Enter a single-line reason of up to 300 characters without semicolons.");
  }
  const now = Date.now();
  const cooldown = await env.DB.prepare("INSERT INTO guild_command_throttles (guild_id, last_at) VALUES (?, ?) ON CONFLICT(guild_id) DO UPDATE SET last_at = excluded.last_at WHERE guild_command_throttles.last_at <= ? RETURNING guild_id").bind(guildId, now, now - 5000).first();
  if (!cooldown) throw new HttpError(429, "Wait a few seconds before sending another ER:LC command.");
  let target = id;
  let command;
  if (action === "kick") {
    const player = normalizePlayers(await erlcRequest(env, guildId, "/v1/server/players")).find(row => row.id === id);
    if (!player) throw new HttpError(404, "That Roblox ID is not in this server's roster.");
    target = player.name;
    command = ":kick " + target + " " + reason;
  } else if (action === "ban") command = ":ban " + id + " " + reason;
  else if (action === "unban") command = ":unban " + id;
  else throw new HttpError(400, "Choose kick, ban, or unban.");
  await erlcRequest(env, guildId, "/v2/server/command", { method: "POST", body: JSON.stringify({ command }) });
  return { ok: true, action, target, message: "ER:LC accepted the " + action + " command for " + target + "." };
}

async function verifyBridge(request, env) {
  if (request.method !== "POST" || request.headers.has("origin")) throw new HttpError(403, "Bot access only.");
  const timestamp = request.headers.get("x-pm-timestamp") || "";
  const signature = request.headers.get("x-pm-signature") || "";
  const token = discordToken(env);
  if (!token || !/^\d{10}$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp) * 1000) > 60_000 || !/^[a-f0-9]{64}$/.test(signature)) {
    throw new HttpError(401, "The bot request is invalid or expired.");
  }
  const rawBody = await readBody(request);
  const key = await crypto.subtle.importKey("raw", encoder.encode(token), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const sig = Uint8Array.from(signature.match(/../g), pair => Number.parseInt(pair, 16));
  const signed = encoder.encode("pm-erlc-v1\n" + timestamp + "\n" + rawBody);
  if (!await crypto.subtle.verify("HMAC", key, sig, signed)) throw new HttpError(401, "The bot request is invalid or expired.");
  return { body: jsonObject(rawBody), signature, timestamp };
}

async function botBridge(request, env) {
  const { body, signature, timestamp } = await verifyBridge(request, env);
  await requireDatabase(env);
  const id = body.guild_id;
  if (typeof id !== "string" || !SNOWFLAKE.test(id)) throw new HttpError(400, "Select a valid Discord server.");
  if (body.action === "settings") {
    await fetchGuild(env, id);
    // Signed deployment check only. No user key, server data or database writes.
    if (body.verifyErlc === true && id === homeGuildId(env)) {
      const probe = randomHex(16);
      const cryptoReady = (await decryptServerKey(env, await encryptServerKey(env, probe))) === probe;
      const upstream = await erlcFetch("/v2/server", "").catch(() => ({ status: 0 }));
      // An unauthenticated request should reach ER:LC and return its missing-key code.
      const erlcReachable = upstream.status === 403 && Number(upstream.data?.code) === 2000;
      return json({ cryptoReady, erlcReachable, upstreamStatus: upstream.status });
    }
    const [{ logChannels, rolePermissions }, botSettings] = await Promise.all([readGuildSettings(env, id), readBotSettings(env, id)]);
    const connected = Boolean(await savedServerKey(env,id));
    const session = connected ? await sessionConfig(env,id) : null;
    if (session?.role && rolePermissions[session.role]?.length)
      session.invalidRole = true;
    return json({ logChannels, botSettings, erlcConfigured: connected, session });
  }
  const actorId = body.actor_id;
  if (typeof actorId !== "string" || !SNOWFLAKE.test(actorId)) throw new HttpError(400, "The bot request has no Discord actor.");
  const actor = await guildAccess(env, id, actorId, "", { dashboard: false });
  if (body.action === "access") {
    return json({ moderator: actor.canModerate, senior: actor.canSenior, canManage: actor.canManageSettings,
      canMonitor: actor.canView, connected: actor.canView ? Boolean(await savedServerKey(env, id)) : false });
  }
  if (!actor.canView) throw new HttpError(403, "Your Discord role does not grant ER:LC access.");
  if (body.action === "status") return json(await erlcRequest(env, id, "/v2/server"));
  if (body.action === "players") return json(await erlcRequest(env, id, "/v1/server/players"));
  if (body.action === "bans" || body.action === "check-ban") {
    if (!actor.canModerate) throw new HttpError(403, "Your role needs the ER:LC moderation permission.");
    const bans = await erlcRequest(env, id, "/v1/server/bans");
    if (body.action === "bans") return json(bans);
    if (typeof body.roblox_id !== "string" || !/^\d{1,20}$/.test(body.roblox_id)) throw new HttpError(400, "Enter a numeric Roblox user ID.");
    return json({ banned: normalizeBans(bans).some(row => row.id === body.roblox_id) });
  }
  if (!["kick", "ban", "unban"].includes(body.action)) throw new HttpError(400, "The ER:LC operation is not supported.");
  const permitted = body.action === "kick" ? actor.canModerate : actor.canSenior;
  if (!permitted) throw new HttpError(403, "Your Discord role does not grant this ER:LC permission.");
  const now = Date.now();
  const expiresAt = Number(timestamp) * 1000 + 60_001;
  if (expiresAt <= now) throw new HttpError(401, "The bot request expired.");
  const [, accepted] = await env.DB.batch([
    env.DB.prepare("DELETE FROM bridge_replays WHERE expires_at <= ?").bind(now),
    env.DB.prepare("INSERT OR IGNORE INTO bridge_replays (signature_hash, expires_at) VALUES (?, ?) RETURNING signature_hash").bind(await sha256Hex(signature), expiresAt),
  ]);
  if (!accepted.results?.length) throw new HttpError(409, "That bot request has already been processed.");
  return json(await runCommand(env, id, body.action, body.roblox_id, body.reason));
}


async function ownerRequests(env) {
  const pending = await env.DB.prepare("SELECT user_id AS userId, name, created_at AS requestedAt, id FROM moderator_requests ORDER BY created_at").all();
  const approved = await env.DB.prepare("SELECT user_id AS userId, name, approved_at AS approvedAt FROM approved_moderators ORDER BY approved_at DESC").all();
  return { requests: pending.results || [], approved: approved.results || [] };
}

async function handleApi(request, env, url) {
  await requireDatabase(env);
  if (request.method === "POST" && url.pathname === "/api/session/remember") return rememberLogin(request,env);
  if (request.method === "GET" && url.pathname === "/api/session/saved") {
    const hash=await savedHash(request,env);
    const valid=hash && await env.DB.prepare("SELECT 1 FROM dashboard_sessions WHERE remember_hash=? AND remember_until>? AND policy_version=?")
      .bind(hash,Date.now(),SITE_POLICY_VERSION).first();
    return json({saved:!!valid});
  }
  if (request.method === "POST" && url.pathname === "/api/logout") {
    const token=bearer(request), saved=await savedHash(request,env);
    await env.DB.prepare("DELETE FROM dashboard_sessions WHERE token_hash=? OR remember_hash=?")
      .bind(token ? await sha256Hex(token) : null,saved).run();
    return json({ok:true},200,{"set-cookie":savedCookie()});
  }

  if (url.pathname.startsWith("/api/panel/")) return panel.api(request, env, url, await getSession(request, env));

  if (request.method === "GET" && url.pathname === "/api/access") {
    const session = await getSession(request, env);
    const erlcConfigured = session.canView && Boolean(await savedServerKey(env, session.guild.id));
    return json({ ...accessSummary(session), erlcConfigured, panel: await panel.access(env, session) });
  }
  if (["GET", "PUT"].includes(request.method) && url.pathname === "/api/erlc/session") return editSession(request, env);
  if (["GET", "PUT"].includes(request.method) && url.pathname === "/api/settings") return dashboardSettings(request, env);
  if (["GET", "PUT"].includes(request.method) && url.pathname === "/api/bot/settings") return botSettings(request, env);

  if (request.method === "POST" && url.pathname === "/api/membership/requests") {
    const session = await getSession(request, env);
    if (!session.isHome) throw new HttpError(403, "Join codes are only available for the home server.");
    if (session.isOwner) return json({ ok: true, status: "owner", message: "You are the server owner." });
    if (session.isApproved) return json({ ok: true, status: "approved", message: "Your dashboard access is already active." });
    const body = await readJson(request, 4096);
    await verifyTurnstile(env, body.turnstile_token, "moderator_join");
    const code = String(body.code || "").trim().toUpperCase();
    if (!/^[A-Z0-9-]{3,20}$/.test(code)) throw new HttpError(400, "Enter a 3–20 character join code using letters, numbers, or hyphens.");
    const now = Date.now();
    const bucket = Math.floor(now / 600000) * 600000;
    await env.DB.prepare("INSERT INTO join_code_attempts (user_id, bucket, attempts) VALUES (?, ?, 1) ON CONFLICT(user_id) DO UPDATE SET attempts = CASE WHEN join_code_attempts.bucket = excluded.bucket THEN join_code_attempts.attempts + 1 ELSE 1 END, bucket = excluded.bucket").bind(session.user.id, bucket).run();
    const attempt = await env.DB.prepare("SELECT attempts FROM join_code_attempts WHERE user_id = ?").bind(session.user.id).first();
    if (Number(attempt.attempts) > 5) throw new HttpError(429, "Too many code attempts. Wait 10 minutes and try again.");
    if (await env.DB.prepare("SELECT id FROM moderator_requests WHERE user_id = ?").bind(session.user.id).first()) return json({ ok: true, status: "pending", message: "Your request is already waiting for the owner." });
    const pendingCount = await env.DB.prepare("SELECT COUNT(*) AS total FROM moderator_requests").first();
    if (Number(pendingCount.total) >= 50) throw new HttpError(409, "The request queue is full. Ask the owner to review it before trying again.");
    const codeRow = await env.DB.prepare("SELECT code_hash, salt, expires_at, uses, max_uses FROM moderator_join_code WHERE id = 1").first();
    if (!codeRow || Number(codeRow.expires_at) <= now || Number(codeRow.uses) >= Number(codeRow.max_uses) || await sha256Hex(code + "|" + codeRow.salt) !== codeRow.code_hash) throw new HttpError(400, "That join code is invalid or expired. Ask the server owner for a current code.");
    const claim = await env.DB.prepare("UPDATE moderator_join_code SET uses = uses + 1 WHERE id = 1 AND code_hash = ? AND expires_at > ? AND uses < max_uses RETURNING uses").bind(codeRow.code_hash, now).first();
    if (!claim) throw new HttpError(400, "That join code is invalid, expired, or has reached its request limit.");
    const requestId = randomHex(16);
    await env.DB.prepare("INSERT INTO moderator_requests (id, user_id, name, created_at) VALUES (?, ?, ?, ?)").bind(requestId, session.user.id, session.user.name, now).run();
    return json({ ok: true, status: "pending", message: "Request sent. The server owner must approve it before moderator access is enabled." });
  }

  if (request.method === "GET" && url.pathname === "/api/membership/requests") {
    await requireOwner(request, env);
    return json(await ownerRequests(env));
  }

  if (request.method === "POST" && url.pathname === "/api/membership/codes") {
    const owner = await requireOwner(request, env);
    const code = randomHex(8).toUpperCase();
    const salt = randomHex(16);
    const hash = await sha256Hex(code + "|" + salt);
    const expiresAt = Date.now() + JOIN_CODE_TTL;
    await env.DB.prepare("INSERT INTO moderator_join_code (id, code_hash, salt, expires_at, uses, max_uses, created_by) VALUES (1, ?, ?, ?, 0, ?, ?) ON CONFLICT(id) DO UPDATE SET code_hash = excluded.code_hash, salt = excluded.salt, expires_at = excluded.expires_at, uses = 0, max_uses = excluded.max_uses, created_by = excluded.created_by").bind(hash, salt, expiresAt, JOIN_CODE_LIMIT, owner.user.id).run();
    return json({ code, expiresAt, maxUses: JOIN_CODE_LIMIT });
  }

  if (request.method === "DELETE" && url.pathname === "/api/membership/codes") {
    await requireOwner(request, env);
    await env.DB.prepare("DELETE FROM moderator_join_code WHERE id = 1").run();
    return json({ ok: true });
  }

  const requestMatch = url.pathname.match(/^\/api\/membership\/requests\/(\d{15,22})$/);
  if (request.method === "POST" && requestMatch) {
    const owner = await requireOwner(request, env);
    const body = await readJson(request, 4096);
    const decision = String(body.decision || "");
    if (decision !== "approve" && decision !== "deny") throw new HttpError(400, "Choose approve or deny.");
    const memberRequest = await env.DB.prepare("SELECT user_id, name FROM moderator_requests WHERE user_id = ?").bind(requestMatch[1]).first();
    if (!memberRequest) throw new HttpError(404, "That request is no longer waiting for review. Refresh the list.");
    if (decision === "approve") {
      const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM approved_moderators").first();
      if (Number(count.total) >= 50) throw new HttpError(409, "The approved moderator list is full.");
      await env.DB.batch([
        env.DB.prepare("INSERT INTO approved_moderators (user_id, name, approved_at, approved_by) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET name = excluded.name, approved_at = excluded.approved_at, approved_by = excluded.approved_by").bind(String(memberRequest.user_id), String(memberRequest.name), Date.now(), owner.user.id),
        env.DB.prepare("DELETE FROM moderator_requests WHERE user_id = ?").bind(requestMatch[1]),
      ]);
    } else await env.DB.prepare("DELETE FROM moderator_requests WHERE user_id = ?").bind(requestMatch[1]).run();
    return json({ ok: true, decision });
  }

  const revokeMatch = url.pathname.match(/^\/api\/membership\/users\/(\d{15,22})$/);
  if (request.method === "DELETE" && revokeMatch) {
    await requireOwner(request, env);
    await env.DB.prepare("DELETE FROM approved_moderators WHERE user_id = ?").bind(revokeMatch[1]).run();
    return json({ ok: true });
  }

  if (request.method === "POST" && url.pathname === "/api/erlc/key") {
    const session = await requireSettings(request, env);
    const body = await readJson(request, 4096);
    const key = typeof body.server_key === "string" ? body.server_key.trim() : "";
    if (!key) throw new HttpError(400, "Paste your ER:LC private-server API key first.");
    if (!/^[\x21-\x7e]{1,512}$/.test(key)) throw new HttpError(400, "Paste only the ER:LC server key, without spaces or formatting.");
    const server = await erlcRequest(env, session.guild.id, "/v2/server", {}, key);
    try {
      const encrypted = await encryptServerKey(env, key);
      await writePrivateSetting(env, "ERLC_SERVER_KEY:" + session.guild.id, encrypted);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(503, "ER:LC accepted the key, but the dashboard could not save it securely. Please contact the dashboard owner.");
    }
    return json({ connected: true, server: serverSummary(server) });
  }

  if (request.method === "GET" && url.pathname === "/api/health") {
    const session = await requireAccess(request, env);
    return json({ connected: true, server: serverSummary(await erlcRequest(env, session.guild.id, "/v2/server")) });
  }
  if (request.method === "GET" && url.pathname === "/api/players") {
    const session = await requireAccess(request, env);
    return json({ players: await serverPlayers(env, session.guild.id) });
  }
  if (request.method === "GET" && url.pathname === "/api/bans") {
    const session = await requireModerator(request, env);
    return json({ bans: normalizeBans(await erlcRequest(env, session.guild.id, "/v1/server/bans")) });
  }
  if (request.method === "GET" && url.pathname === "/api/check-ban") {
    const session = await requireModerator(request, env);
    const id = String(url.searchParams.get("roblox_id") || "").trim();
    if (!/^\d{1,20}$/.test(id)) throw new HttpError(400, "Enter a numeric Roblox user ID.");
    const found = normalizeBans(await erlcRequest(env, session.guild.id, "/v1/server/bans")).find(row => row.id === id);
    return json({ banned: Boolean(found), message: found ? id + " is listed as " + found.name + "." : id + " is not on the current ban list." });
  }
  if (request.method === "POST" && url.pathname === "/api/command") {
    if (Number(request.headers.get("content-length") || 0) > 4096) throw new HttpError(413, "The request is too large.");
    const body = await readJson(request, 4096);
    const action = String(body.action || "");
    if (!["kick", "ban", "unban"].includes(action)) throw new HttpError(400, "Choose kick, ban, or unban.");
    const actor = await requireModerator(request, env);
    if (body.confirmation !== true) throw new HttpError(400, "Review and confirm the action before sending.");
    if (action !== "kick" && (!actor.canSenior || body.senior_ack !== true)) {
      throw new HttpError(403, "Ban and unban require senior moderation permission and confirmation.");
    }
    return json(await runCommand(env, actor.guild.id, action, body.roblox_id, body.reason));
  }
  throw new HttpError(404, "This dashboard route was not found.");
}

async function handleRequest(request, env) {
  const url = new URL(request.url);
  if (url.pathname === BOT_BRIDGE_PATH) return botBridge(request, env);
  if (request.method === "OPTIONS") {
    const headers = corsHeaders(request, env);
    if (!headers["access-control-allow-origin"]) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers });
  }
  const origin = request.headers.get("origin") || "";
  if (origin && !allowedOrigins(env).has(origin)) return json({ error: "This website origin is not allowed." }, 403);
  if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method) && !allowedOrigins(env).has(origin)) return json({ error: "This website origin is not allowed." }, 403);
  if (request.method === "GET" && url.pathname === "/health") {
    return json({ ok: true, service: "Potential Millionaires ER:LC API", ready: Boolean(env.DB && env.DISCORD_OAUTH_CLIENT_SECRET && env.DISCORD_BOT_TOKEN && env.ERLC_KEY_ENCRYPTION_SECRET && turnstileConfigured(env)) });
  }
  if (request.method === "GET" && url.pathname === "/security/config") {
    if (!turnstileConfigured(env)) throw new HttpError(503, "Cloudflare bot verification is not configured yet. Sign-in is paused until Turnstile is connected.");
    return json({ enabled: true, siteKey: String(env.TURNSTILE_SITE_KEY).trim() });
  }
  if (request.method === "POST" && url.pathname === "/security/entry") {
    const body = await readJson(request, 4096);
    await verifyTurnstile(env, body.turnstile_token, "dashboard_entry");
    return json({ ok: true });
  }
  if (request.method === "POST" && url.pathname === "/auth/discord/url") return json(await createDiscordLoginUrl(request, env, await readJson(request, 4096)));
  if (request.method === "GET" && url.pathname === "/auth/discord/callback") return discordOAuthCallback(request, env);
  if (!url.pathname.startsWith("/api/")) return json({ error: "This backend serves API routes only. Open the GitHub Pages dashboard." }, 404);
  return handleApi(request, env, url);
}

export default {
  async fetch(request, env) {
    const headers = corsHeaders(request, env);
    let response;
    try { response = await handleRequest(request, env); }
    catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      const message = error instanceof HttpError ? safeMessage(error.message, env) : "Request failed. Try again later.";
      response = json({ error: message }, status);
    }
    const merged = new Headers(response.headers);
    for (const [key, value] of Object.entries(headers)) merged.set(key, value);
    merged.set("x-content-type-options", "nosniff");
    merged.set("referrer-policy", "no-referrer");
    merged.set("strict-transport-security", "max-age=31536000");
    merged.set("x-frame-options", "DENY");
    merged.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
    merged.set("content-security-policy", "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'; style-src 'unsafe-inline'");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers: merged });
  },
};

