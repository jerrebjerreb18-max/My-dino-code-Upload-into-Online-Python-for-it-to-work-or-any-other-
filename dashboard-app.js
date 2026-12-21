(() => {
  if (!window.PM_POLICY?.accepted()) return;
  const $ = (selector, root=document) => root.querySelector(selector);
  const $$ = (selector, root=document) => [...root.querySelectorAll(selector)];
  const toast = (message, type="") => {
    const node = $("#toast"); node.textContent = message; node.className = "toast show " + type;
    clearTimeout(toast.timer); toast.timer = setTimeout(() => node.className = "toast", 4200);
  };
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  let sessionToken = "";
  const cookieSession = "@saved";
  function markSaved(saved) {
    document.cookie="pm_signed_in="+(saved?"1":"")+"; Path=/; Max-Age="+(saved?2592000:0)+"; Secure; SameSite=Lax";
  }
  async function rememberLogin() {
    // Keep an opaque, HTTP-only cookie only when the browser returns it on this site.
    try {
      const result=await request("/api/session/remember",sessionToken,"POST",{});
      if (result.saved && (await request("/api/session/saved",cookieSession)).saved) {
        markSaved(true);
        sessionToken=cookieSession;
        sessionStorage.removeItem("pm_discord_session");
        return;
      }
    } catch {}
    toast("This browser could not save your login. You’re signed in for this tab.");
  }
  let currentAccess = null;
  let activeGuildId = "";
  const sections = {
    bot: new Set(["bot", "roles", "shifts", "staff-access"]),
    erlc: new Set(["overview", "server", "moderation", "logs", "hr", "requests", "staff-roles", "bans", "commands", "sessions", "connection"]),
  };
  const cindro = location.pathname === "/cindro-dashboard.html";
  if(window.redirectingToCindro)return;
  let dashboardMode = cindro ? "erlc" : "bot";
  let workspaceRequests = new AbortController();
  let logView;
  function closeLogs() {
    logView?.abort();
    logView=undefined;
    $("#page-logs").replaceChildren();
  }
  async function openLogs() {
    closeLogs();
    logView=new AbortController();
    const {signal}=logView, root=$("#page-logs");
    root.textContent="Loading logs…";
    try {
      const {showLogs}=await import("./cindro-logs.js");
      if (!signal.aborted) showLogs(root,signal,()=>request("/api/erlc/logs",sessionToken));
    } catch {
      if (!signal.aborted) root.textContent="Could not open Logs. Refresh to try again.";
    }
  }
  let turnstilePromise = null;
  const captchaTokens = { login: "", join: "", entry: "" };
  const captchaWidgets = { login: null, join: null, entry: null };
  // An older dashboard stored moderation outcomes in the browser.
  sessionStorage.removeItem("pm_erlc_activity");
  const API_BASE_URL = String(window.PM_API_BASE_URL || "").trim().replace(/\/+$/, "");
  function apiBase() {
    if (!API_BASE_URL) throw new Error("This GitHub Pages dashboard needs a private API backend before Discord sign-in and ER:LC commands can work. GitHub Pages only serves the interface and cannot securely keep bot or server keys.");
    let parsed;
    try { parsed = new URL(API_BASE_URL); } catch { throw new Error("The backend URL in dashboard-config.js is invalid."); }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== "/" && parsed.pathname !== "")) throw new Error("Use the backend HTTPS origin only, without credentials or extra paths.");
    return parsed.origin;
  }
  async function request(path, token = "", method = "GET", body, guildId = activeGuildId) {
    const headers = { Accept: "application/json" };
    const useCookie = token === cookieSession || path==="/api/session/remember" || path==="/api/logout";
    if (token && token!==cookieSession) headers.Authorization = "Bearer " + token;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const url = new URL(path, apiBase());
    const apiRoute = url.pathname.startsWith("/api/");
    if (apiRoute && cindro) url.searchParams.set("client","cindro");
    if (apiRoute && guildId) url.searchParams.set("guild_id", guildId);
    const signal = apiRoute ? workspaceRequests.signal : undefined;
    const response = await fetch(url.href, { method, mode: "cors", credentials: useCookie ? "include" : "omit", cache: "no-store", headers,
      signal,
      body: body === undefined ? undefined : JSON.stringify(body) });
    const result = await response.json().catch(() => ({}));
    signal?.throwIfAborted();
    if (!response.ok) {
      const error = new Error(result.error || result.message || "Backend returned HTTP " + response.status + ".");
      error.status = response.status;
      throw error;
    }
    return result;
  }
  function loadTurnstile() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (turnstilePromise) return turnstilePromise;
    turnstilePromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = false;
      script.onload = () => window.turnstile ? resolve(window.turnstile) : reject(new Error("Cloudflare verification did not load."));
      script.onerror = () => {
        script.remove();
        turnstilePromise = null;
        reject(new Error("Cloudflare verification could not load. Check your network or browser extensions."));
      };
      document.head.append(script);
    });
    return turnstilePromise;
  }
  function captchaMount(kind) {
    return $(kind === "login" ? "#loginCaptchaMount" : kind === "join" ? "#joinCaptchaMount" : "#entryCaptchaMount");
  }
  function captchaButton(kind) {
    return $(kind === "login" ? "#discordSignIn" : kind === "join" ? "#submitJoinCode" : "#entryContinueButton");
  }
  function captchaMessage(kind, message, error=false) {
    if (kind === "entry") {
      const node = $("#entryStatus");
      node.textContent = message;
      node.classList.toggle("gate-error", error);
    } else {
      gateMessage(message, error);
    }
  }
  async function renderCaptcha(kind) {
    const mount = captchaMount(kind);
    const button = captchaButton(kind);
    if (!mount || !button) throw new Error("The security check is unavailable on this page.");
    const config = await request("/security/config");
    if (!config.enabled || !config.siteKey) throw new Error("Cloudflare bot verification is not configured yet. The site owner must finish Turnstile setup before new sign-ins or moderator requests can continue.");
    const turnstile = await loadTurnstile();
    mount.hidden = false;
    if (captchaWidgets[kind] !== null) {
      captchaTokens[kind] = "";
      button.disabled = true;
      turnstile.reset(captchaWidgets[kind]);
      return;
    }
    captchaWidgets[kind] = turnstile.render(mount, {
      sitekey: config.siteKey,
      action: kind === "login" ? "dashboard_login" : kind === "join" ? "moderator_join" : "dashboard_entry",
      theme: "dark",
      callback: token => {
        captchaTokens[kind] = token;
        button.disabled = false;
        if (kind === "entry") button.textContent = "Continue to Discord Bot Dashboard";
        if (kind === "entry") captchaMessage("entry", "Check complete. Continue to the staff dashboard.");
      },
      "expired-callback": () => { captchaTokens[kind] = ""; button.disabled = true; },
      "error-callback": () => {
        captchaTokens[kind] = "";
        button.disabled = true;
        captchaMessage(kind, "Cloudflare verification failed to load. Please retry.", true);
      },
      "timeout-callback": () => { captchaTokens[kind] = ""; button.disabled = true; },
    });
  }
  function resetCaptcha(kind) {
    captchaTokens[kind] = "";
    const button = captchaButton(kind);
    if (button) button.disabled = true;
    if (captchaWidgets[kind] !== null && window.turnstile) window.turnstile.reset(captchaWidgets[kind]);
  }
  const callServer = async (method, ...args) => {
    const token = String(args[0] || "");
    if (method === "submitModeratorJoinCode") return request("/api/membership/requests", token, "POST", { code: args[1], turnstile_token: args[2] });
    if (method === "logoutDashboard") return request("/api/logout", token, "POST", {});
    if (method === "listModeratorRequests") return request("/api/membership/requests", token);
    if (method === "createModeratorJoinCode") return request("/api/membership/codes", token, "POST", { purpose: "moderator" });
    if (method === "revokeModeratorJoinCode") return request("/api/membership/codes", token, "DELETE", {});
    if (method === "decideModeratorRequest") return request("/api/membership/requests/" + encodeURIComponent(args[1]), token, "POST", { decision: args[2] });
    if (method === "revokeModeratorAccess") return request("/api/membership/users/" + encodeURIComponent(args[1]), token, "DELETE", {});
    if (method === "connectErlcServer") return request("/api/erlc/key", token, "POST", { server_key: args[1] });
    if (method === "getHealth") return request("/api/health", token);
    if (method === "getPlayers") return request("/api/players", token);
    if (method === "getBans") return request("/api/bans", token);
    if (method === "checkBan") return request("/api/check-ban?roblox_id=" + encodeURIComponent(args[1]), token);
    if (method === "runCommand") return request("/api/command", token, "POST", args[1] || {});
    throw new Error("Unknown dashboard request.");
  };
  const api = async (url, options={}) => {
    if (url === "/api/health") return callServer("getHealth", sessionToken);
    if (url === "/api/players") return callServer("getPlayers", sessionToken);
    if (url === "/api/bans") return callServer("getBans", sessionToken);
    if (url.startsWith("/api/check-ban?")) {
      const id = new URLSearchParams(url.split("?")[1]).get("roblox_id") || "";
      return callServer("checkBan", sessionToken, id);
    }
    if (url === "/api/command" && options.method === "POST") return callServer("runCommand", sessionToken, JSON.parse(options.body || "{}"));
    throw new Error("Unknown dashboard request.");
  };
  const panel = window.createModeratorPanel({
    access: () => currentAccess, toast, esc, showPage,
    call: (path, body) => request("/api/panel/" + path, sessionToken,
      body ? "POST" : "GET", body ? {...body, guildId:activeGuildId} : undefined)
  });
  const panelOnly = () => !currentAccess?.canView && !!currentAccess?.panel?.permissions.length;
  const panelAllowed = () => !!(currentAccess?.panel?.permissions.length || currentAccess?.canModerate);
  let teleportGeneration=0;
  async function showTeleports(page){
    const root=$("#teleports"), generation=++teleportGeneration, guild=activeGuildId;
    const active=()=>generation===teleportGeneration && guild===activeGuildId;
    root.replaceChildren();
    root.hidden=page!=="moderation" || !panelAllowed();
    if(root.hidden)return;
    root.innerHTML=`<summary style="cursor:pointer;font-weight:800">Teleport to a place</summary>
      <p>Choose a destination to copy <code>:toc X, Y, Z</code>. Paste it into ER:LC chat and press Enter to travel.</p>
      <div class="field"><label for="tpSearch">Search the county</label><input id="tpSearch" placeholder="Hospital, High Rock Park, postal or building number"></div>
      <div id="tpList" style="display:flex;flex-wrap:wrap;gap:6px;max-height:190px;overflow:auto;margin:12px 0"></div>
      <details><summary style="cursor:pointer">Pick on the county map</summary>
      <select aria-label="Season"><option>snow</option><option>fall</option><option>spring</option><option>summer</option></select>
      <label><input type="checkbox" checked style="width:auto"> Show postals</label>
      <div style="position:relative;max-width:780px"><img alt="County map. Click to select a nearby road." style="width:100%;display:block;cursor:crosshair"><span hidden style="position:absolute;transform:translate(-50%,-50%);pointer-events:none;color:#ffdd44;text-shadow:0 0 3px black;font-size:26px">◉</span></div>
      <small>Approximate road positions · <a href="https://erlc-tools.com/map-api" target="_blank" rel="noopener">Map data by ER:LC Tools</a></small></details>
      <div id="tpResult" aria-live="polite"></div><div id="tpManage"></div><p role="status"></p>`;
    const q=s=>root.querySelector(s), status=q('[role=status]'),list=q('#tpList'),result=q('#tpResult'),manage=q('#tpManage');
    const button=(parent,label,action)=>{
      const b=document.createElement('button');b.type='button';b.className='btn';b.textContent=label;b.onclick=action;parent.append(b);
    };
    let saved=[],configure=false,data,online=false;
    function nearestRoad(x,z){
      const distance=r=>(r[0]-x)**2+(r[2]-z)**2;
      const road=data.roads.reduce((a,b)=>!a||distance(b)<distance(a)?b:a,null);
      return road&&distance(road)<=450**2?road:null;
    }
    // The automatic teleport form used to store zero in place of the height.
    function withHeight(place){
      if(place.y!=null&&(place.y!==0||place.exactHeight))return place;
      const road=nearestRoad(place.x,place.z);
      return {...place,y:road?.[1],estimated:true};
    }
    async function change(place){
      if(!active()||!configure)return;
      try{
        await request('/api/teleports',sessionToken,'POST',place,guild);
        if(active()){await showTeleports('moderation');if(activeGuildId===guild)root.open=true}
      }catch(e){status.textContent=e.message}
    }
    function edit(place={}){
      manage.innerHTML=`<form style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px">${['name','x','y','z'].map(k=>'<label>'+k.toUpperCase()+'<input required maxlength="60" style="max-width:160px" name="'+k+'" '+(k==='name'?'':'type="number" step="any" '+(k==='y'?'min="0" max="2000"':'min="-6200" max="6200"'))+'></label>').join('')}<button class="btn">${online?"Save for server":"Copy command"}</button></form>`;
      const f=q('#tpManage form');
      for(const k of ['name','x','y','z'])f.elements[k].value=place[k]??'';
      if(place.estimated)status.textContent=place.y==null?'Enter a height (Y) before saving.':'Check the suggested road height (Y) before saving.';
      f.onsubmit=e=>{
        e.preventDefault();
        const {name,x,y,z}=Object.fromEntries(new FormData(f));
        const destination={name:name.trim(),x:+x,y:+y,z:+z,exactHeight:true};
        if(!online){choose(destination,true);return}
        if(saved.some(p=>p.name.toLowerCase()===name.trim().toLowerCase())&&!confirm('Replace this saved destination?'))return;
        change(destination);
      };
    }
    function choose(place,custom=false){
      if(!active())return;
      const {name,x,y,z}=place;
      if(![x,y,z].every(Number.isFinite)){
        result.textContent='This destination needs a height (Y). A server manager can add it using Edit.';
        return;
      }
      const command=':toc '+[x,y,z].join(', ');
      const note=place.estimated?'\nEstimated height from a nearby road.':custom?'':'\nApproximate road position.';
      if(!confirm('Copy the command for '+name+'?\n'+command+note))return;
      const field=document.createElement('input'),message=document.createElement('p');
      field.readOnly=true;field.value=command;field.setAttribute('aria-label','ER:LC chat command');
      field.onclick=()=>field.select();
      const actions=document.createElement('div');actions.className='gate-actions';
      result.replaceChildren(field,actions,message);
      async function copyCommand(){
        if(!active()||!result.contains(field))return;
        try{
          await navigator.clipboard.writeText(command);
          message.textContent='Copied. Paste into ER:LC chat and press Enter to travel.';
        }catch{
          if(!active()||!result.contains(field))return;
          field.focus();field.select();
          message.textContent='Copy the selected command manually and paste it into ER:LC chat.';
        }
      }
      button(actions,'Copy command',copyCommand);
      if(configure&&!custom)button(actions,'Save this place',()=>edit(place));
      const mark=q('span');mark.hidden=false;mark.style.left=(z+5426.2)/10710*100+'%';mark.style.top=(4641.8-x)/10710*100+'%';
      copyCommand();
    }
    function near(name,x,z){
      const road=nearestRoad(x,z);
      if(!road){status.textContent='No road close enough. Choose a point closer to a street.';return}
      status.textContent='';choose({name,x:road[0],y:road[1],z:road[2]});
    }
    function render(){
      const term=q('#tpSearch').value.trim().toLowerCase();
      list.replaceChildren();
      for(const p of saved.filter(p=>p.name.toLowerCase().includes(term))){
        button(list,'★ '+p.name,()=>choose(p,true));
        if(configure){
          button(list,'Edit '+p.name,()=>edit(p));
          button(list,'Remove '+p.name,()=>confirm('Remove '+p.name+' for this server?')&&change({name:p.name,remove:true}));
        }
      }
      for(const [name,x,z] of data.places.filter(p=>p[0].toLowerCase().includes(term)).slice(0,term?50:6))
        button(list,name,()=>near(name,x,z));
      if(!list.children.length)list.textContent='No matching destinations.';
    }
    try{
      data=await fetch('assets/erlc-places.json').then(r=>r.json());
      if(!active())return;
      q('#tpSearch').oninput=render;render();
      const img=q('img'), season=q('select'),postal=q('[type=checkbox]');
      img.onerror=()=>status.textContent='Map unavailable. Search by name instead.';
      img.onclick=e=>{
        if(img.naturalWidth!==5355||img.naturalHeight!==5355){status.textContent='Map scale unavailable. Search by name instead.';return}
        near('Map point',4641.8-e.offsetY/img.clientHeight*10710,e.offsetX/img.clientWidth*10710-5426.2);
      };
      const update=()=>img.src='https://api.erlc.gg/maps/'+season.value+(postal.checked?'_postals':'_blank')+'.png';
      season.onchange=postal.onchange=update;
      q('details').ontoggle=()=>{if(q('details').open&&!img.src)update()};
      const response=await request('/api/teleports',sessionToken,'GET',undefined,guild);
      if(!active())return;
      online=true;saved=response.places.map(withHeight);configure=response.configure===true;
      if(configure)button(manage,'Add exact coordinates',()=>edit());
      render();
    }catch(e){if(!active())return;
      if(data && currentAccess?.canManageSettings)button(manage,'Enter exact coordinates',()=>edit());
      status.textContent=data?'Shared destinations are unavailable. Map search still works.':'Map data unavailable. '+e.message}
  }
  const commands = [
    {name:"Host a session", cmd:"/session", desc:"Set up /session start, /session status and /session end for this server.", access:"Administrator", page:"sessions", permission:"canConfigureSessions"},
    {name:"Connect ER:LC", cmd:"/server connect", desc:"Connect this server's ER:LC private-server API key.", access:"Manage Server", page:"connection", focus:"#apiServerKey", permission:"canManageSettings"},
    {name:"Server status", cmd:"/server status", desc:"View the live server and capacity.", access:"Members", page:"server"},
    {name:"Live players", cmd:"/server players", desc:"View the current player roster.", access:"Members", page:"server"},
    {name:"Ban records", cmd:"/server bans", desc:"Search this server's ER:LC ban list.", access:"Moderator", page:"bans", focus:"#banSearch", permission:"canModerate"},
    {name:"Check a ban", cmd:"/server check", desc:"Check a Roblox ID against the ban list.", access:"Moderator", page:"moderation", focus:"#lookup-id", permission:"canModerate"},
    {name:"Kick a player", cmd:"/server kick", desc:"Review and confirm a kick for an online player.", access:"Moderator", page:"moderation", focus:"[data-action-type='kick'] input", permission:"canModerate"},
    {name:"Ban a player", cmd:"/server ban", desc:"Review and confirm a ban for a Roblox user.", access:"Senior staff", page:"moderation", focus:"[data-action-type='ban'] input", permission:"canSenior"},
    {name:"Remove a ban", cmd:"/server unban", desc:"Open the unban form and review the removal.", access:"Senior staff", page:"moderation", focus:"[data-action-type='unban'] input", permission:"canSenior"},
  ];
  const pageTitle=name=>$("#page-"+name)?.dataset.title || name;
  function showAuthorization(slot,guild){
    slot.replaceChildren();
    if(currentAccess.canManageSettings && currentAccess.erlcConfigured){
      const info=document.createElement("p");
      info.textContent="Server owner only. Check that ER:LC shows your intended private server and CommunityDesk before authorizing. This may exempt the app from API safety checks. ";
      const link=document.createElement("a");
      link.textContent="Review CommunityDesk authorization ↗";
      link.target="_blank";link.rel="noopener noreferrer";
      slot.replaceChildren(info);
      request("/api/erlc/authorization",sessionToken,"GET",undefined,guild).then(({serverId})=>{
        if(!info.isConnected||activeGuildId!==guild)return;
        if(typeof serverId!=="string"||!/^[a-zA-Z0-9]+$/.test(serverId))throw Error();
        link.href="https://api.erlc.gg/server-owners/server/"+serverId+"/authorize/259348779140610003";
        link.className="btn small"; info.append(link);
      }).catch(()=>{info.textContent="Authorization link unavailable. Check your ER:LC connection."});
    }
  }
  function showRobloxGate(){
    closeLogs();
    const guild=activeGuildId, card=$("#page-roblox-link");
    showTeleports("roblox-link");
    panel.clear();
    $$(".page").forEach(el=>el.classList.toggle("active",el===card));
    $("#crumbName").textContent="Link Roblox";
    $("#sidebar").classList.remove("open");
    card.innerHTML=`<article class="card form-card"><h2>Link your Roblox account</h2>
      <label class="field">Discord server<select id="linkGuild"></select></label>
      <p>Join the private ER:LC server for <strong></strong> to verify your account once. Your existing staff permissions still apply.</p>
      <button class="btn">Link Roblox account</button>
      <div hidden>
        <form class="field"><label for="rbUserId">Roblox user ID</label><input id="rbUserId" inputmode="numeric" pattern="[1-9][0-9]{0,14}" required placeholder="Number from your Roblox profile URL"><button class="btn">Send in-game code</button></form>
        <form class="field"><label for="rbLinkCode">Private code from ER:LC</label><input id="rbLinkCode" autocomplete="one-time-code" maxlength="10" pattern="[a-fA-F0-9]{10}" required><button class="btn">Verify and open dashboard</button></form>
        <small>Never enter your Roblox password or share the code. Your link is also used for session attendance on this server.</small>
      </div><p role="status"></p></article>`;
    card.querySelector("strong").textContent=currentAccess.guildName;
    const source=$("#workspaceGuild"),picker=$("#linkGuild");
    picker.replaceChildren(...Array.from(source.options,o=>o.cloneNode(true)));
    picker.value=guild;picker.disabled=source.disabled;
    picker.onchange=()=>{source.value=picker.value;source.dispatchEvent(new Event("change"))};
    const start=card.querySelector("button"),status=card.querySelector("[role=status]");
    if(!currentAccess.erlcConfigured){
      start.hidden=true;
      status.textContent="A server manager needs to connect ER:LC before verification is available.";
      return;
    }
    const slot=document.createElement("div");start.before(slot);
    showAuthorization(slot,guild);
    start.onclick=()=>{start.hidden=true;card.querySelector("div").hidden=false;$("#rbUserId").focus()};
    card.querySelectorAll("form").forEach((form,i)=>form.onsubmit=async e=>{
      e.preventDefault();
      const field=form.querySelector("input"), submit=form.querySelector("button");
      if(submit.disabled||guild!==activeGuildId)return;
      submit.disabled=true;
      status.textContent=i?"Verifying…":"Sending a private message in ER:LC…";
      const label=submit.textContent;
      submit.textContent=i?"Verifying…":"Sending…";
      const waiting=setTimeout(()=>{if(form.isConnected)status.textContent="Waiting for ER:LC. This request will retry automatically."},4000);
      const payload=i?{code:field.value.trim()}:{target:field.value.trim()};
      if(i)field.value="";
      try{
        const result=await request("/api/erlc/link",sessionToken,"POST",payload,guild);
        if(guild!==activeGuildId||!form.isConnected)return;
        status.textContent=result.message;
        if(result.linked)await loadDashboardAccess(guild);
        else if(result.sent){submit.dataset.sent="yes";$("#rbLinkCode").focus()}
      }catch(err){
        status.textContent=err.message;
        if(err.message.startsWith("ER:LC rejected the server key")){
          status.textContent="The saved ER:LC key for "+currentAccess.guildName+" was rejected. Check the Discord server above. ";
          if(currentAccess.canManageSettings){
            const repair=document.createElement("button");
            repair.className="btn";repair.textContent="Reconnect this server";
            repair.onclick=()=>{
              if(guild!==activeGuildId)return;
              $$(".page").forEach(el=>el.classList.toggle("active",el.id==="page-connection"));
              $("#crumbName").textContent="Reconnect ER:LC";
              $("#apiConnectionStatus").textContent="Key rejected. Enter the current private-server key for "+currentAccess.guildName+".";
              $("#apiConnectionStatus").className="api-connect-status error";
              $("#apiServerKey").focus();
            };
            status.append(repair);
          }else status.append("Ask a server manager to reconnect ER:LC.");
        }
      }
      finally{clearTimeout(waiting);submit.disabled=false;submit.textContent=submit.dataset.sent?"Resend in-game code":label}
    });
  }
  let reviewVersion=0;
  async function reviewRequests(feedback=""){
    const root=$("#page-requests"), access=currentAccess, guild=activeGuildId, version=++reviewVersion;
    if(!cindro || !access?.canManageSettings || !guild)return;
    const valid=()=>version===reviewVersion && access===currentAccess && guild===activeGuildId && root.classList.contains("active");
    const directory="/api/erlc/directory", join="/api/erlc/join";
    const fetchRows=(path,body)=>request(path,sessionToken,body?"POST":"GET",body??undefined,guild);
    root.innerHTML='<div class="page-head"><div><h1>Requests</h1><p class="sub"></p></div><button class="btn">Refresh requests</button></div><div class="grid" aria-live="polite"></div>';
    root.querySelector(".sub").textContent=access.guildName;
    root.querySelector("button").onclick=()=>reviewRequests();
    if(feedback){
      const notice=document.createElement("p");
      notice.setAttribute("role","status");
      notice.textContent=feedback;
      root.querySelector(".page-head").after(notice);
    }
    if(!access.robloxLinked && access.erlcConfigured){
      const link=document.createElement("button");
      link.className="btn small";
      link.textContent="Link Roblox for game tools";
      link.onclick=()=>showPage("overview");
      root.querySelector(".sub").after(link);
    }
    const grid=root.querySelector(".grid");
    const groups=[
      ["Parent server requests",directory,null,data=>(data.links||[]).filter(r=>r.incoming && r.state==="pending"),"parent"],
      ["Department membership",directory,{kind:"departmentAccess",action:"list"},data=>data.requests.filter(r=>!r.approved),"departmentAccess"],
      ["Moderator dashboard access",join,null,data=>data.members.filter(r=>!r.approved),"dashboard"]
    ];
    await Promise.all(groups.map(async ([heading,path,body,read,kind])=>{
      const section=document.createElement("section");
      section.innerHTML='<h2>'+heading+'</h2><p class="sub">Loading…</p>';
      grid.append(section);
      const note=section.querySelector("p");
      try{
        const rows=read(await fetchRows(path,body));
        if(!valid())return;
        note.textContent=rows.length?rows.length+" pending":"No pending requests";
        for(const row of rows){
          const parent=kind==="parent", dept=kind==="departmentAccess";
          const title=dept?row.applicant+" → "+row.name:row.name;
          const detail=parent?row.home+" → "+row.parent+" · Discord server "+row.sourceGuild+(row.creator?" · Creator "+row.creator:""):"Discord ID "+row.member;
          const card=document.createElement("article");
          card.className="card form-card";
          card.style.overflowWrap="anywhere";
          card.innerHTML='<h3>'+esc(title)+'</h3><p class="sub">'+esc(detail)+'</p>'+
            (parent?'<details><summary>Ranks and rules</summary><p style="white-space:pre-wrap">'+esc(row.ranks||"No ranks listed")+'<br>'+esc(row.rules||"No rules listed")+'</p></details>':"")+
            '<div class="section-row"><button class="btn primary">Approve</button><button class="btn">Decline</button></div><p role="status"></p>';
          section.append(card);
          card.querySelectorAll("button").forEach((btn,i)=>btn.onclick=async()=>{
            if(!valid() || !confirm(btn.textContent+" "+title+" for "+access.guildName+"?"))return;
            const controls=root.querySelectorAll("button");
            controls.forEach(b=>b.disabled=true);
            try{
              await fetchRows(path,{...(kind==="dashboard"?{}:{kind}),id:row.id,action:i?"decline":parent?"accept":"approve"});
              if(valid())await reviewRequests((i?"Declined":"Approved")+" — "+title);
            }catch(error){
              if(valid())card.querySelector("[role=status]").textContent=error.message;
            }finally{controls.forEach(b=>b.disabled=false);}
          });
        }
      }catch(error){if(valid())note.textContent=error.message;}
    }));
  }
  function showPage(name) {
    reviewVersion++;
    $("#page-hr").replaceChildren();
    if(name==="hr" && (!cindro || !currentAccess?.canView))name="overview";
    $("#page-requests").replaceChildren();
    if(name==="requests" && (!cindro || !currentAccess?.canManageSettings))name="overview";
    if(!["requests","hr"].includes(name) && dashboardMode==="erlc" && currentAccess && !currentAccess.robloxLinked){
      if(!currentAccess.erlcConfigured && currentAccess.canManageSettings)name="connection";
      else return showRobloxGate();
    }
    $("#page-roblox-link").replaceChildren();
    const landing = dashboardMode === "bot" ? "bot" : "overview";
    if (!sections[dashboardMode].has(name)) name = landing;
    if (name==="staff-roles" && !currentAccess?.canManageSettings) name=landing;
    if (currentAccess && ((name==="moderation" && !panelAllowed()) || (name==="bans" && !currentAccess.canModerate))){name="overview";toast("This page requires the Discord Staff role.","error");}
    if(currentAccess&&name==="staff-access"&&(!currentAccess.isOwner || currentAccess.usesJoinCodes===false)){name="bot";}
    if(name==="sessions"&&!currentAccess?.canConfigureSessions) name="overview";
    if(currentAccess&&name==="connection"&&!currentAccess.canManageSettings){name="overview";toast("Manage Server is required to connect the ER:LC API.","error");}
    if(currentAccess&&name==="roles"&&!currentAccess.canManageSettings){name="bot";toast("Manage Server is required to change this server’s settings.","error");}
    if (panelOnly() && name!=="logs") name = "moderation";
    else if (dashboardMode === "erlc" && currentAccess && !currentAccess.erlcConfigured && !["moderation","staff-roles","logs","requests","hr"].includes(name)) {
      name = currentAccess.canManageSettings ? "connection" : "overview";
    }
    if(name==="connection")showAuthorization($("#erlcAuthSlot"),activeGuildId);
    $$(".page").forEach(node=>node.classList.toggle("active",node.id==="page-"+name));
    $$(".nav-item").forEach(node=>node.classList.toggle("active",node.dataset.page===name));
    $("#crumbName").textContent=pageTitle(name);
    history.replaceState(null,"","#"+(name==="overview"?"dashboard":name));
    $("#sidebar").classList.remove("open");
    showTeleports(name);
    panel.show(name);
    if(name==="requests")reviewRequests();
    if(name==="hr"){
      const mount=document.createElement("div"),guild=activeGuildId,access=currentAccess;
      $("#page-hr").append(mount);
      import("./cindro-hr.js?v=1").then(({openHR})=>{
        if(!mount.isConnected || currentAccess!==access)return;
        openHR(mount,body=>{
          if(currentAccess!==access || activeGuildId!==guild)throw Error("Server changed.");
          return request("/api/erlc/directory",sessionToken,"POST",{kind:"shiftHR",...body},guild);
        },access.guildName);
      }).catch(()=>{mount.textContent="Unable to load activity. Refresh to retry.";});
    }
    if(name==="logs" && cindro) openLogs(); else closeLogs();
    if(name==="server") loadServer(); if(name==="bans") loadBans(); if(name==="staff-access") loadOwnerRequests();
    if(name==="sessions") editSession();
    if(name==="roles") loadSettings();
    if(name==="bot" && currentAccess?.canManageSettings) loadBotSettings();
  }
  function showDashboard(mode, wanted) {
    if (panelOnly() && !cindro) { location.replace("cindro-dashboard.html#moderation"); return; }
    $(".dashboard-switch").hidden=cindro || panelOnly();
    dashboardMode = mode;
    const locationWithMode = new URL(location.href);
    if(cindro) locationWithMode.searchParams.delete("workspace");
    else locationWithMode.searchParams.set("workspace", mode);
    history.replaceState(null, "", locationWithMode);
    $$("[data-dashboard]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.dashboard === mode)));
    $$("[data-dashboard-nav]").forEach(node => node.hidden = node.dataset.dashboardNav !== mode);
    const hrButton=$("nav [data-page=hr]"), access=currentAccess;
    hrButton.hidden=true;
    if(cindro && mode==="erlc" && access.canView){
      request("/api/erlc/directory",sessionToken,"POST",{kind:"shiftHR",action:"check"}).then(result=>{
        if(currentAccess===access && dashboardMode==="erlc")hrButton.hidden=!result.allowed;
      }).catch(()=>{});
    }
    $("nav [data-page=requests]").hidden=!cindro || mode!=="erlc" || !currentAccess.canManageSettings;
    const connected = currentAccess.erlcConfigured;
    $("#erlcSetupNeeded").hidden = connected;
    $("#erlcOverviewContent").hidden = !connected;
    $("nav [data-page='overview']").hidden = !connected && currentAccess.canManageSettings;
    const card=$("#page-connection");
    const authSlot=$("#erlcAuthSlot");
    authSlot.replaceChildren();

    card.querySelector("h1").textContent=connected?"ER:LC key saved":"Connect your server";
    card.querySelector(".sub").textContent=(currentAccess.guildName||activeGuildId)+(connected?" · A key is already saved for this server.":" · No key saved for this server.");
    card.querySelector(".api-connect-card p").textContent=connected?"Leave the field blank to keep your saved key. Only enter a new key if you want to replace it.":"Enter this server’s ER:LC API key once. It is saved only after verification.";
    $("#apiServerKey").placeholder=connected?"New key (only to replace the saved key)":"Paste your ER:LC API key";
    $("#apiConnectionStatus").textContent=connected?"Saved • The existing key stays hidden.":"";
    $("#apiConnectionStatus").className="api-connect-status"+(connected?" success":"");
    $("#connectErlcButton").textContent=connected?"Replace & test":"Connect & test";
    $("#sessionNav").hidden=!connected || !currentAccess.canConfigureSessions;
    $("#serverConnectionNav").hidden = !currentAccess.canManageSettings;
    $("#ownerConnectButton").hidden = !currentAccess.canManageSettings;
    $$("nav [data-page='server'], nav [data-page='moderation'], nav [data-page='bans'], nav [data-page='commands']")
      .forEach(node => node.hidden = !connected || (["moderation", "bans"].includes(node.dataset.page) && !currentAccess.canModerate));
    $("nav [data-page='moderation']").hidden = !panelAllowed();
    $("nav [data-page='logs']").hidden = !cindro || !currentAccess.robloxLinked;
    $("nav [data-page='staff-roles']").hidden = !currentAccess.canManageSettings;
    if (panelOnly()) $("nav [data-page='overview']").hidden=true;
    $("#panelLive").hidden = !connected || !currentAccess.canModerate;
    $("#crumbGuild").textContent = mode === "bot" ? "Discord bot" : "ER:LC";
    $("#sideServerState").textContent = mode === "bot" ? "Discord connected" : panelOnly() ? "Moderation access" : connected ? "Checking ER:LC…" : "API key needed";
    $("#connectionLabel").textContent = $("#sideServerState").textContent;
    $("#connectionPill").classList.toggle("online", mode === "bot");
    $("#connectionPill").classList.toggle("offline", mode === "erlc" && !connected);
    $("#refreshButton").hidden = mode === "erlc" && (!connected || !currentAccess.robloxLinked);
    if(mode==="erlc" && !currentAccess.robloxLinked && connected){
      $("#sideServerState").textContent=$("#connectionLabel").textContent="Link Roblox to continue";
      $$("[data-dashboard-nav='erlc']").forEach(el=>el.hidden=true);
    }
    showPage(wanted);
    if (mode === "erlc" && connected && currentAccess.robloxLinked) {
      const guildId = activeGuildId;
      loadHealth().then(available => {
        if (available && dashboardMode === "erlc" && guildId === activeGuildId && $("#page-overview").classList.contains("active")) {
          loadServer();
          if (currentAccess.canModerate) loadBans();
        }
      });
    }
  }
  const fmt=value=>Number.isFinite(Number(value))?String(value):"—";
  const now=()=>new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"});
  function setConnected(connected,label) {
    if (dashboardMode === "erlc") {
      const pill=$("#connectionPill"); pill.classList.toggle("online",connected); pill.classList.toggle("offline",!connected);
      $("#connectionLabel").textContent=label||(connected?"ER:LC connected":"API unavailable");
      $("#sideServerState").textContent=connected?"ER:LC connected":"API unavailable";
    }
    $("#apiState").textContent=connected?"CONNECTED":"OFFLINE"; $("#apiState").classList.toggle("online",connected);
    $("#statStatus").textContent=connected?"Online":"Offline"; $("#statStatus").className="stat-value status-value "+(connected?"online":"offline");
    $("#serverPageStatus").textContent=connected?"Online":"Offline"; $("#serverPageStatus").className="stat-value status-value "+(connected?"online":"offline");
  }
  async function loadHealth() {
    try {
      const data=await api("/api/health"),server=data.server||{}; setConnected(true,"ER:LC connected");
      $("#overviewServerName").textContent=server.name||"ER:LC private server";
      $("#overviewPlayers").textContent=fmt(server.players); $("#overviewCapacity").textContent=fmt(server.maxPlayers); $("#overviewUpdated").textContent=now();
      $("#statPlayers").textContent=fmt(server.players); $("#serverPageName").textContent=server.name||"ER:LC private server";
      $("#serverPagePlayers").textContent=fmt(server.players); $("#serverPageCapacity").textContent=fmt(server.maxPlayers); $("#serverPageUpdated").textContent=now();
      $("#navPlayers").textContent=fmt(server.players); return true;
    } catch(error) {
      if (error.name === "AbortError") return false;
      setConnected(false,"ER:LC offline"); $("#overviewServerName").textContent="ER:LC connection unavailable";
      $("#statPlayers").textContent="—"; $("#overviewPlayers").textContent="—"; $("#overviewCapacity").textContent="—";
      if (dashboardMode === "erlc") $("#sideServerState").textContent=error.message.includes("Sign in")?"Sign in required":"Check server key";
      return false;
    }
  }
  function playersHtml(players,limit) {
    const list=limit?players.slice(0,limit):players;
    if(!list.length)return '<div class="empty"><strong>No players found</strong>The server roster is currently empty.</div>';
    return '<div class="table-wrap"><table><thead><tr><th>Player</th><th>Roblox ID</th><th>Team</th><th>Permission</th></tr></thead><tbody>'+list.map(p=>'<tr><td class="player-name">'+esc(p.name)+'</td><td class="mono">'+esc(p.id)+'</td><td>'+esc(p.team||"—")+'</td><td>'+esc(p.permission||"—")+'</td></tr>').join("")+'</tbody></table></div>';
  }
  async function loadServer() {
    $("#playersTable").replaceChildren();
    $("#overviewRoster").replaceChildren();
    $("#rosterCount").textContent = "—";
    if(!await loadHealth())return;
    try {const data=await api("/api/players");const players=data.players||[];$("#playersTable").innerHTML=playersHtml(players);$("#overviewRoster").innerHTML=playersHtml(players,5);$("#rosterCount").textContent=players.length+" player"+(players.length===1?"":"s");}
    catch(error){if(error.name!=="AbortError")$("#playersTable").innerHTML='<div class="empty"><strong>Could not load roster</strong>'+esc(error.message)+'</div>';}
  }
  function bansHtml(bans) {
    if(!bans.length)return '<div class="empty"><strong>No ban entries returned</strong>The API ban list is empty.</div>';
    const actions = currentAccess?.canSenior === true;
    return '<div class="table-wrap"><table><thead><tr><th>Player</th><th>Roblox ID</th>'+(actions ? '<th>Action</th>' : '')+'</tr></thead><tbody>'+bans.map(b=>'<tr><td class="player-name">'+esc(b.name)+'</td><td class="mono">'+esc(b.id)+'</td>'+(actions ? '<td><button class="btn small" type="button" data-unban-id="'+esc(b.id)+'">Review unban</button></td>' : '')+'</tr>').join("")+'</tbody></table></div>';
  }
  function applyBanSearch(){const q=$("#banSearch").value.toLowerCase();$$("#bansTable tbody tr").forEach(row=>row.hidden=!row.textContent.toLowerCase().includes(q));}
  async function loadBans() {
    try{const data=await api("/api/bans");const bans=data.bans||[];$("#bansTable").innerHTML=bansHtml(bans);$("#banCount").textContent=bans.length+" record"+(bans.length===1?"":"s");$("#statBans").textContent=String(bans.length);applyBanSearch();}
    catch(error){if(error.name==="AbortError")return;$("#bansTable").innerHTML='<div class="empty"><strong>Could not load ban list</strong>'+esc(error.message)+'</div>';$("#banCount").textContent="—";$("#statBans").textContent="—";}
  }
  function canOpenCommand(item) {
    return !item.permission || currentAccess?.[item.permission] === true;
  }
  function openPageForCommand(cmd) {
    const item = commands.find(c => c.cmd === cmd);
    if (!item || !canOpenCommand(item)) return;
    showPage(item.page);
    if (item.page === "moderation") $("#panelLive").open = true;
    if (item.focus) $(item.focus)?.focus();
  }
  function renderLibrary(query="") {
    const available = commands.filter(canOpenCommand);
    $("#commandCount").textContent = String(available.length);
    const filtered=available.filter(c=>(c.name+" "+c.cmd+" "+c.desc+" "+c.access).toLowerCase().includes(query.toLowerCase()));
    $("#commandLibrary").innerHTML=filtered.map(c=>'<article class="command-card"><div class="command-head"><h3>'+esc(c.name)+'</h3></div><p>'+esc(c.desc)+'</p><div class="command-meta"><span class="pill live">'+esc(c.access)+'</span><button class="btn small" type="button" data-open-command="'+esc(c.cmd)+'">Open</button></div></article>').join("")||'<div class="empty">No command matches that search.</div>';
  }
  const permissions = { monitor: "View server", moderate: "Check bans and kick", ban: "Ban and unban" };
  const logLabels = {
    shift_logs: "Shift logs",
    command_logs: "Command logs",
    moderation_logs: "Moderation logs",
    chat_logs: "Chat edits and deletions",
  };
  const option = (id, name, selected) => '<option value="'+esc(id)+'"'+(selected ? " selected" : "")+'>'+esc(name)+'</option>';
  function displayWorkspaces(access) {
    const guilds = Array.isArray(access?.guilds) ? access.guilds : [];
    const selected = guilds.find(guild => String(guild.id) === activeGuildId);
    for (const picker of $$("[data-workspace-picker]")) {
      picker.innerHTML = guilds.map(guild => option(guild.id, guild.name, guild === selected)).join("");
      picker.disabled = guilds.length < 2;
    }
    $("#gateWorkspace").hidden = !sessionToken || guilds.length < 2;
    $("#crumbGuild").textContent = selected?.name || "ER:LC";
    const shiftLink = $("#openShiftGuild");
    shiftLink.hidden = !/^[0-9]{17,20}$/.test(activeGuildId);
    if (shiftLink.hidden) shiftLink.removeAttribute("href");
    else shiftLink.href = "https://discord.com/channels/" + activeGuildId;
  }

  const se = id => document.getElementById("se"+id);
  const checkIds = name => [...se(name).querySelectorAll(":checked")].map(el=>el.value);
  const sessionFields = ["Channel","Format","Title","Message","Color","Code","Ping","Interaction","Emoji","Role"];
  let editingGuild = "", sessionRevision = 0;
  function editorStatus(message,error=false){
    se("Status").textContent=message;
    se("Status").dataset.error=String(error);
  }
  // Keep the setting in the existing guild-scoped question field for Worker compatibility.
  const goalSuffix=/\n\[(?:Auto-start|Minimum): ([1-9][0-9]{0,2}) confirmations\]$/;
  function autoNote(){return "\n["+(se("Auto").value==="on"?"Auto-start":"Minimum")+": "+Number(se("Goal").value)+" confirmations]";}
  // Store both messages atomically in the existing guild-scoped announcement.
  let pollDefaults={answers:["Yes","No"],hours:1};
  const hostingMark="\n[PM Hosting v1]\n";
  function hostingMessage(){
    const embed=se("HostingFormat").value==="embed", ping=se("HostingPing").value;
    const message=se("Message").value.trim();
    if(se("Poll").value!=="on" || !se("HostingMessage").value.trim()) return message;
    return message+hostingMark+[se("HostingFormat").value,se("HostingColor").value,ping,
      ping==="roles"?checkIds("HostingMentions").join(","):"",
      embed?se("HostingTitle").value.trim():"","",se("HostingMessage").value.trim()].join("\n");
  }
  function sessionPreview(){
    const embed = se("Format").value==="embed", method=se("Interaction").value, notify=se("Ping").value;
    const poll=se("Poll").value==="on";
    const auto=poll && se("Auto").value==="on";
    const rich=se("HostingFormat").value==="embed",ping=se("HostingPing").value;
    se("HostingEmbed").hidden=!rich;
    se("HostingTitle").required=poll && rich && !!se("HostingMessage").value.trim();
    se("HostingMentions").hidden=ping!=="roles";
    se("HostingPingHint").hidden=ping==="none";
    se("Room").textContent=(1200-hostingMessage().length)+" characters remaining across both announcements and poll settings. Leave this message blank for attendance only.";
    se("GoalField").hidden=se("Goal").disabled=!poll;
    se("Goal").required=auto;
    se("StartLabel").textContent=auto?"Automatic startup":"/session start";
    se("Question").maxLength=(auto||se("Goal").value)?200-autoNote().length:200;
    se("PollFields").hidden=!poll;
    se("Question").required=poll;
    se("Flow").textContent=poll?"Open voting with /session poll. Use /session start when ready to close voting and post the announcement.":"Use /session start to post the announcement directly.";
    if(auto) se("Flow").textContent="Open voting with /session poll. The bot posts the startup announcement at "+se("Goal").value+" confirmations.";
    else if(poll && se("Goal").value) se("Flow").textContent="Open voting with /session poll. Use /session start once "+se("Goal").value+" people confirm.";
    se("Embed").hidden=!embed;
    se("Title").required=embed;
    se("Mentions").hidden=notify!=="roles";
    se("PingHint").hidden=notify==="none";
    se("Emoji").parentElement.hidden=method!=="reaction";
    const hostNames=[...se("Hosts").querySelectorAll(":checked")].map(c=>c.parentElement.textContent);
    se("HostsSummary").textContent=hostNames.length?"Host roles · "+hostNames.join(", "):"Host roles · Administrators only";
    se("Destination").textContent=se("Channel").selectedOptions[0]?.textContent || "No channel selected";
    const tags={server:currentAccess?.guildName,host:currentAccess?.user?.name,code:se("Code").value||"{code}",time:new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})};
    const expand=text=>text.replace(/\{(server|code|host|time)\}/g,(_,key)=>tags[key]||"");
    const audience=(mode,id)=>mode==="roles" ? [...se(id).querySelectorAll(":checked")].map(r=>"@"+r.parentElement.textContent).join(" ") : mode==="none"?"":"@"+mode;
    se("PollSample").hidden=!poll;
    if(poll){
      const body=se("HostingMessage").value.trim();
      se("PollDestination").textContent=se("Destination").textContent;
      se("PollAudience").textContent=body?audience(ping,"HostingMentions"):"";
      se("PollHeading").textContent=body && rich?expand(se("HostingTitle").value):"";
      se("PollBody").textContent=expand(body);
      se("PollCard").classList.toggle("rich",!!body && rich);
      se("PollCard").style.borderColor=se("HostingColor").value;
      se("PollQuestion").textContent=se("Question").value.trim();
      se("PollMode").textContent=(method==="reaction"?se("Emoji").value+" Reaction voting":"Vote button")+(se("Goal").value?" · 0/"+se("Goal").value+" confirmed":"")+
        (auto?" · Automatic startup at "+se("Goal").value+" confirmations":" · Manual startup");
    }
    se("Audience").textContent=audience(notify,"Mentions");
    se("Heading").textContent=embed?expand(se("Title").value):"";
    se("Card").classList.toggle("rich",embed);
    se("Card").style.borderColor=se("Color").value;
    se("Body").textContent=expand(se("Message").value);
  }
  function showSession(data) {
    const n=data.notices||{};
    se("NoticeFields").disabled=!data.notices;
    se("NoticeFields").hidden=!data.notices;
    se("NoticeStatus").textContent=data.notices?"Save with your session settings. Changes apply to new polls.":"Attendance and private notices are awaiting the server update. Other session settings remain available.";
    for(const field of ["Required","Pm","Dm"])se(field).value=n[field.toLowerCase()]?"on":"off";
    se("Minutes").value=n.minutes??30;
    se("Kick").value=n.kick??30;
    const cfg=data.config || {format:"embed",title:"{server} is open",message:"Join {host} for a new ER:LC session. We start at {time}.",color:"#59b8ff",ping:"none",interaction:"button",emoji:"✅"};
    se("Channel").replaceChildren(new Option("Choose a Discord channel",""),...data.channels.map(c=>new Option("#"+c.name,c.id)));
    se("Role").replaceChildren(new Option("Track attendance only",""),...data.participants.map(r=>new Option(r.name,r.id)));
    for(const id of sessionFields) {
      const field=se(id);
      field.value=cfg[id.toLowerCase()]||"";
      if(id==="Title" && !field.value) field.value="{server} is open";
      if(field.tagName==="SELECT" && field.selectedIndex<0) field.selectedIndex=0;
    }
    se("Poll").value=(!data.config||cfg.poll)?"on":"off";
    const [startup,stored]=cfg.message.split(hostingMark);
    se("Message").value=startup;
    const [format,color,notify,roles,title,code,...lines]=(stored||"").split("\n");
    se("HostingFormat").value=format||"embed";
    se("HostingColor").value=color||"#59b8ff";
    se("HostingPing").value=notify||"none";
    se("HostingTitle").value=(!title || title==="{server} | Session Hosting")?"{server} | Server Poll":title;
    se("HostingMessage").value=stored?lines.join("\n"):data.config?"":"Our Session Hosting Team is preparing to open a session.\n\nPlease confirm only if you can join. If you confirm and fail to attend without a valid reason, you may face moderation action.";
    pollDefaults={answers:cfg.poll?.answers||["Yes","No"],hours:cfg.poll?.hours||1};
    const savedQuestion=cfg.poll?.question||"";
    const goal=savedQuestion.match(goalSuffix);
    se("Auto").value=goal?.[0].includes("Auto-start:")?"on":"off";
    se("Goal").value=goal?.[1]||(String(activeGuildId)==="1577055441702232146"?"5":"");
    se("Question").value=savedQuestion.replace(goalSuffix,"")||"Will you be joining this session?";
    for (const id of ["Hosts","Mentions","HostingMentions"]) {
      se(id).replaceChildren(...data.roles.map(role=>{
        const label=document.createElement("label"), box=document.createElement("input");
        box.type="checkbox"; box.value=role.id; box.checked=id==="HostingMentions"?(roles||"").split(",").includes(role.id):!!cfg[id.toLowerCase()]?.includes(role.id);
        label.append(box,role.name); return label;
      }));
    }
    se("Disable").hidden=!data.config;
    sessionPreview();
  }
  async function editSession(operation="load") {
    const guildId=activeGuildId, loading=operation==="load";
    if(!currentAccess?.canConfigureSessions || !guildId || (!loading && (editingGuild!==guildId || se("Save").disabled))) return;
    const revision=++sessionRevision;
    const payload={guildId,enabled:operation!=="disable",hosts:checkIds("Hosts"),mentions:checkIds("Mentions")};
    if(!loading && payload.enabled && !se("NoticeFields").disabled){
      if(!se("Minutes").reportValidity()||!se("Kick").reportValidity())return;
      payload.notices={required:se("Required").value==="on",minutes:Number(se("Minutes").value),pm:se("Pm").value==="on",dm:se("Dm").value==="on",kick:Number(se("Kick").value)};
    }
    for (const id of sessionFields) payload[id.toLowerCase()]=se(id).value;
    payload.poll=se("Poll").value==="on"?{question:se("Question").value,answers:pollDefaults.answers,hours:pollDefaults.hours}:null;
    if(!loading && payload.enabled && payload.poll) {
      const hosting=se("HostingMessage").value.trim();
      if(hosting && se("HostingPing").value==="roles" && ![1,2,3,4,5].includes(checkIds("HostingMentions").length)) return editorStatus("Select 1 to 5 roles for Server Poll.",true);
      if(hosting && (hosting+se("HostingTitle").value).includes("{code}")) return editorStatus("Remove {code} from Server Poll. Join codes belong in the startup announcement.",true);
      if((payload.title+payload.message).includes("{code}") && !payload.code) return editorStatus("Enter the startup join code or remove {code}.",true);
      payload.message=hostingMessage();
      if(payload.message.length>1200) return editorStatus("Shorten the announcements by "+(payload.message.length-1200)+" characters.",true);
      const q=payload.poll.question.trim();
      if(!q || goalSuffix.test(q)) return editorStatus("Enter a question and use the minimum votes field for the vote target.",true);
      if(se("Auto").value==="on" || se("Goal").value){
        if(!se("Goal").reportValidity()) return;
        payload.poll.question=q+autoNote();
        if(payload.poll.question.length>200) return editorStatus("Shorten the question to leave room for the vote target.",true);
      }
    }
    if(!loading && payload.enabled && (!se("Message").value.trim() || [se("Message"),se("HostingMessage")].some(el=>el.value.includes("[PM Hosting v1]")))) return editorStatus("Enter a startup message without reserved hosting markers.",true);
    if(!payload.poll) {payload.interaction="none";payload.role="";}
    if(loading) resetSession();
    se("Fields").disabled=se("Save").disabled=se("Disable").disabled=true;
    editorStatus(loading?"Loading session settings…":"Saving…");
    try {
      const data=await request("/api/erlc/session",sessionToken,loading?"GET":"PUT",loading?undefined:payload,guildId);
      if(guildId!==activeGuildId || revision!==sessionRevision) return;
      showSession(data);
      editingGuild=guildId;
      if(payload.notices && !data.notices)return editorStatus("The server did not confirm the attendance settings. Reload before editing.",true);
      editorStatus(loading?(data.config?"Saved setup loaded.":"Save once to enable hosting."):(data.config?(data.config.poll?(se("Auto").value==="on"?"Saved. Open /session poll to start automatically at "+se("Goal").value+" confirmations.":"Saved. Use /session poll first, then /session start."):"Saved. Hosts can use /session start in Discord."):"New session posts are disabled."));
    } catch (error) {
      if(revision===sessionRevision && error.name!=="AbortError") editorStatus(error.message,true);
    } finally {
      if(revision===sessionRevision && editingGuild===activeGuildId && editingGuild) se("Fields").disabled=se("Save").disabled=se("Disable").disabled=false;
    }
  }
  function resetSession() {
    editingGuild="";
    $("#sessionEditor").reset();
    editorStatus("");
    for(const id of ["Channel","Role","Mentions","HostingMentions","Hosts"]) se(id).replaceChildren();
    se("Disable").hidden=true;
    se("Fields").disabled=se("Save").disabled=true;
    sessionPreview();
  }
  $("#sessionEditor").addEventListener("input", sessionPreview);
  $("#sessionEditor").addEventListener("submit",e=>{ e.preventDefault(); editSession("save"); });
  se("Disable").addEventListener("click",()=>editSession("disable"));
  for (const chip of $$(".se-chips button")) chip.addEventListener("click",()=>{
    const field=se(chip.closest("[data-hosting]")?"HostingMessage":"Message");
    field.setRangeText(chip.textContent,field.selectionStart,field.selectionEnd,"end");
    field.focus(); sessionPreview();
  });

  function showSettings(data) {
    const roles = Array.isArray(data.roles) ? data.roles : [];
    const channels = Array.isArray(data.channels) ? data.channels : [];
    const rolePermissions = data.rolePermissions || {};
    $("#roleGrants").innerHTML = roles.length ? roles.map(role => {
      const current = rolePermissions[role.id] || [];
      const checks = Object.entries(permissions).map(([key, label]) =>
        '<label class="check-label"><input type="checkbox" value="'+key+'"'+(current.includes(key) ? " checked" : "")+'> '+esc(label)+'</label>'
      ).join("");
      return '<fieldset class="role-grant" data-role-id="'+esc(role.id)+'"><legend>'+esc(role.name)+'</legend><div class="permission-choices">'+checks+'</div></fieldset>';
    }).join("") : '<p class="muted">No configurable roles in this Discord server.</p>';
    $("#logChannels").innerHTML = Object.entries(logLabels).map(([key, label]) => {
      const saved = data.logChannels?.[key];
      return '<div class="field"><label for="'+key+'">'+label+'</label><select name="'+key+'" id="'+key+'">'+option("", "Off", !saved)+
        channels.map(c=>option(c.id, "#"+c.name, String(c.id)===String(saved))).join("")+'</select></div>';
    }).join("");
    $("#saveGuildSettings").disabled = false;
  }
  async function loadSettings() {
    $("#saveGuildSettings").disabled = true;
    $("#roleGrants").replaceChildren();
    $("#logChannels").replaceChildren();
    $("#guildSettingsStatus").textContent = "Loading server settings…";
    try {
      const data = await request("/api/settings", sessionToken);
      showSettings(data);
      $("#guildSettingsStatus").textContent = "";
    } catch (error) {
      if (error.name !== "AbortError") $("#guildSettingsStatus").textContent = error.message;
    }
  }
  $("#guildSettings").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#saveGuildSettings");
    const status = $("#guildSettingsStatus");
    if (!currentAccess?.canManageSettings || button.disabled) return;
    const rolePermissions = Object.fromEntries($$("[data-role-id]").map(row => [
      row.dataset.roleId, $$("input:checked", row).map(input => input.value),
    ]).filter(([, grants]) => grants.length));
    const logChannels = Object.fromEntries([...new FormData(event.currentTarget)].filter(([key]) =>
      Object.hasOwn(logLabels, key)
    ));
    const guildId = activeGuildId;
    button.disabled = true;
    status.textContent = "Saving…";
    try {
      showSettings(await request("/api/settings", sessionToken, "PUT", { rolePermissions, logChannels }));
      status.textContent = "Server settings saved.";
    } catch (error) {
      if (error.name !== "AbortError") status.textContent = error.message;
    } finally {
      if (guildId === activeGuildId) button.disabled = false;
    }
  });
  const moduleLabels = {
    leveling: ["Leveling", "Award XP for eligible messages. Members keep the XP they already earned."],
    raidProtection: ["Raid protection", "Filter message floods and mass mentions. Send join alerts to this server’s moderation log if enabled."],
    shifts: ["Staff shifts", "Allow staff to start new shifts. Active shifts can still be ended."],
    ticketAI: ["AI ticket replies", "Answer text questions in open tickets. Automatic replies still require the opener to opt in."],
  };
  let messageEditor = null;
  function showBotSettings(data) {
    if (String(data.guildId) !== activeGuildId) return;
    $("#botModules").innerHTML = Object.entries(moduleLabels).map(([key,[label, help]]) =>
      '<fieldset class="role-grant"><legend>'+esc(label)+'</legend><label class="check-label"><input name="'+key+
      '" type="checkbox"'+(data.modules[key] ? " checked" : "")+'> Enabled</label><p class="hint">'+esc(help)+'</p></fieldset>'
    ).join("");
    const root = $("#botTicketSettings");
    if (!data.canManageTickets) {
      root.textContent = "Only the server owner or a Discord administrator can edit member messages, ticket topics, staff roles and the transcript archive.";
    } else {
      root.innerHTML = '<div class="form-grid"><div class="field full"><label for="botArchive">Transcript archive</label><select name="archive" id="botArchive">'+
        option("", "Use Discord setup", !data.ticket) + data.archives.map(archive =>
          option(archive.id, "#"+archive.name+" · "+(data.roles.find(role => role.id === archive.staffRole)?.name || "Staff"),
            archive.id === data.ticket?.archiveChannel)
        ).join("")+'</select><p class="hint">Deny View Channel for @everyone and allow one staff role and the bot. Give the bot permission to send messages, embed links, attach files, and read history. The selected archive determines the staff role for new tickets.</p></div></div>';
      const archive = $("#botArchive");
      if (data.ticket && !data.archives.some(channel => channel.id === data.ticket.archiveChannel && channel.staffRole === data.ticket.staffRole)) {
        archive.add(new Option("Saved archive is unavailable", data.ticket.archiveChannel, true, true));
      }
      archive.dataset.roles = JSON.stringify(Object.fromEntries(data.archives.map(channel => [channel.id, channel.staffRole])));
      archive.dataset.initial = archive.value;
    }
    const box = $("#deskPanels");
    const page = messageEditor?.guild === activeGuildId ? messageEditor.currentTab() : "verify";
    box.replaceChildren();
    messageEditor = null;
    box.hidden = !data.canManageTickets;
    if (data.canManageTickets) {
      if (data.panels && window.createDeskPanels) {
        messageEditor = window.createDeskPanels(box, data.panels, activeGuildId, currentAccess.guildName, page);
      } else {
        box.textContent = "The message editor is unavailable. Reload the dashboard to try again.";
      }
    }
    $("#saveBotSettings").disabled = false;
  }
  async function loadBotSettings() {
    messageEditor = null;
    $("#deskPanels").inert = false;
    $("#deskPanels").hidden = true;
    $("#deskPanels").replaceChildren();
    $("#saveBotSettings").disabled = true;
    $("#botModules").replaceChildren();
    $("#botTicketSettings").replaceChildren();
    const status = $("#botSettingsStatus");
    status.textContent = "Loading bot settings…";
    try {
      showBotSettings(await request("/api/bot/settings", sessionToken));
      status.textContent = "";
    } catch (error) {
      if (error.name !== "AbortError") status.textContent = error.message;
    }
  }
  $("#botSettings").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#saveBotSettings");
    if (!currentAccess?.canManageSettings || button.disabled) return;
    const status = $("#botSettingsStatus");
    const values = new FormData(event.currentTarget);
    const body = { guildId: activeGuildId, modules: Object.fromEntries(Object.keys(moduleLabels).map(key => [key, values.has(key)])) };
    if (messageEditor && (messageEditor.guild !== activeGuildId || !messageEditor.collect(body))) {
      status.textContent = "Check your ticket topics before saving.";
      return;
    }
    const archive = $("#botArchive");
    if (archive && archive.value !== archive.dataset.initial) {
      body.ticket = archive.value ? { archiveChannel: archive.value, staffRole: JSON.parse(archive.dataset.roles)[archive.value] } : null;
    }
    button.disabled = true;
    const guildId = activeGuildId;
    status.textContent = "Saving…";
    $("#deskPanels").inert = true;
    try {
      const result = await request("/api/bot/settings", sessionToken, "PUT", body);
      if (guildId !== activeGuildId) return;
      showBotSettings(result);
      status.textContent = body.panels ? "Saved. The bot checks existing panels within about a minute. It needs access to the original posts." : "Saved. The bot applies changes within about 30 seconds.";
    } catch (error) {
      if (guildId === activeGuildId && error.name !== "AbortError") status.textContent = error.message;
    } finally {
      if (guildId === activeGuildId) {
        button.disabled = false;
        $("#deskPanels").inert = false;
      }
    }
  });
  renderLibrary();

  let pending=null;
  const modal=$("#actionModal");
  const openModal=data=>{pending=data;$("#modalTitle").textContent="Confirm "+data.action;$("#modalSummary").innerHTML="<b>Action:</b> "+esc(data.action)+"<br><b>Roblox ID:</b> "+esc(data.roblox_id)+"<br><b>Reason:</b> "+esc(data.reason);modal.classList.add("open");$("#confirmAction").focus();};
  const closeModal=()=>{modal.classList.remove("open");pending=null;};
  $("#cancelAction").addEventListener("click",closeModal); modal.addEventListener("click",e=>{if(e.target===modal)closeModal();}); document.addEventListener("keydown",e=>{if(e.key==="Escape")closeModal();});
  $("#confirmAction").addEventListener("click",async()=>{
    if(!pending)return;const data=pending;$("#confirmAction").disabled=true;$("#confirmAction").textContent="Sending…";
    try{const result=await api("/api/command",{method:"POST",body:JSON.stringify({...data,confirmation:true,senior_ack:data.senior_ack===true})});toast(result.message,"success");closeModal();if(data.action==="kick")await loadServer();if(data.action==="ban"||data.action==="unban")await loadBans();}
    catch(error){if(error.name!=="AbortError")toast(error.message,"error");}
    finally{$("#confirmAction").disabled=false;$("#confirmAction").textContent="Confirm and send";}
  });
  $$("[data-page]").forEach(node=>node.addEventListener("click",()=>showPage(node.dataset.page)));
  $$("[data-dashboard]").forEach(button => button.addEventListener("click", () => {
    if (currentAccess && button.dataset.dashboard !== dashboardMode) showDashboard(button.dataset.dashboard);
  }));
  $("#menuButton").addEventListener("click",()=>$("#sidebar").classList.toggle("open"));
  async function refresh(){const connected=await loadHealth();if(connected){const jobs=[loadServer()];if(currentAccess&&currentAccess.canModerate)jobs.push(loadBans());await Promise.all(jobs);toast("Server data refreshed.","success");}else toast("ER:LC API unavailable. No command was sent.","error");}
  $("#refreshButton").addEventListener("click",()=>dashboardMode === "bot" ? loadDashboardAccess() : $("#page-requests").classList.contains("active") ? reviewRequests() : logView ? $("#page-logs [data-reload]")?.click() : refresh());
  $$("[data-action='connect']").forEach(node=>node.addEventListener("click",async()=>{node.disabled=true;try{if(await loadHealth()){toast("ER:LC API connection is active.","success");await loadServer();}else toast("Could not connect. Check the private-server key.","error");}finally{node.disabled=false;}}));
  $$("[data-action='load-bans']").forEach(node=>node.addEventListener("click",loadBans));
  $("[data-action='check-ban']").addEventListener("click",()=>openPageForCommand("/server check"));
  $("[data-action='ban']").addEventListener("click",()=>openPageForCommand("/server ban"));
  $$("[data-moderation-form]").forEach(form=>form.addEventListener("submit",event=>{event.preventDefault();const values=new FormData(form);const senior=Boolean(values.get("senior_ack"));if((form.dataset.actionType==="ban"||form.dataset.actionType==="unban")&&!senior)return toast("Confirm senior moderation authority before proceeding.","error");openModal({action:form.dataset.actionType,roblox_id:String(values.get("roblox_id")||"").trim(),reason:String(values.get("reason")||"").trim(),senior_ack:senior});}));
  $("[data-lookup-form]").addEventListener("submit",async event=>{event.preventDefault();const id=$("#lookup-id").value.trim(),box=$("#lookupResult");box.innerHTML='<p class="muted result-line">Checking live ban list…</p>';try{const result=await api("/api/check-ban?roblox_id="+encodeURIComponent(id));box.innerHTML='<div class="tag '+(result.banned?"red":"green")+' result-line">'+(result.banned?"BANNED":"NOT BANNED")+'</div><p class="result-copy">'+esc(result.message)+'</p>';}catch(error){if(error.name!=="AbortError")box.innerHTML='<p class="result-copy error-text">'+esc(error.message)+'</p>';}});
  $("#banSearch").addEventListener("input",applyBanSearch); $("#commandSearch").addEventListener("input",event=>renderLibrary(event.target.value));
  document.addEventListener("click", event => {
    const opener = event.target.closest("[data-open-command]");
    if (opener) openPageForCommand(opener.dataset.openCommand);
    const unban = event.target.closest("[data-unban-id]");
    if (unban && currentAccess?.canSenior) {
      const form = $("[data-action-type='unban']");
      form.reset();
      form.elements.roblox_id.value = unban.dataset.unbanId;
      showPage("moderation");
      $("#panelLive").open = true;
      form.elements.reason.focus();
    }
  });
  function gateMessage(message,error=false){const node=$("#gateStatus");node.textContent=message;node.classList.toggle("gate-error",error);}
  function entryMessage(message,error=false){const node=$("#entryStatus");node.textContent=message;node.classList.toggle("gate-error",error);}
  async function prepareSignIn(){
    const button=$("#discordSignIn");
    button.disabled=true;button.textContent="Loading security check…";
    try{await renderCaptcha("login");button.textContent="Verify to continue with Discord";}
    catch(error){button.textContent="Secure sign-in unavailable";gateMessage(error.message,true);}
  }
  $("#discordSignIn").addEventListener("click",async()=>{
    const button=$("#discordSignIn"),token=captchaTokens.login;
    if(!token){gateMessage("Complete the Cloudflare check before continuing.",true);return;}
    button.disabled=true;button.textContent="Starting secure sign-in…";gateMessage("Verifying the security check…");
    try{
      const returnTo=new URL(window.location.pathname, window.location.origin);
      returnTo.searchParams.set("workspace", dashboardMode);
      const result=await request("/auth/discord/url","","POST",{
        return_to:returnTo.href,turnstile_token:token,policy_version:window.PM_POLICY.version,handoff:true,
      });
      resetCaptcha("login");
      if (dashboardMode==="erlc" && location.hash==="#sessions") sessionStorage.setItem("pm_open_sessions","1");
      else sessionStorage.removeItem("pm_open_sessions");
      sessionStorage.setItem("pm_login_flow_started","1");
      if (result.verifier) sessionStorage.setItem("pm_login_verifier",result.verifier);
      else sessionStorage.removeItem("pm_login_verifier");
      sessionStorage.setItem("pm_remember_choice",$("#rememberLogin").checked?"yes":"no");
      if (dashboardMode==="erlc" && ["#moderation","#staff-roles"].includes(location.hash)) sessionStorage.setItem("pm_open_panel",location.hash);
      window.location.assign(result.url);
    }catch(error){resetCaptcha("login");button.textContent="Verify to continue with Discord";gateMessage(error.message,true);}
  });
  let directoryButton;
  function setDirectory(access,entry=false) {
    directoryButton?.remove();
    directoryButton = null;
    const previousDialog=document.getElementById("cd-directory");previousDialog?.close();previousDialog?.remove();
    if (!cindro || !access) return;
    const button = document.createElement("button");
    directoryButton = button;
    button.className = "cd-launch";
    button.type = "button";
    button.textContent = "My dashboards";
    button.setAttribute("aria-haspopup","dialog");
    button.onclick = async () => {
      button.disabled = true;
      try {
        const {openDirectory} = await import("./cindro-directory.js?v=hr-1");
        if (button !== directoryButton || access !== currentAccess) return;
        button.disabled = false;
        openDirectory({...access,entry,signOut,noAccess:!access.canView&&!panelOnly(),refreshAccess:()=>loadDashboardAccess(activeGuildId),
          join:data=>request("/api/erlc/join",sessionToken,data?"POST":"GET",data),dispatchOrigin:apiBase()},
          (method, body) => method==="GET" ? request("/api/erlc/directory",sessionToken,"POST",{kind:"workspace"}) :
            request("/api/erlc/directory", sessionToken, method, body),
          id => {
            if (id === activeGuildId) {
              $("#dashboardApp").hidden=false;
              showDashboard("erlc",entry?location.hash.slice(1):"overview");
              entry=false;
              return;
            }
            const picker = $("#workspaceGuild");
            picker.value = id;
            if (picker.value) picker.dispatchEvent(new Event("change"));
          });
      } catch {
        if(entry) displayGate(access,"Could not load the workspace picker. Check access to retry.");
        toast("Could not open My servers. Refresh to try again.", "error");
      } finally { button.disabled = false; }
    };
    $(".cindro-bar nav").prepend(button);
    if(entry)button.click();
  }
  function displayGate(access,errorMessage=""){
    closeLogs();
    setDirectory(null);
    $("#siteEntryGate").hidden=true;$("#dashboardApp").hidden=true;$("#accessGate").hidden=false;
    $("#rememberLabel").hidden=Boolean(sessionToken);
    $("#gateSignOut").hidden=!sessionToken;$("#discordSignIn").hidden=Boolean(sessionToken);$("#signInAgreement").hidden=Boolean(sessionToken);
    $("#refreshAccess").hidden=!sessionToken;
    $("#joinCodeInfo").hidden=access?.usesJoinCodes===false;
    if(errorMessage){$("#gateTitle").textContent="Sign-in needs attention";gateMessage(errorMessage,true);$("#gateJoinForm").hidden=true;return;}
    if(!sessionToken){$("#gateTitle").textContent=cindro?"Open your dashboard":"Sign in to continue";gateMessage("Sign in with Discord to check your server membership.");$("#gateJoinForm").hidden=true;$("#joinCaptchaMount").hidden=true;$("#loginCaptchaMount").hidden=false;return;}
    if(access?.usesJoinCodes===false || access?.status==="forbidden"){
      $("#gateTitle").textContent="Access to this server is restricted";
      gateMessage("Ask a Discord administrator in this server to grant your role access.");
      $("#gateJoinForm").hidden=true;$("#joinCaptchaMount").hidden=true;$("#loginCaptchaMount").hidden=true;
      return;
    }
    if(access.status==="pending"){$("#gateTitle").textContent="Request waiting for review";gateMessage("Your join request is with the server owner. Check again after they review it.");$("#gateJoinForm").hidden=true;$("#joinCaptchaMount").hidden=true;$("#loginCaptchaMount").hidden=true;return;}
    $("#gateTitle").textContent="Enter your moderator code";
    gateMessage("Signed in as "+access.user.name+". Enter the code shared by the server owner; access still needs owner approval.");
    $("#gateJoinForm").hidden=false;$("#loginCaptchaMount").hidden=true;$("#joinCaptchaMount").hidden=false;
    renderCaptcha("join").catch(error=>gateMessage(error.message,true));
  }
  async function loadDashboardAccess(guildId = activeGuildId, remember = false){
    setDirectory(null);
    if(!sessionToken){displayGate(null);prepareSignIn();return;}
    try{
      let access=await request("/api/access", sessionToken, "GET", undefined, guildId);
      const selectionKey="pm_selected_guild_"+access.user.id;
      const previous=sessionStorage.getItem(selectionKey);
      if(!guildId && previous && previous!==String(access.guildId) && access.guilds?.some(g=>String(g.id)===previous)){
        try{access=await request("/api/access", sessionToken, "GET", undefined, previous)}
        catch(e){if(e.status!==403)throw e}
      }
      if (remember) await rememberLogin();
      currentAccess=access;
      sessionStorage.setItem(selectionKey,String(access.guildId));
      activeGuildId=String(currentAccess.guildId || guildId || "");
      displayWorkspaces(currentAccess);
      if(!cindro && !currentAccess.canView && !panelOnly()){displayGate(currentAccess);$("#discordSignIn").hidden=true;return;}
      $("#siteEntryGate").hidden=true;$("#accessGate").hidden=true;$("#dashboardApp").hidden=false;
      const accountLink=$(".pm-login");
      if (accountLink) {
        accountLink.textContent="My dashboard";
        accountLink.href=panelOnly()?"cindro-dashboard.html":"dashboard.html?workspace=bot";
      }
      $("#currentUserName").textContent=currentAccess.user.name;
      $("#currentUserRole").textContent=currentAccess.isOwner ? "Server owner" :
        currentAccess.canManageSettings ? "Server manager" :
        currentAccess.canSenior ? "Senior moderator" :
        currentAccess.canModerate ? "Moderator" : panelOnly() ? "Panel staff" : "Read-only access";
      const avatarSlot=$("#userAvatar");
      const initials=(currentAccess.user.name||"PM").slice(0,2).toUpperCase();
      avatarSlot.textContent=initials;
      if (currentAccess.user.avatar) {
        const picture=new Image();
        picture.alt="";
        picture.referrerPolicy="no-referrer";
        picture.onerror=()=>{if (picture.parentElement===avatarSlot) avatarSlot.textContent=initials;};
        avatarSlot.replaceChildren(picture);
        picture.src=currentAccess.user.avatar;
      }
      $("#staffAccessNav").hidden=!currentAccess.isOwner || currentAccess.usesJoinCodes===false;
      $("#rolesNav").hidden=!currentAccess.canManageSettings;
      $("#openBotRoles").hidden=!currentAccess.canManageSettings;
      $("#botSettings").hidden=!currentAccess.canManageSettings;
      $("#botReadOnly").hidden=currentAccess.canManageSettings;
      $("#botWorkspace").textContent="Manage the bot in "+currentAccess.guildName+".";
      $("#openBotGuild").href="https://discord.com/channels/"+encodeURIComponent(activeGuildId);
      $("#shiftLogSettings").hidden=!currentAccess.canManageSettings;
      $$("[data-page='moderation'],[data-page='bans']").forEach(node=>node.hidden=!currentAccess.canModerate);
      $("[data-action='check-ban']").hidden=!currentAccess.canModerate;
      $("[data-action='ban']").hidden=!currentAccess.canSenior;
      $$("#page-moderation [data-action-type='ban'],#page-moderation [data-action-type='unban']").forEach(node=>node.closest("article").hidden=!currentAccess.canSenior);
      renderLibrary($("#commandSearch").value);
      if(cindro){
        $("#dashboardApp").hidden=true;
        setDirectory(currentAccess,true);
      }else{
        showDashboard(dashboardMode, location.hash.slice(1));
        setDirectory(currentAccess);
      }
    }catch(error){
      if (error.name === "AbortError") return;
      if (error.status !== 401) {
        displayWorkspaces(currentAccess);
        displayGate(currentAccess,error.message+" Choose Check access status to retry without signing in again.");
        $("#loginCaptchaMount").hidden=true;
        $("#joinCaptchaMount").hidden=true;
        return;
      }
      markSaved(false);
      $("#loginCaptchaMount").hidden=false;
      $("#joinCaptchaMount").hidden=true;
      sessionStorage.removeItem("pm_discord_session");sessionToken="";currentAccess=null;displayGate(null,error.message);prepareSignIn();
    }
  }
  for (const picker of $$("[data-workspace-picker]")) {
    picker.addEventListener("change", async () => {
      const guildId = picker.value;
      if (!guildId || guildId === activeGuildId) return;
      workspaceRequests.abort();
      closeLogs();
      panel.clear();
      sessionRevision++; resetSession();
      workspaceRequests = new AbortController();
      for (const node of $$("[data-workspace-picker]")) node.disabled = true;
      closeModal();
      $("#modalSummary").replaceChildren();
      $("#toast").textContent = "";
      $("#toast").className = "toast";
      for (const form of $$("[data-moderation-form], [data-lookup-form]")) form.reset();
      for (const id of ["lookupResult", "overviewRoster", "playersTable", "bansTable", "roleGrants", "logChannels", "botModules", "botTicketSettings", "deskPanels", "botSettingsStatus", "pendingRequests", "approvedMembers", "activeCode"]) {
        $("#"+id).replaceChildren();
      }
      for (const id of ["overviewPlayers", "overviewCapacity", "overviewUpdated", "statPlayers", "statBans", "serverPagePlayers", "serverPageCapacity", "serverPageUpdated", "navPlayers", "rosterCount", "banCount", "requestCount", "statStatus", "apiState", "connectionLabel", "serverPageStatus", "sideServerState", "guildSettingsStatus", "apiConnectionStatus"]) {
        $("#"+id).textContent = "—";
      }
      $("#apiServerKey").value = "";
      $("#overviewServerName").textContent = "ER:LC private server";
      $("#serverPageName").textContent = "ER:LC private server";
      $("#dashboardApp").hidden = true;
      $("#accessGate").hidden = false;
      $("#gateTitle").textContent = "Opening server";
      $("#gateJoinForm").hidden = true;
      gateMessage("Checking your Discord role…");
      history.replaceState(null, "", "#dashboard");
      await loadDashboardAccess(guildId);
    });
  }
  function showEntryGate(){
    setDirectory(null);
    $("#dashboardApp").hidden=true;
    $("#accessGate").hidden=true;
    $("#siteEntryGate").hidden=false;
    const button=$("#entryContinueButton");
    button.disabled=true;
    button.textContent="Preparing security check…";
    entryMessage("Complete the bot check each time you open the Discord Bot Dashboard.");
    renderCaptcha("entry").then(()=>{
      if(!captchaTokens.entry)button.textContent="Complete the check to continue";
    }).catch(error=>{
      button.textContent="Verification unavailable";
      entryMessage(error.message,true);
    });
  }
  async function initializeAccess(){
    const url=new URL(location.href);
    const code=url.searchParams.get("pm_login");
    const verifier=sessionStorage.getItem("pm_login_verifier");
    let returned=new URLSearchParams(url.hash.slice(1)).get("pm_session");
    const loginFlow=Boolean((code||returned)&&sessionStorage.getItem("pm_login_flow_started")==="1");
    sessionStorage.removeItem("pm_login_flow_started");
    sessionStorage.removeItem("pm_login_verifier");
    const remember=loginFlow && sessionStorage.getItem("pm_remember_choice")==="yes";
    const panelLink=sessionStorage.getItem("pm_open_panel");
    sessionStorage.removeItem("pm_remember_choice");
    sessionStorage.removeItem("pm_open_panel");
    if(code||returned){
      const resumeSessions=loginFlow && dashboardMode==="erlc" && sessionStorage.getItem("pm_open_sessions")==="1";
      sessionStorage.removeItem("pm_open_sessions");
      const resumePanel=loginFlow && ["#moderation","#staff-roles"].includes(panelLink)?panelLink:"";
      url.searchParams.delete("pm_login");
      history.replaceState(null,"",url.pathname+url.search+(resumeSessions?"#sessions":resumePanel));
      if (code) {
        $("#gateTitle").textContent="Finishing Discord sign-in";
        $("#discordSignIn").hidden=true;
        gateMessage("Checking your Discord access…");
        try {
          if (!loginFlow || !verifier) throw new Error("Open Discord authorization in the same tab where you started sign-in.");
          const result=await request("/auth/discord/finish","","POST",{code,verifier});
          if (!/^[a-f0-9]{64}$/.test(result.token)) throw new Error("Could not confirm your Discord sign-in. Please try again.");
          returned=result.token;
        } catch(error) {
          displayGate(null,error.message);
          prepareSignIn();
          return;
        }
      }
      sessionToken=returned;sessionStorage.setItem("pm_discord_session",sessionToken);
      markSaved(false);
    }
    if (!returned) sessionToken=/(?:^|;\s*)pm_signed_in=1(?:;|$)/.test(document.cookie) ? cookieSession : sessionStorage.getItem("pm_discord_session")||"";
    if(sessionToken&&!loginFlow&&!cindro){showEntryGate();return;}
    await loadDashboardAccess(activeGuildId,remember);
  }
  $("#entryContinueButton").addEventListener("click",async()=>{
    const button=$("#entryContinueButton"),token=captchaTokens.entry;
    if(!token){entryMessage("Complete the Cloudflare check before continuing.",true);return;}
    button.disabled=true;button.textContent="Checking…";entryMessage("Verifying the security check…");
    try{
      await request("/security/entry","","POST",{turnstile_token:token});
      resetCaptcha("entry");
      $("#siteEntryGate").hidden=true;
      await loadDashboardAccess();
    }catch(error){
      resetCaptcha("entry");
      button.textContent="Complete the check to continue";
      entryMessage(error.message,true);
    }
  });
  $("#submitJoinCode").addEventListener("click",async()=>{
    const button=$("#submitJoinCode"),code=$("#joinCodeInput").value.trim(),captcha=captchaTokens.join;if(!code)return gateMessage("Enter the join code from the server owner.",true);if(!captcha)return gateMessage("Complete the Cloudflare check before requesting access.",true);
    button.disabled=true;gateMessage("Sending your request…");
    try{const result=await callServer("submitModeratorJoinCode",sessionToken,code,captcha);resetCaptcha("join");gateMessage(result.message);$("#gateTitle").textContent=result.status==="approved"?"Access approved":"Request waiting for review";$("#gateJoinForm").hidden=true;}
    catch(error){resetCaptcha("join");gateMessage(error.message,true);}
  });
  $("#joinCodeInput").addEventListener("keydown",event=>{if(event.key==="Enter")$("#submitJoinCode").click();});
  $("#refreshAccess").addEventListener("click",()=>loadDashboardAccess());
  async function signOut(){
    closeLogs();
    try {
      if(sessionToken) await callServer("logoutDashboard",sessionToken);
    } catch {
      return toast("Unable to sign out. Reconnect and try again.","error");
    }
    markSaved(false);
    sessionStorage.removeItem("pm_login_flow_started");
    sessionStorage.removeItem("pm_discord_session");
    sessionToken="";currentAccess=null;panel.clear();location.hash="";location.reload();
  }
  $("#topLogout").addEventListener("click",signOut);
  $("#gateSignOut").addEventListener("click",signOut);$("#signOutButton").addEventListener("click",signOut);
  async function loadOwnerRequests(){
    if(!currentAccess||!currentAccess.isOwner)return;
    $("#pendingRequests").innerHTML='<div class="empty">Loading requests…</div>';$("#approvedMembers").innerHTML='<div class="empty">Loading approved moderators…</div>';
    try{
      const data=await callServer("listModeratorRequests",sessionToken),requests=data.requests||[],approved=data.approved||[];
      $("#requestCount").textContent=String(requests.length)+" waiting";
      $("#pendingRequests").innerHTML=requests.length?requests.map(row=>'<div class="member-row"><span><b>'+esc(row.name)+'</b><small>Discord ID '+esc(row.userId)+' · requested '+new Date(row.requestedAt).toLocaleString()+'</small></span><span class="member-buttons"><button class="btn primary small" data-review="approve" data-user="'+esc(row.userId)+'">Approve</button><button class="btn small" data-review="deny" data-user="'+esc(row.userId)+'">Deny</button></span></div>').join(""):'<div class="empty"><strong>No pending requests</strong>New code requests will appear here.</div>';
      $("#approvedMembers").innerHTML=approved.length?approved.map(row=>'<div class="member-row"><span><b>'+esc(row.name)+'</b><small>Discord ID '+esc(row.userId)+' · approved '+new Date(row.approvedAt).toLocaleDateString()+'</small></span><button class="btn danger small" data-revoke-user="'+esc(row.userId)+'">Revoke access</button></div>').join(""):'<div class="empty"><strong>No approved moderators</strong>Approving a pending request adds them here.</div>';
    }catch(error){$("#pendingRequests").innerHTML='<div class="empty gate-error">'+esc(error.message)+'</div>';$("#approvedMembers").innerHTML='';}
  }
  $("#refreshRequests").addEventListener("click",loadOwnerRequests);
  $("#createJoinCode").addEventListener("click",async event=>{
    const button=event.currentTarget;button.disabled=true;
    try{const data=await callServer("createModeratorJoinCode",sessionToken);$("#activeCode").innerHTML='<div class="owner-code">'+esc(data.code)+'</div><small>Expires '+new Date(data.expiresAt).toLocaleString()+'. Copy it now; it will not be shown again.</small><div class="gate-actions"><button class="btn small" id="copyNewCode" type="button">Copy code</button></div>';$("#copyNewCode").addEventListener("click",async()=>{try{await navigator.clipboard.writeText(data.code);toast("Join code copied.","success");}catch{toast("Join code: "+data.code);}});toast("Join code created. Share it privately.","success");}
    catch(error){toast(error.message,"error");}finally{button.disabled=false;}
  });
  $("#revokeJoinCode").addEventListener("click",async()=>{try{await callServer("revokeModeratorJoinCode",sessionToken);$("#activeCode").textContent="Join code revoked.";toast("Join code revoked.","success");}catch(error){toast(error.message,"error");}});
  document.addEventListener("click",async event=>{
    const review=event.target.closest("[data-review]");
    if(review){review.disabled=true;try{await callServer("decideModeratorRequest",sessionToken,review.dataset.user,review.dataset.review);toast("Request "+review.dataset.review+"d.","success");await loadOwnerRequests();}catch(error){toast(error.message,"error");review.disabled=false;}return;}
    const revoke=event.target.closest("[data-revoke-user]");
    if(revoke){revoke.disabled=true;try{await callServer("revokeModeratorAccess",sessionToken,revoke.dataset.revokeUser);toast("Moderator access revoked.","success");await loadOwnerRequests();}catch(error){toast(error.message,"error");revoke.disabled=false;}}
  });
  $("#connectErlcButton").addEventListener("click",async()=>{
    const targetGuild=activeGuildId;
    const input=$("#apiServerKey"),button=$("#connectErlcButton"),status=$("#apiConnectionStatus");
    if(!currentAccess?.canManageSettings){status.textContent="Manage Server is required to connect this API key.";status.className="api-connect-status error";return;}
    const key=input.value.trim();
    if(!key){status.textContent="Paste your ER:LC private-server API key first.";status.className="api-connect-status error";input.focus();return;}
    input.value="";button.disabled=true;button.textContent="Testing…";status.textContent="Checking the key with your ER:LC server…";status.className="api-connect-status";
    try{
      await callServer("connectErlcServer",sessionToken,key);
      if(targetGuild!==activeGuildId)return;
      currentAccess.erlcConfigured = true;
      status.textContent="Connection saved.";status.className="api-connect-status success";
      if (dashboardMode === "erlc") showDashboard("erlc", "connection");
      toast("ER:LC API connected.","success");
    }catch(error){if(targetGuild!==activeGuildId)return;status.textContent=error.message||"Could not connect. Check the key and try again.";status.className="api-connect-status error";}
    finally{if(targetGuild===activeGuildId)input.value="";button.disabled=false;button.textContent=currentAccess?.erlcConfigured?"Replace & test":"Connect & test";}
  });
  window.addEventListener("pageshow", event => { if (event.persisted) cindro ? loadDashboardAccess() : showEntryGate(); });
  initializeAccess();
})();
