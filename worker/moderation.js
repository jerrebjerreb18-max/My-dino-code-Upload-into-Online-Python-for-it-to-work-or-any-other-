// Manual records and shifts are local to the selected guild. No live command or Discord writes.
const grants = ["warn","kick","ban","bolo","note","admin","edit","delete","reset","hide","deleteAction","shifts"];
const kinds = ["warn","kick","ban","bolo","note"];
const validId = id => typeof id === "string" && /^[1-9]\d{0,14}$/.test(id);
const validName = name => typeof name === "string" && /^[a-zA-Z0-9_]{1,20}$/.test(name);
const clean = value => typeof value === "string" ? value.trim() : "";

export function moderation({HttpError, sessionConfig, readJson, json, roster}) {
  function check(condition, message = "You don't have this panel permission.", status = 403) {
    if (!condition) throw new HttpError(status, message);
  }
  async function access(env, session) {
    const {guild,member,canModerate,canSenior,canManageSettings} = session;
    const permissions = new Set(canManageSettings ? grants : []);
    if (canModerate) for (const p of ["warn","kick","bolo","note"]) permissions.add(p);
    if (canSenior) for (const p of ["ban","edit"]) permissions.add(p);
    const roles = [];
    if (member.roles.length) {
      const participant = (await sessionConfig(env,guild.id))?.role;
      const rows = await env.DB.prepare("SELECT * FROM panel_roles WHERE guild=? AND discord_id IS NOT NULL")
        .bind(guild.id).all();
      for (const role of rows.results) {
        const id = role.discord_id;
        if (id === guild.id || id === participant || !member.roles.includes(id) ||
            !guild.roles.some(r => r.id === id && !r.managed)) continue;
        roles.push({name:role.name,color:role.color});
        for (const p of JSON.parse(role.permissions)) if (grants.includes(p)) permissions.add(p);
      }
    }
    if (permissions.has("admin")) for (const p of grants) permissions.add(p);
    return {permissions:[...permissions],roles};
  }

  async function roles(env, session, body) {
    check(session.canManageSettings,"Manage Server is required to edit moderation roles.");
    const guild = session.guild.id;
    const participant = (await sessionConfig(env,guild))?.role;
    const choices = session.guild.roles
      .filter(r => r.id !== guild && r.id !== participant && !r.managed && /^\d{15,22}$/.test(r.id))
      .map(({id,name}) => ({id,name}));
    const statement = (sql,...args) => env.DB.prepare(sql).bind(...args);
    if (body) {
      const id = clean(body.id);
      if (id) check(await statement("SELECT id FROM panel_roles WHERE guild=? AND id=?",guild,id).first(),
        "Role no longer exists.",404);
      if (body.action === "delete") {
        check(id,"Choose a role.",400);
        await statement("DELETE FROM panel_roles WHERE guild=? AND id=?",guild,id).run();
      } else {
        const name = clean(body.name), color = clean(body.color), link = clean(body.discord_id) || null;
        const permissions = body.permissions;
        check(body.action === "save" && name && name.length <= 48 && /^#[\da-f]{6}$/i.test(color)
          && Array.isArray(permissions) && permissions.every(p => grants.includes(p)), "Check the role details.",400);
        check(!link || choices.some(r => r.id === link),"Choose an available staff role on this server.",400);
        const values = [name,color,link,JSON.stringify([...new Set(permissions)]),guild,id || crypto.randomUUID()];
        try {
          if (id) await statement("UPDATE panel_roles SET name=?,color=?,discord_id=?,permissions=? WHERE guild=? AND id=?",...values).run();
          else await statement("INSERT INTO panel_roles(name,color,discord_id,permissions,guild,id) VALUES(?,?,?,?,?,?)",...values).run();
        } catch (e) {
          if (/unique constraint/i.test(e.message)) throw new HttpError(409,"The role name or Discord link is already in use.");
          throw e;
        }
      }
    }
    const rows = await statement("SELECT * FROM panel_roles WHERE guild=? ORDER BY name",guild).all();
    return {choices,roles:rows.results.map(r => ({...r,permissions:JSON.parse(r.permissions)}))};
  }

  async function players(query) {
    check(validId(query) || (validName(query) && query.length >= 3),"Enter a username or Roblox ID.",400);
    const byId = validId(query);
    const endpoint = byId ? "users" : "users/search?limit=10&keyword="+encodeURIComponent(query);
    const options = byId ? {method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({userIds:[Number(query)],excludeBannedUsers:false})} : {};
    let users;
    try {
      const res = await fetch("https://users.roblox.com/v1/"+endpoint,
        {...options,redirect:"manual",signal:AbortSignal.timeout(6000)});
      if (res.ok) users = (await res.json()).data;
    } catch {}
    check(Array.isArray(users),"Roblox search is unavailable. Try again with the numeric user ID.",503);
    return users.filter(u => validId(String(u.id)) && validName(u.name) && (!byId || String(u.id) === query))
      .map(u => ({id:String(u.id),name:u.name,displayName:clean(u.displayName).slice(0,64)||u.name})).slice(0,10);
  }

  // Roblox may return thumbnail rows in a different order or omit pending images.
  // Match by account ID only. A preview failure must never block identity checks.
  async function portraits(users, includeNames = false) {
    if (!users.length) return [];
    const ids = [...new Set(users.map(u=>u.id))];
    const byId = new Map(users.map(user=>[user.id,{...user}]));
    async function optional(url,options={}) {
      try {
        const response = await fetch(url,{...options,redirect:"manual",signal:AbortSignal.timeout(2200)});
        if (response.ok) {
          const data=(await response.json()).data;
          if (Array.isArray(data)) return data;
        }
      } catch {}
      return [];
    }
    const [heads,accounts]=await Promise.all([
      optional("https://thumbnails.roblox.com/v1/users/avatar-headshot?size=100x100&format=Png&isCircular=false&userIds="+ids.join(",")),
      includeNames ? optional("https://users.roblox.com/v1/users",{
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({userIds:ids.map(Number),excludeBannedUsers:false})
      }) : []
    ]);
    for (const account of accounts) {
      const row=byId.get(String(account?.id));
      if (row && validName(account.name)) {
        row.name=account.name;
        row.displayName=clean(account.displayName).slice(0,64)||row.name;
      }
    }
    for (const head of heads) {
      const row=byId.get(String(head?.targetId));
      if (row && head.state==="Completed" && /^https:\/\/[a-z0-9-]+\.rbxcdn\.com\/[^\s\\]+$/i.test(head.imageUrl))
        row.headshot=head.imageUrl;
    }
    return [...byId.values()];
  }

  async function shifts(sql, guild, user, can, body) {
    const now = Date.now(), me = user.id;
    if (body) {
      const target = body.member || me;
      check(target === me || (can("shifts") && body.action === "end"));
      const change = async (clause,...args) => {
        const found = await sql("UPDATE panel_shifts SET "+clause+" RETURNING member",...args).first();
        check(found,"Shift changed. Refresh and try again.",409);
      };
      if (body.action === "start") {
        const result = await sql("INSERT INTO panel_shifts(guild,member,name,started) VALUES(?,?,?,?) "+
          "ON CONFLICT(guild,member) DO UPDATE SET started=excluded.started,name=excluded.name,leave_until=NULL,breaks=0,paused=NULL "+
          "WHERE started IS NULL RETURNING member",guild,me,user.name,now).first();
        check(result,"You already have an active shift.",409);
      } else if (body.action === "leave") {
        const until = body.until;
        check(until === null || (Number.isSafeInteger(until) && until > now && until-now <= 366*86400000),
          "Choose an end date within the next year.",400);
        const result = await sql("INSERT INTO panel_shifts(guild,member,name,leave_until) VALUES(?,?,?,?) "+
          "ON CONFLICT(guild,member) DO UPDATE SET leave_until=excluded.leave_until WHERE started IS NULL RETURNING member",
          guild,me,user.name,until).first();
        check(result,"End your current shift before taking leave.",409);
      } else if (body.action === "break") {
        await change("paused=? WHERE guild=? AND member=? AND started IS NOT NULL AND paused IS NULL",now,guild,me);
      } else if (body.action === "resume") {
        await change("breaks=breaks+?-paused,paused=NULL WHERE guild=? AND member=? AND paused IS NOT NULL",now,guild,me);
      } else if (body.action === "end") {
        await change("worked=worked+MAX(0,COALESCE(paused,?)-started-breaks),paused=NULL,started=NULL,breaks=0,avatar=NULL "+
          "WHERE guild=? AND member=? AND started IS NOT NULL",now,guild,target);
      } else throw new HttpError(400,"Unknown shift action.");
    }
    const rows = (await sql("SELECT * FROM panel_shifts WHERE guild=? AND (member=? OR started IS NOT NULL OR leave_until>?) ORDER BY name",guild,me,now).all()).results;
    const mine=rows.find(r => r.member === me);
    if (mine) {
      const avatar=mine.started || mine.leave_until>now ? user.avatar : null;
      if (mine.avatar!==avatar) {
        await sql("UPDATE panel_shifts SET avatar=? WHERE guild=? AND member=? AND started IS ? AND leave_until IS ?",
          avatar,guild,me,mine.started,mine.leave_until).run();
        mine.avatar=avatar;
      }
    }
    return {now, mine:mine || {},staff:rows.filter(r => r.started || r.leave_until>now)
      .map(({member,name,avatar,started,paused,leave_until}) => ({member,name,avatar,started,paused,leave_until}))};
  }

  async function logs(sql, guild, user, can, params, body) {
    if (!body) {
      const q = clean(params.get("q")).slice(0,40);
      const target = params.get("target"), before = params.get("before");
      const where = ["guild=?"], args = [guild];
      if (!can("hide")) where.push("hidden=0");
      if (target) { where.push("target=?"); args.push(target); }
      if (q) { where.push("(instr(lower(username),lower(?)) OR target=?)"); args.push(q,q); }
      if (validId(before)) { where.push("id<?"); args.push(Number(before)); }
      const rows = await sql("SELECT * FROM panel_logs WHERE "+where.join(" AND ")+" ORDER BY id DESC LIMIT 26",...args).all();
      return {logs:rows.results.slice(0,25),more:rows.results.length>25};
    }
    const {action,kind,target,id} = body;
    const reason = clean(body.reason), now = Date.now();
    if (action === "create" || action === "edit")
      check(reason && reason.length <= 512,"Enter a reason up to 512 characters.",400);
    if (action === "create" || action === "reset") {
      const reset = action === "reset";
      check(reset ? can("reset") : kinds.includes(kind) && can(kind));
      check(validId(target),"Select a Roblox player.",400);
      const [player] = await players(target);
      check(player,"Roblox could not verify this player.",404);
      const row = await sql("INSERT INTO panel_logs(guild,actor,author,target,username,kind,reason,created,previous) "+
        "VALUES(?,?,?,?,?,?,?,?,(SELECT count(*) FROM panel_logs WHERE guild=? AND target=? AND "+
        "(kind IN ('warn','kick','ban') OR (kind='bolo' AND completed_at IS NOT NULL)) AND "+
        "id>COALESCE((SELECT max(id) FROM panel_logs WHERE guild=? AND target=? AND kind='reset'),0))) RETURNING *",
        guild,user.id,user.name,target,player.name,reset?"reset":kind,reset?"Previous punishments count reset":reason,
        now,guild,target,guild,target).first();
      return {log:row};
    }
    check(Number.isSafeInteger(id) && id > 0,"Choose a log.",400);
    const guard = " WHERE guild=? AND id=?"+(can("hide")?"":" AND hidden=0");
    let changed;
    if (action === "edit" && can("edit"))
      changed = await sql("UPDATE panel_logs SET reason=?,edited=?"+guard+" AND kind!='reset' RETURNING id",reason,now,guild,id).first();
    else if (action === "delete" && (can("delete") || can("deleteAction")))
      changed = await sql("DELETE FROM panel_logs"+guard+" AND ((kind='reset' AND ?=1) OR (kind!='reset' AND ?=1)) RETURNING id",
        guild,id,Number(can("deleteAction")),Number(can("delete"))).first();
    else if (action === "hide" && can("hide") && typeof body.hidden === "boolean")
      changed = await sql("UPDATE panel_logs SET hidden=?"+guard+" RETURNING id",Number(body.hidden),guild,id).first();
    else if (action === "complete" && can("ban"))
      changed = await sql("UPDATE panel_logs SET completed_by=?,completed_at=?"+guard+
        " AND kind='bolo' AND completed_at IS NULL RETURNING id",user.id,now,guild,id).first();
    else throw new HttpError(403,"You don't have this panel permission.");
    check(changed,"This record is unavailable or has changed.",404);
    return {ok:true};
  }

  async function api(request, env, url, session) {
    const guild = session.guild.id;
    check(["POST","GET"].includes(request.method),"Unsupported method.",405);
    const body = request.method === "POST" ? await readJson(request) : null;
    if (request.method === "POST") check(body?.guildId === guild,"Server changed. Reload the panel.",409);
    if (url.pathname === "/api/panel/roles") return json(await roles(env,session,body));
    const panel = await access(env,session);
    const can = p => panel.permissions.includes(p);
    check(panel.permissions.length);
    const sql = (query,...args) => env.DB.prepare(query).bind(...args);
    if (url.pathname === "/api/panel/shifts") return json(await shifts(sql,guild,session.user,can,body));
    if (url.pathname === "/api/panel/logs") return json(await logs(sql,guild,session.user,can,url.searchParams,body));
    if (url.pathname === "/api/panel/players" && !body) {
      if (url.searchParams.get("roster")==="1") {
        check(session.canView,"Live roster access is required.");
        const live=(await roster(env,guild)).filter(u=>validId(u.id)).slice(0,100)
          .map(({id,name})=>({id,name}));
        return json({players:await portraits(live,true)});
      }
      const matches=await players(clean(url.searchParams.get("q")));
      return json({players:await portraits(matches)});
    }
    throw new HttpError(404,"Unknown panel route.");
  }
  return {access,api};
}
