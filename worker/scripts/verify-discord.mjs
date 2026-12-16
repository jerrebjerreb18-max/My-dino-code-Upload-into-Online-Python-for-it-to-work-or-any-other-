import {createHmac} from "node:crypto";
import {readFile} from "node:fs/promises";
import {setTimeout as delay} from "node:timers/promises";

const origin = process.env.WORKER_URL;
const token = String(process.env.DISCORD_BOT_TOKEN || "").trim().replace(/^Bot\s+/i, "").trim();
const config = await readFile("worker/wrangler.toml", "utf8");
const id = config.match(/^DISCORD_GUILD_ID\s*=\s*"([0-9]+)"/m)?.[1];
if (origin !== "https://potential-millionaires-erlc-api.jerrebjerreb18.workers.dev" || !id || !token)
  throw new Error("Missing verifier configuration or unexpected Worker URL.");
// Exercise the real read-only, signed bridge. Never print its headers or response data.
async function check(body) {
  const stamp = String(Math.floor(Date.now()/1000));
  const signature = createHmac("sha256",token).update("pm-erlc-v1\n"+stamp+"\n"+body).digest("hex");
  return fetch(origin+"/internal/discord/erlc", {
    method:"POST", body, redirect:"error", signal:AbortSignal.timeout(25000),
    headers:{"content-type":"application/json","x-pm-timestamp":stamp,"x-pm-signature":signature},
  });
}

for (let attempt=0; attempt<6; attempt++) {
  const response = await check(JSON.stringify({action:"settings", guild_id:id}));
  if (response.ok && (await response.json()).botSettings) {
    console.log("The deployed Worker verified Discord access with the same credential as Actions.");
    break;
  }
  if (attempt===5) throw Error("Worker Discord check failed (HTTP "+response.status+"). Check the deployed secret and app membership.");
  await delay(5000);
}

const probe = await check(JSON.stringify({action:"settings", guild_id:id, verifyErlc:true}));
const result = await probe.json().catch(() => ({}));
if (!probe.ok || result.cryptoReady !== true) throw Error("ER:LC runtime check failed (HTTP "+probe.status+").");
if (result.erlcReachable === true) {
  console.log("ER:LC request reached the API without a server key. Worker encryption round-trip passed.");
} else {
  console.warn("::warning::ER:LC returned an unexpected response to the keyless check (HTTP "+Number(result.upstreamStatus)+").");
}
