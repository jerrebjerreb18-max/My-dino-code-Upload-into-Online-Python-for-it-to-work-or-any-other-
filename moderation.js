// ER:LC dashboard. The existing live action forms retain their separate permission checks.
window.createModeratorPanel = function ({access, call, toast, esc, showPage}) {
  const $ = sel => document.querySelector(sel);
  const panel = $("#moderatorPanel"), roles = $("#moderatorRoles"), dialog = $("#panelDialog");
  const permissions = [
    ["warn","Warn","Create warning logs.","warn"],
    ["kick","Kick","Create kick logs.","kick"],
    ["ban","Ban","Create ban logs and complete Ban BOLOs.","ban"],
    ["bolo","Ban BOLO","Flag a player for a ban review.","flag"],
    ["note","Note","Write notes on specific players.","note"],
    ["admin","Administrator","Use every moderation panel permission, including deletion.","shield"],
    ["edit","Edit Log","Change the reason on a log.","edit"],
    ["delete","Delete Log","Permanently remove a log.","trash"],
    ["reset","Reset Previous Punishments Count","Start counting from zero without clearing history.","reset"],
    ["hide","Hide Log","Hide or reveal records and see hidden entries.","eye"],
    ["deleteAction","Delete Action","Remove a previous count reset.","undo"],
    ["shifts","Manage Shifts","End active dashboard shifts for other staff.","clock"]
  ];
  const types = {warn:"Warning",kick:"Kick",ban:"Ban",bolo:"Ban BOLO",note:"Note",reset:"Count reset"};
  const paths = {
    warn:"M12 8v5m0 3v.1 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
    kick:"M10 4H4v16h6 M9 12h12m-5-5 5 5-5 5",
    ban:"M5 5l14 14 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
    flag:"M5 21V4q4-3 8 0t7 0v10q-3 3-7 0t-8 0",
    note:"M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h3",
    shield:"M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M9 12l2 2 4-5",
    edit:"M4 16L17 3l4 4L8 20l-5 1z M14 6l4 4",
    trash:"M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15 M10 10v7m4-7v7",
    reset:"M4 10a8 8 0 1 1 1 7M4 4v6h6",
    eye:"M2 12Q12-4 22 12 12 28 2 12 M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
    undo:"M9 5l-6 6 6 6 M3 11h11q7 0 7 8",
    clock:"M12 7v5l3 2 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
    key:"M14 13a6 6 0 1 0-3-3L3 18v4h4v-3h3v-2z M17 7h.1",
    user:"M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21q0-7 8-7t8 7",
    search:"M16 16l5 5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
    copy:"M8 8h12v13H8z M4 16V3h12",
    plus:"M12 5v14M5 12h14",close:"M6 6l12 12M18 6 6 18",
    pulse:"M2 12h5l4-9 4 18 3-9h4",bolt:"M14 2 4 14h7l-1 8 10-12h-7z",
    calendar:"M4 5h16v16H4zM8 3v4m8-4v4M4 10h16",
    cmd:"M9 9V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z"
  };
  const icon = key => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[key]+'"/></svg>';
  const badge = name => '<span class="mp-avatar">'+esc(name.slice(0,2).toUpperCase())+'</span>';
  const btn = (act,label,cls="",attrs="") => '<button type="button" class="'+cls+'" data-mp="'+act+'" '+attrs+'>'+label+'</button>';
  const tool = (name,title,key=name) => btn(name,icon(key),"mp-icon",'aria-label="'+title+'" title="'+title+'"');
  const empty = (key,title,desc="") => '<div class="mp-empty">'+icon(key)+'<strong>'+esc(title)+'</strong><small>'+esc(desc)+'</small></div>';
  const date = t => new Date(t).toLocaleString([], {month:"short",day:"numeric",year:"numeric",hour:"2-digit",minute:"2-digit"});
  const can = p => access().panel?.permissions.includes(p);
  const dot = color => '<i style="--role-color:'+(/^#[0-9a-f]{6}$/i.test(color)?color:"#57cda4")+'"></i>';
  const colorName = r => '<span class="mp-tag">'+dot(r.color)+esc(r.name)+'</span>';
  const field = (name,body,required=true) => '<label><span>'+name+(required?' <b>*</b>':'')+'</span>'+body+'</label>';
  let page, epoch=0, seq=0, timer, tick, searchDelay, filterDelay, lookup=0, last, target, records=[], suggestions=[], roleData, shift, drift=0;
  let submitDialog;
  const fail = err => {
    if (err.name === "AbortError") return;
    if (err.status===401 || err.status===403) {
      const current=page==="staff-roles"?roles:panel;
      clear();
      current.innerHTML=empty("shield","Access changed","Reload the dashboard to check your current permissions.");
    }
    if (dialog.open) $("#mpError").textContent=err.message;
    else toast(err.message,"error");
  };
  async function api(path,body) {
    const n=epoch;
    try {
      const result=await call(path,body);
      if (n===epoch) return result;
    } catch (e) { if (n===epoch) throw e; }
    throw new DOMException("Panel closed","AbortError");
  }
  function modal(title,content,submit="",handler=null) {
    submitDialog=handler;
    dialog.innerHTML='<form><header><h2 id="mpDialogTitle">'+title+'</h2>'+tool("cancel","Close","close")+'</header>'+
      '<div class="mp-body">'+content+'<small id="mpError" role="alert"></small></div>'+
      (submit?'<footer>'+btn("cancel","Cancel")+'<button class="mint" type="submit">'+submit+'</button></footer>':'')+'</form>';
    if (!dialog.open) dialog.showModal();
    $(".mp-body").scrollTop=0;
    dialog.querySelector("input,textarea,button[type=submit]")?.focus();
  }
  dialog.addEventListener("submit",async e=>{
    e.preventDefault();
    if (!submitDialog || !e.submitter || e.submitter.disabled) return;
    const save=submitDialog;
    e.submitter.disabled=true;
    try {
      await save(new FormData(e.target));
      if (submitDialog===save) dialog.close();
    } catch (err) { fail(err); }
    finally { e.submitter.disabled=false; }
  });
  function renderRoles() {
    const q=$("#mpFilter").value.trim().toLowerCase();
    const rows=roleData.roles.filter(r=>r.name.toLowerCase().includes(q));
    $("#mpRoleList").innerHTML=rows.map(r=>{
      const link=roleData.choices.find(c=>c.id===r.discord_id);
      const desc=r.discord_id ? link ? "@"+link.name : "Link unavailable" : "Unlinked";
      const count=r.permissions.includes("admin")?"All panel permissions":r.permissions.length+" permissions";
      return '<div class="mp-role" data-id="'+esc(r.id)+'">'+colorName(r)+'<small>'+esc(desc)+'</small><small>'+count+'</small><div class="mp-tools">'+
        tool("roleEdit","Edit role","edit")+tool("roleDelete","Delete role","trash")+'</div></div>';
    }).join("") || (q ? empty("search","No matching roles") : empty("key","No roles here yet","Create a role to set staff permissions.")+btn("roleNew",icon("plus")+"Create Role","mint"));
    $("#mpNew").hidden=!roleData.roles.length;
  }
  async function loadRoles() {
    roles.innerHTML='<h1>Roles</h1><p>Configure staff roles and permissions</p><article class="mp-box">'+
      '<div class="mp-between"><div><h2>Server Roles</h2><p>Create and manage roles for your server members.</p></div>'+
      btn("roleNew",icon("plus")+"Create Role","mint",'id="mpNew" hidden')+'</div>'+
      '<input id="mpFilter" type="search" aria-label="Search roles" placeholder="Search roles"><div id="mpRoleList" aria-live="polite">Loading roles…</div></article>';
    roleData=await api("roles");
    renderRoles();
    $("#mpFilter").oninput=renderRoles;
  }
  function roleForm(r={permissions:[],color:"#48b68b"}) {
    const taken=roleData.roles.filter(item=>item.id!==r.id).map(item=>item.discord_id);
    const choices=roleData.choices.filter(c=>!taken.includes(c.id));
    const links=choices.map(c=>'<option value="'+esc(c.id)+'" '+(r.discord_id===c.id?"selected":"")+'>'+esc(c.name)+'</option>').join("");
    const toggles=permissions.map(([id,name,desc,key])=>
      '<label class="mp-grant">'+icon(key)+'<span><strong>'+name+'</strong><small>'+desc+'</small></span>'+
      '<input type="checkbox" role="switch" name="permissions" value="'+id+'" '+(r.permissions.includes(id)?"checked":"")+' aria-label="'+name+'"></label>').join("");
    modal(r.id?"Edit Role":"Create Role",
      field("Name",'<input required name="name" maxlength="48" value="'+esc(r.name)+'" placeholder="Moderator">')+
      field("Color",'<input name="color" type="color" value="'+esc(r.color)+'">')+
      field("Linked Discord Role",'<select name="discord_id"><option value="">Unlinked</option>'+links+'</select>',false)+
      '<small>Choose a staff-only role. Every holder of a linked role with permissions can read staff logs and use shifts. Unlinked roles grant no access.</small>'+
      '<h3>Permissions</h3><small>These switches add panel permissions. Live ER:LC commands and existing Discord permissions stay separate.</small>'+
      '<div class="mp-grants">'+toggles+'</div>',r.id?"Save Changes":icon("plus")+"Create Role",async data=>{
        roleData=await api("roles",{action:"save",id:r.id,...Object.fromEntries(data),permissions:data.getAll("permissions")});
        $("#mpFilter").value=""; renderRoles();toast("Role saved.","success");
      });
  }

  const elapsed = ms => {
    const s=Math.max(0,Math.floor(ms/1000));
    return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(n=>String(n).padStart(2,"0")).join(":");
  };
  function clock() {
    const mine=shift?.mine;
    if (!mine || !$("#mpTime")) return;
    $("#mpTime").textContent=elapsed(mine.started?(mine.paused||Date.now()+drift)-mine.started-mine.breaks:mine.worked);
  }
  async function shifts(body) {
    const data=await api("shifts",body);
    if (shift && data.now<shift.now) return;
    shift=data;drift=data.now-Date.now();
    const m=shift.mine, online=data.staff.filter(p=>p.started && !p.paused);
    const leave=m.leave_until>data.now;
    $("#mpDuty").innerHTML='<div class="mp-between"><span class="mp-status '+(m.started&&!m.paused?"on":"")+'">'+
      (m.paused?"On break":m.started?"On shift":leave?"On leave":"Off duty")+'</span><small>'+(m.started?"This shift":"Total worked")+
      '</small></div><strong id="mpTime"></strong><div class="mp-row">'+
      (m.started ? btn(m.paused?"resume":"break",m.paused?"Resume":"Start Break","amber")+btn("end","End Shift","red"):
        btn("start","Start Shift","mint"))+'</div>'+
      (leave?'<small>Leave until '+esc(date(m.leave_until))+'</small>':"");
    clock();
    $("#mpOnline").innerHTML='<div class="mp-between"><h3>Staff online</h3><span class="mp-count">'+online.length+'</span></div>'+
      (data.staff.length?data.staff.map(p=>'<div class="mp-person">'+badge(p.name)+'<span>'+esc(p.name)+'<small>'+
      (p.paused?"On break":p.started?"On shift":"On leave")+'</small></span>'+
      (can("shifts") && p.started && p.member!==access().user.id?btn("force","End","compact",'data-member="'+esc(p.member)+'"'):"")+'</div>').join(""):
      '<small>No active shifts</small>');
  }
  function choose(user) {
    target=user;lookup++;clearTimeout(searchDelay);
    $("#mpResults").replaceChildren();
    $("#mpUser").value=user?.name||"";
    $("#mpSearch").value="";
    $("#mpSelected").innerHTML=user?'<div class="mp-person">'+badge(user.name)+'<span>'+esc(user.name)+'<small>'+esc(user.id)+'</small></span>'+
      tool("copy","Copy Roblox ID")+'</div><a href="https://www.roblox.com/users/'+encodeURIComponent(user.id)+'/profile" target="_blank" rel="noopener noreferrer">Roblox profile ↗</a>'+
      (can("reset")?btn("reset","Reset previous count","compact"):""):"";
    $("#mpPalette").innerHTML=user?icon("user")+"User panel for "+esc(user.name)+"<kbd>Esc</kbd>":icon("cmd")+"Command Palette<kbd>/</kbd>";
    $("#mpExit").hidden=!user;
    $("#mpLogsTitle").textContent=user?user.name+"’s Logs":"Punishment Logs";
    $("#mpSearch").hidden=!!user;
    $("#mpLogForm button[type=submit]").disabled=!user;
    if (user) $("#mpKind")?.focus();
    logs().catch(fail);
  }
  function suggest() {
    const q=$("#mpUser").value.trim();
    if (target) {choose(null);$("#mpUser").value=q;}
    const current=++lookup;
    clearTimeout(searchDelay);suggestions=[];
    const list=$("#mpResults");
    list.replaceChildren();
    if (!q || (!/^\d+$/.test(q) && q.length<3)) return;
    searchDelay=setTimeout(async()=>{
      list.textContent="Searching Roblox…";
      try {
        const result=await api("players?q="+encodeURIComponent(q));
        if (current!==lookup) return;
        suggestions=result.players;
        list.innerHTML=suggestions.map((u,i)=>btn("choose",badge(u.name)+esc(u.name)+"<small>"+esc(u.id)+"</small>","",'data-index="'+i+'"')).join("")||"No player found";
      } catch (e) {if (current===lookup && e.name!=="AbortError") list.textContent=e.message;}
    },400);
  }
  function record(r) {
    const ctl=(r.kind==="bolo"&&!r.completed_at&&can("ban")?btn("complete","Complete","compact"):"")+
      (can("edit")&&r.kind!=="reset"?tool("edit","Edit log"):"")+
      (can("hide")?tool("hide",r.hidden?"Show log":"Hide log","eye"):"")+
      (can(r.kind==="reset"?"deleteAction":"delete")?tool("delete","Delete record","trash"):"");
    return '<article class="mp-record" data-log="'+r.id+'"><div class="mp-person">'+badge(r.author)+'<span>'+esc(r.author)+
      '<small>'+esc(date(r.created))+(r.edited?" · Edited":"")+'</small></span></div><strong class="mp-kind '+r.kind+'">'+types[r.kind]+
      (r.completed_at?" · Completed":"")+(r.hidden?" · Hidden":"")+'</strong><div>User '+btn("focus",esc(r.username),"plain")+
      '</div><div>Roblox Player ID '+esc(r.target)+tool("copy","Copy Roblox ID")+'</div><div class="mp-reason">Reason · '+
      esc(r.reason)+'</div><div>Previous Punishments · '+r.previous+'</div>'+(ctl?'<div class="mp-tools">'+ctl+'</div>':"")+'</article>';
  }
  async function logs(more=false,quiet=false) {
    const n=++seq;
    const params=new URLSearchParams({q:$("#mpSearch").value.trim()});
    if (target) params.set("target",target.id);
    if (more && records.length) params.set("before",records.at(-1).id);
    const list=$("#mpLogList");
    if (!more && !quiet) list.textContent="Loading records…";
    const result=await api("logs?"+params);
    if (n!==seq) return;
    records=more?records.concat(result.logs):result.logs;
    list.innerHTML=records.map(record).join("")||empty("note",params.get("q")||target?"No logs found":"No logs yet");
    $("#mpMore").hidden=!result.more;
  }
  function edit(r) {
    modal("Edit Log",field("Reason",'<textarea name="reason" required maxlength="512">'+esc(r.reason)+'</textarea>'),"Save Changes",async data=>{
      await api("logs",{action:"edit",id:r.id,reason:data.get("reason")});
      last=null;
      await logs();
    });
  }
  async function create(e) {
    e.preventDefault();
    const submit=e.target.querySelector("[type=submit]");
    if (submit.disabled || !target) return;
    submit.disabled=true;
    const player=target;
    try {
      const result=await api("logs",{action:"create",target:player.id,kind:$("#mpKind").value,reason:$("#mpReason").value});
      last=result.log;
      if (target===player) {$("#mpReason").value="";$("#mpKind").value="";}
      toast(can("edit")?"Log created. Press Ctrl+Z to edit.":"Log created.","success");
      await logs();
    } catch (err) {fail(err);}
    finally {submit.disabled=!target;}
  }
  function renderPanel() {
    const a=access(), opts=Object.keys(types).filter(k=>k!=="reset" && can(k));
    panel.innerHTML='<header>'+btn("palette",icon("cmd")+"Command Palette<kbd>/</kbd>","","id=mpPalette")+'</header>'+
      '<div class="mp-grid"><section><div id="mpSelected"></div><div class="mp-person">'+badge(a.user.name)+
      '<span><h2>'+esc(a.user.name)+' 👋</h2><small>'+esc(a.guildName)+'</small></span></div>'+
      (a.panel?.roles||[]).map(colorName).join("")+
      '<div id="mpDuty">Loading shift…</div><div class="mp-shortcuts">'+btn("leave",icon("calendar")+"Manage LOA","mint")+
      (!$("#panelLive").hidden?btn("actions",icon("bolt")+"Actions","blue"):"")+
      (a.canConfigureSessions?btn("session",icon("calendar")+"Manage Session","orange"):"")+
      (a.canManageSettings?btn("roles",icon("shield")+"Roles"):"")+'</div><div id="mpOnline"></div></section>'+
      '<section><h2>Create New Log</h2><form id="mpLogForm" autocomplete="off">'+
      field("User",'<input id="mpUser" placeholder="Enter username (Ctrl+I)" aria-controls="mpResults" maxlength="20" required>')+
      '<div id="mpResults" aria-live="polite"></div>'+
      (opts.length?field("Type",'<select id="mpKind" required><option value="" disabled selected>Select log type</option>'+
        opts.map(k=>'<option value="'+k+'">'+types[k]+'</option>').join("")+'</select>')+
        field("Reason",'<textarea id="mpReason" required maxlength="512" placeholder="e.g. Fail Roleplay"></textarea>')+
        '<button type="submit" class="mint" disabled>Create Log</button><small>Staff records only. No live command is sent.</small>':
        '<small>Your panel role can review logs but cannot create them.</small><button type="submit" hidden disabled></button>')+
      '</form>'+btn("exit","Exit user panel","","id=mpExit hidden")+'</section>'+
      '<section><div class="mp-between"><h2 id="mpLogsTitle">Punishment Logs</h2>'+tool("refresh","Refresh logs","reset")+'</div>'+
      '<input type="search" id="mpSearch" placeholder="Search username (Ctrl+F)" aria-label="Search logs by username or ID">'+
      '<div id="mpLogList"></div>'+btn("more","Load more","","id=mpMore hidden")+'</section></div>';
    $("#mpUser").oninput=suggest;
    $("#mpUser").onkeydown=e=>{
      if (e.key==="Enter" && !target) {
        e.preventDefault();
        const exact=suggestions.find(u=>u.name.toLowerCase()===e.target.value.toLowerCase() || u.id===e.target.value);
        if (exact) choose(exact);
        else $("#mpResults button")?.focus();
      }
    };
    $("#mpLogForm").onsubmit=create;
    $("#mpSearch").oninput=()=>{clearTimeout(filterDelay);filterDelay=setTimeout(()=>logs().catch(fail),280);};
    shifts().catch(fail);logs().catch(fail);
    tick=setInterval(clock,1000);
    timer=setInterval(()=>{
      if (document.hidden || dialog.open) return;
      shifts().catch(fail);
      if (records.length<=25) logs(false,true).catch(fail);
    },45000);
  }

  function palette() {
    const commands=[
      ["user","Find a player","Ctrl+I"],["search","Search logs","Ctrl+F"],
      [shift?.mine.started?"end":"start",shift?.mine.started?"End shift":"Start shift",shift?.mine.started?"Ctrl+E":"Ctrl+S"],
      ["leave","Manage leave",""]
    ];
    if (!$("#panelLive").hidden) commands.push(["actions","Live actions",""]);
    if (access().canManageSettings) commands.push(["roles","Roles",""]);
    if (access().canConfigureSessions) commands.push(["session","Manage session",""]);
    modal("Command Palette",'<input type="search" aria-label="Find a command" placeholder="Find a command">'+
      commands.map(([key,label,k])=>btn(key,label+(k?"<kbd>"+k+"</kbd>":""),"mp-command")).join(""));
    dialog.querySelector("input").oninput=e=>dialog.querySelectorAll(".mp-command").forEach(b=>b.hidden=!b.textContent.toLowerCase().includes(e.target.value.toLowerCase()));
  }
  async function act(button) {
    const key=button.dataset.mp;
    if (button.classList.contains("mp-command") || key==="cancel") dialog.close();
    if (key==="roleNew") return roleForm();
    if (key==="roleEdit" || key==="roleDelete") {
      const r=roleData.roles.find(r=>r.id===button.closest("[data-id]").dataset.id);
      if (key==="roleEdit") return roleForm(r);
      return modal("Delete Role","<p>Remove "+esc(r.name)+" and its panel permissions? The Discord role stays in place.</p>","Delete Role",async()=>{
        roleData=await api("roles",{action:"delete",id:r.id});renderRoles();
      });
    }
    const row=records.find(r=>r.id===Number(button.closest("[data-log]")?.dataset.log));
    switch(key) {
      case "palette": return target?choose(null):palette();
      case "user": return $("#mpUser").select();
      case "search": if (target) choose(null); return $("#mpSearch").focus();
      case "exit": return choose(null);
      case "focus": return choose({id:row.target,name:row.username});
      case "choose": return choose(suggestions[Number(button.dataset.index)]);
      case "edit": return edit(row);
      case "refresh": return Promise.all([shifts(),logs()]);
      case "more": return logs(true);
      case "copy":
        await navigator.clipboard.writeText(row?.target||target.id);
        return toast("Roblox ID copied.","success");
      case "hide": case "complete": case "delete": case "reset": {
        const labels={hide:row?.hidden?"Reveal log":"Hide log",complete:"Complete Ban BOLO",delete:"Delete record",reset:"Reset previous count"};
        const info={hide:"Only staff with Hide Log can see hidden entries.",complete:"Marks this record complete. No ER:LC ban will be issued.",
          delete:"This permanently removes the record.",reset:"Future logs will count punishments from this point on. Existing records stay visible."};
        const id=target?.id;
        return modal(labels[key],"<p>"+esc(row?.username||target?.name)+" · "+info[key]+"</p>",labels[key],async()=>{
          await api("logs",{action:key,id:row?.id,target:id,hidden:!row?.hidden});last=null;await logs();
        });
      }
      case "start": case "break": case "resume": case "end": return shifts({action:key});
      case "force": {
        const member=button.dataset.member;
        return modal("End Shift","<p>End the shift for "+esc(shift.staff.find(p=>p.member===member).name)+"?</p>",
          "End Shift",()=>shifts({action:"end",member}));
      }
      case "leave": {
        if (shift?.mine.started) return toast("End your shift before taking leave.");
        const active=shift?.mine.leave_until>Date.now()+drift;
        return modal("Leave of absence",active?"<p>On leave until "+esc(date(shift.mine.leave_until))+"</p>":
          field("Return date",'<input type="datetime-local" name="until" required>'),
          active?"End leave":"Start leave",d=>shifts({action:"leave",until:active?null:new Date(d.get("until")).getTime()}));
      }
      case "actions": {
        const live=$("#panelLive");
        live.open=true;
        if (target) live.querySelectorAll('[name="roblox_id"]').forEach(el=>{
          el.form.reset();el.value=target.id;
        });
        live.scrollIntoView({block:"start"});return;
      }
      case "session": return showPage("sessions");
      case "roles": return showPage("staff-roles");
    }
  }
  for (const root of [panel,roles,dialog]) root.addEventListener("click",async e=>{
    const button=e.target.closest("[data-mp]");
    if (!button || button.disabled) return;
    button.disabled=true;
    try {await act(button);} catch(err){fail(err);}
    finally {button.disabled=false;}
  });
  document.addEventListener("keydown",e=>{
    if (page!=="moderation" || dialog.open || e.repeat || !panel.getClientRects().length ||
        $("#actionModal")?.classList.contains("open")) return;
    const typing=e.target.matches("input,textarea,select,[contenteditable]");
    const ctrl=e.ctrlKey||e.metaKey,k=e.key.toLowerCase();
    if (k==="escape") {
      if ($("#mpResults").textContent) {lookup++;clearTimeout(searchDelay);$("#mpResults").replaceChildren();}
      else if (target) choose(null);
      return;
    }
    if (!ctrl && k==="/" && !typing) {e.preventDefault();return palette();}
    if (!ctrl || e.altKey || e.shiftKey) return;
    if (k==="enter" && $("#mpKind")) {e.preventDefault();return $("#mpLogForm button[type=submit]").click();}
    if (k==="z" && last && !typing && can("edit")) {e.preventDefault();return edit(last);}
    if (k==="i" || k==="f") {
      e.preventDefault();if (k==="f" && target) choose(null);
      return $(k==="i"?"#mpUser":"#mpSearch").select();
    }
    if (k==="s" || k==="e") {
      e.preventDefault();panel.querySelector('[data-mp="'+(k==="s"?"start":"end")+'"]')?.click();
    }
  });
  function clear() {
    epoch++;seq++;lookup++;page=null;
    clearTimeout(searchDelay);clearTimeout(filterDelay);clearInterval(tick);clearInterval(timer);
    dialog.close();dialog.replaceChildren();panel.replaceChildren();roles.replaceChildren();
    $("#panelLive").open=false;
    target=last=shift=roleData=submitDialog=null;records=[];suggestions=[];
  }
  return {clear,show(name){
    clear();page=name;
    if (name==="staff-roles") loadRoles().catch(fail);
    if (name==="moderation") renderPanel();
  }};
};
