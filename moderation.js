// ER:LC dashboard. The existing live action forms retain their separate permission checks.
window.createModeratorPanel = function ({access, call, toast, esc, showPage}) {
  const $ = sel => document.querySelector(sel);
  const panel = $("#moderatorPanel"), roles = $("#moderatorRoles"), dialog = $("#panelDialog");
  const permissions = [
    ["warn","Warnings","Record a warning.","warn"],
    ["kick","Kicks","Record a removal from the server.","kick"],
    ["ban","Bans","Record a ban or close a ban alert.","ban"],
    ["bolo","Ban alerts","Flag a player for review (BOLO).","flag"],
    ["note","Player notes","Add staff notes to a player’s history.","note"],
    ["admin","Full panel access","Grants all panel permissions, including deletion.","shield"],
    ["edit","Edit details","Change the reason on a log.","edit"],
    ["delete","Delete records","Permanently remove a log.","trash"],
    ["reset","Reset counts","Start counting from zero without clearing history.","reset"],
    ["hide","Record visibility","Hide or reveal records and see hidden entries.","eye"],
    ["deleteAction","Undo count resets","Remove a previous count reset.","undo"],
    ["shifts","Team shifts","End active dashboard shifts for other staff.","clock"]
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
  const badge = (name,src) => '<span class="mp-face" aria-hidden="true"><span>'+esc(name.slice(0,2).toUpperCase())+'</span>'+
    (src?'<img alt="" decoding="async" referrerpolicy="no-referrer" src="'+esc(src)+'">':"")+'</span>';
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
      (submit?'<footer>'+btn("cancel","Cancel")+'<button class="mp-primary" type="submit">'+submit+'</button></footer>':'')+'</form>';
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
  // Role directory and editor share a page so managers can see which role they're changing.
  const groups = [
    ["Record events","note",["warn","kick","ban","bolo","note"]],
    ["Maintain history","edit",["edit","hide","reset","delete","deleteAction"]],
    ["Staff controls","shield",["shifts","admin"]]
  ];
  const actions = Object.fromEntries(permissions.map(([id,...meta])=>[id,meta]));
  const search = (id,label) => '<label class="mp-find">'+icon("search")+'<input type="search" id="'+id+'" aria-label="'+label+'" placeholder="'+label+'"></label>';
  const heading = (title,controls) => '<div class="mp-pagehead"><div><div class="mp-kicker">'+icon("shield")+esc(access().guildName)+'</div><h1>'+title+'</h1></div><div class="mp-tools">'+controls+'</div></div>';
  let selectedRole=null, dirty=false;
  function renderRoles() {
    const q=$("#mpFilter").value.trim().toLowerCase();
    const items=roleData.roles.map(r=>({role:r,link:roleData.choices.find(c=>c.id===r.discord_id)}))
      .filter(({role,link})=>(role.name+" "+(link?.name||"")).toLowerCase().includes(q));
    $("#mpRoleCount").textContent=roleData.roles.length;
    $("#mpRoleList").innerHTML=items.map(({role:r,link})=>{
      const desc=r.discord_id ? link ? "@"+link.name : "Link unavailable" : "Unlinked";
      return btn("roleEdit",colorName(r)+'<small>'+esc(desc)+'</small>',"mp-role",
        'data-id="'+esc(r.id)+'" aria-pressed="'+(selectedRole===r.id)+'"');
    }).join("") || (q ? empty("search","No matches") : '<p class="mp-hint">Saved roles will appear here. Choose a color and select the permissions for your first role.</p>');
  }
  async function loadRoles() {
    roles.innerHTML=heading("Staff roles",btn("roleNew",icon("plus")+"New role","mp-primary","disabled"))+
      '<div class="mp-role-layout"><aside class="mp-directory"><div class="mp-between"><h2>Directory</h2><span id="mpRoleCount" class="mp-total"></span></div>'+
      search("mpFilter","Filter roles")+'<div id="mpRoleList">Loading roles…</div></aside>'+
      '<div id="mpEditor"></div></div>';
    roleData=await api("roles");
    $("#mpFilter").oninput=renderRoles;
    roles.querySelector('[data-mp="roleNew"]').disabled=false;
    roleForm(roleData.roles[0]);
  }
  function changeRole(role) {
    if (dirty && !window.confirm("Discard your unsaved role changes?")) return;
    roleForm(role);
    $("#mpEditor").scrollIntoView({block:"nearest"});
    if (!role) $("#mpEditor input[name=name]").focus();
  }
  function roleForm(r={permissions:[],color:"#c7f56f"}) {
    dirty=false;
    selectedRole=r.id||null;
    renderRoles();
    const taken=roleData.roles.filter(item=>item.id!==r.id).map(item=>item.discord_id);
    const choices=roleData.choices.filter(c=>!taken.includes(c.id));
    const links=choices.map(c=>'<option value="'+esc(c.id)+'" '+(r.discord_id===c.id?"selected":"")+'>'+esc(c.name)+'</option>').join("");
    const missing=r.discord_id && !choices.some(c=>c.id===r.discord_id);
    const rows=groups.map(([title,key,ids])=>
      '<fieldset><legend>'+icon(key)+title+'</legend><div class="mp-checks">'+ids.map(id=>{
        const [name,desc]=actions[id];
        return '<label class="mp-permission"><input type="checkbox" name="permissions" value="'+id+'" '+
          (r.permissions.includes(id)?"checked":"")+'><span><strong>'+name+'</strong><small>'+desc+'</small></span></label>';
      }).join("")+'</div></fieldset>').join("");
    $("#mpEditor").innerHTML='<form id="mpRoleForm"><div class="mp-between"><h2>'+(r.id?"Edit role":"New role")+'</h2>'+
      '<div id="mpSample"></div></div><div class="mp-fields">'+
      field("Role name",'<input required name="name" maxlength="48" value="'+esc(r.name)+'" placeholder="Night supervisor">')+
      field("Color",'<input name="color" type="color" value="'+esc(r.color)+'">')+
      field("Discord role",'<select name="discord_id"><option value="">Leave unlinked</option>'+links+'</select>',false)+'</div>'+
      (missing?'<p class="mp-warning">The linked Discord role is unavailable. Saving will remove the link unless you select another role.</p>':"")+
      '<p class="mp-hint">Link a staff role to give its members the selected permissions. Any permission includes viewing records and using shifts. Live ER:LC commands use separate permissions.</p>'+
      '<div class="mp-acl">'+rows+'</div><div class="mp-save"><strong id="mpSummary"></strong>'+
      '<div class="mp-tools">'+(r.id?btn("roleDelete",icon("trash")+"Delete","mp-danger"):"")+
      btn("discard","Cancel","mp-quiet")+'<button type="submit" class="mp-primary">'+(r.id?"Save changes":"Save role")+'</button></div></div></form>';
    const form=$("#mpRoleForm");
    const preview=()=>{
      const values=new FormData(form);
      const chosen=values.getAll("permissions");
      $("#mpSample").innerHTML=colorName({name:values.get("name").trim()||"Preview",color:values.get("color")});
      $("#mpSummary").textContent=(chosen.includes("admin")?"All panel permissions":chosen.length+" of "+permissions.length+" permissions")+
        (values.get("discord_id")?"":" · Unlinked");
    };
    form.oninput=()=>{dirty=true;preview();};
    preview();
    form.onsubmit=async e=>{
      e.preventDefault();
      const data=new FormData(form), name=data.get("name").trim();
      const save=form.querySelector("[type=submit]");
      if (save.disabled) return;
      if (!name) return form.elements.namedItem("name").focus();
      const lock=roles.querySelectorAll("button,input,select");
      lock.forEach(el=>el.disabled=true);
      try {
        roleData=await api("roles",{action:"save",id:r.id,name,color:data.get("color"),
          discord_id:data.get("discord_id"),permissions:data.getAll("permissions")});
        $("#mpFilter").value="";
        roleForm(roleData.roles.find(item=>r.id?item.id===r.id:item.name===name));
        toast("Staff role saved.","success");
      } catch(err) {fail(err);}
      finally {lock.forEach(el=>el.disabled=false);}
    };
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
    $("#mpDuty").innerHTML='<div class="mp-clock">'+icon("clock")+'<div><small>'+
      (m.paused?"Break":m.started?"On duty":leave?"On leave":"Off duty")+' · '+(m.started?"Current shift":"Total time")+
      '</small><strong id="mpTime"></strong></div></div><div class="mp-tools">'+
      (m.started?btn(m.paused?"resume":"break",m.paused?"Resume":"Take a break")+btn("end","End shift","mp-danger"):
        btn("start","Start shift","mp-light"))+
      btn("leave",icon("calendar")+(leave?"End leave":"Leave"),"mp-quiet")+'</div>'+
      (leave?'<small>Back '+esc(date(m.leave_until))+'</small>':"");
    clock();
    $("#mpOnlineCount").textContent=online.length+" on duty";
    $("#mpOnline").innerHTML=data.staff.map(p=>'<div class="mp-person">'+badge(p.name,p.avatar)+'<span>'+esc(p.name)+'<small>'+
      (p.paused?"On break":p.started?"On shift":"On leave")+'</small></span>'+
      (can("shifts") && p.started && p.member!==access().user.id?btn("force","End","compact",'data-member="'+esc(p.member)+'"'):"")+'</div>').join("")||
      '<small>No one is on shift or on leave.</small>';
  }
  function composer(open) {
    $("#mpLogForm").hidden=!open;
    $("#mpOpen").hidden=open;
    if (open) {
      $("#mpUser").focus();
      $("#mpUser").select();
      if (!target && !pickerOpen) suggest();
      $("#mpLogForm").scrollIntoView({block:"nearest"});
    } else {
      $("#mpLogForm").reset();
      choose(null);
      $("#mpOpen").focus();
    }
  }
  function choose(user) {
    closePicker();target=user;
    $("#mpUser").value=user?.name||"";
    $("#mpSearch").value="";
    $("#mpSelected").innerHTML=user?'<div class="mp-person">'+identity(user)+
      tool("copy","Copy Roblox ID")+'</div><div class="mp-tools"><a href="https://www.roblox.com/users/'+encodeURIComponent(user.id)+'/profile" target="_blank" rel="noopener noreferrer">Profile ↗</a>'+
      btn("change-player","Change player","mp-quiet")+
      (can("reset")?btn("reset","Reset count","mp-quiet"):"")+"</div>":"";
    $("#mpLogsTitle").textContent=user?user.name+" · history":"Case history";
    $("#mpSearch").closest("label").hidden=!!user;
    $("#mpLogForm button[type=submit]").disabled=!user;
    if (user) {
      if (!user.displayName && !user.headshot) {
        api("players?q="+encodeURIComponent(user.id)).then(({players})=>{
          const profile=players.find(p=>p.id===user.id);
          if (target===user && profile) {
            $("#mpSelected .mp-person").innerHTML=identity(profile)+tool("copy","Copy Roblox ID");
          }
        }).catch(()=>{}); // A historical record stays usable if the public profile is unavailable.
      }
      $("#mpLogForm").hidden=false;
      $("#mpOpen").hidden=true;
      ($("#mpKind input:checked")||$("#mpKind input")||$("#mpUser")).focus();
      $("#mpLogForm").scrollIntoView({block:"nearest"});
    }
    logs().catch(fail);
  }
  let livePlayers=[], rosterRequest=null, rosterUntil=0, rosterUnavailable=false;
  let matches=[], activeIndex=-1, searchStatus="", pickerOpen=false;
  function identity(user) {
    const name=esc(user.name), display=esc(user.displayName||user.name);
    return badge(user.name,user.headshot)+
      '<span class="mp-identity"><strong><bdi>'+display+'</bdi></strong><small>@'+name+'</small><small class="mp-account">'+esc(user.id)+'</small></span>';
  }
  // Broken or still-moderated thumbnails keep the initials underneath.
  panel.addEventListener("load",e=>{
    if (e.target.matches?.(".mp-face img")) e.target.parentElement.classList.add("ready");
  },true);
  panel.addEventListener("error",e=>{
    if (e.target.matches?.(".mp-face img")) e.target.remove();
  },true);
  function closePicker() {
    lookup++;clearTimeout(searchDelay);
    suggestions=[];matches=[];activeIndex=-1;pickerOpen=false;
    $("#mpResults").replaceChildren();
    $("#mpUser").setAttribute("aria-expanded","false");
    $("#mpUser").removeAttribute("aria-activedescendant");
    $("#mpMatchStatus").textContent="";
  }
  function highlight(index,scroll=false) {
    const input=$("#mpUser"), rows=$("#mpResults").querySelectorAll('[role="option"]');
    activeIndex=index;
    rows.forEach((row,i)=>row.setAttribute("aria-selected",String(index===i)));
    if (rows[index]) {
      input.setAttribute("aria-activedescendant",rows[index].id);
      if (scroll) rows[index].scrollIntoView({block:"nearest"});
    } else input.removeAttribute("aria-activedescendant");
  }
  function drawPlayers() {
    if (!pickerOpen || target) return;
    const input=$("#mpUser"), list=$("#mpResults"), q=input.value.trim().toLowerCase();
    const highlighted=suggestions[activeIndex]?.id;
    const local=livePlayers.filter(u=>!q || [u.name,u.displayName,u.id].some(v=>v?.toLowerCase().includes(q)));
    const online=new Set(livePlayers.map(u=>u.id));
    const unique=new Map(local.map(u=>[u.id,u]));
    for (const u of matches) unique.set(u.id,{...unique.get(u.id),...u});
    suggestions=[...unique.values()];
    const exact=u=>u.id===q||u.name.toLowerCase()===q;
    suggestions.sort((a,b)=>Number(exact(b))-Number(exact(a)) ||
      Number(online.has(b.id))-Number(online.has(a.id)));
    list.innerHTML=suggestions.map((u,i)=>btn("choose",identity(u)+
      (online.has(u.id)?'<span class="mp-here">In server</span>':""),"mp-option",
      'id="mpPlayer'+i+'" role="option" tabindex="-1" data-player="'+esc(u.id)+'"')).join("");
    const count=suggestions.length;
    input.setAttribute("aria-expanded",String(count>0));
    highlight(highlighted?suggestions.findIndex(u=>u.id===highlighted):-1);
    let status=searchStatus;
    if (!count && !status) {
      if (rosterRequest) status="Loading server players…";
      else if (q.length>=3 || /^\d+$/.test(q)) status="No matching players.";
      else if (rosterUnavailable) status="Roster unavailable. Search by Roblox username or ID.";
      else if (!q && rosterUntil) status="No players online. Search by Roblox username or ID.";
      else status="Enter 3 or more characters or a Roblox ID.";
    }
    $("#mpMatchStatus").textContent=[count?count+(count===1?" player":" players"):"",status].filter(Boolean).join(" · ");
  }
  function loadRoster() {
    const a=access(), view=epoch;
    if (!a.canView || !a.erlcConfigured || rosterRequest || Date.now()<rosterUntil) return;
    rosterRequest=api("players?roster=1").then(result=>{
      if (epoch!==view) return;
      livePlayers=result.players;rosterUnavailable=false;
    }).catch(err=>{
      if (epoch===view && err.name!=="AbortError") {livePlayers=[];rosterUnavailable=true;}
    }).finally(()=>{
      if (epoch!==view) return;
      rosterRequest=null;
      rosterUntil=Date.now()+30000;
      drawPlayers();
    });
  }
  function suggest() {
    const input=$("#mpUser"), q=input.value.trim().replace(/^@/,"");
    if (target) {choose(null);input.value=q;}
    if (input.value.startsWith("@")) input.value=input.value.slice(1);
    const current=++lookup;
    clearTimeout(searchDelay);matches=[];activeIndex=-1;pickerOpen=true;
    const remote=/^[1-9]\d{0,14}$/.test(q)||/^[a-zA-Z0-9_]{3,20}$/.test(q);
    searchStatus=remote?"Searching Roblox…":"";
    loadRoster();
    drawPlayers();
    if (!remote) return;
    searchDelay=setTimeout(async()=>{
      try {
        const result=await api("players?q="+encodeURIComponent(q));
        if (current!==lookup) return;
        matches=result.players;searchStatus="";
      } catch (e) {
        if (current!==lookup || e.name==="AbortError") return;
        searchStatus=e.message;
      }
      drawPlayers();
    },320);
  }
  function pickerKeys(e) {
    if (e.key==="ArrowDown" || e.key==="ArrowUp") {
      e.preventDefault();
      if (!pickerOpen) {if (!target) suggest();return;}
      if (!suggestions.length) return;
      const n=suggestions.length;
      highlight(e.key==="ArrowDown"?(activeIndex+1)%n:activeIndex<1?n-1:activeIndex-1,true);
    } else if (e.key==="Enter" && !target) {
      e.preventDefault();
      e.stopPropagation();
      const q=e.target.value.trim().toLowerCase();
      const selected=suggestions[activeIndex]||suggestions.find(u=>u.name.toLowerCase()===q || u.id===q);
      if (selected) choose(selected);
      else if (suggestions.length) highlight(0,true);
      else if (!pickerOpen) suggest();
    }
  }
  function record(r) {
    const ctl=(r.kind==="bolo"&&!r.completed_at&&can("ban")?btn("complete","Complete","compact"):"")+
      (can("edit")&&r.kind!=="reset"?tool("edit","Edit log"):"")+
      (can("hide")?tool("hide",r.hidden?"Show log":"Hide log","eye"):"")+
      (can(r.kind==="reset"?"deleteAction":"delete")?tool("delete","Delete record","trash"):"");
    const mark=actions[r.kind]?.[2]||"note";
    return '<article class="mp-record" data-log="'+r.id+'"><div class="mp-stamp '+esc(r.kind)+'">'+icon(mark)+'</div>'+
      '<div class="mp-case"><div class="mp-casehead">'+btn("focus",esc(r.username),"plain")+'<strong class="mp-type '+esc(r.kind)+'">'+esc(types[r.kind])+
      (r.completed_at?" · Closed":"")+(r.hidden?" · Hidden":"")+'</strong><small>Case #'+esc(r.id)+'</small></div>'+
      '<p class="mp-reason">'+esc(r.reason)+'</p><div class="mp-byline"><span>'+esc(r.author)+' · '+esc(date(r.created))+
      (r.edited?" · Edited":"")+'</span><span>Roblox ID '+esc(r.target)+tool("copy","Copy Roblox ID")+'</span><span>'+esc(r.previous)+
      ' prior</span></div></div>'+(ctl?'<div class="mp-tools">'+ctl+'</div>':"")+'</article>';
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
    list.innerHTML=records.map(record).join("")||empty("note",params.get("q")||target?"No matching records":"No cases recorded",params.get("q")||target?"":"Staff records for this server will appear here.");
    $("#mpMore").hidden=!result.more;
  }
  function edit(r) {
    modal("Edit details",field("Reason",'<textarea name="reason" required maxlength="512">'+esc(r.reason)+'</textarea>'),"Save Changes",async data=>{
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
      const result=await api("logs",{action:"create",target:player.id,kind:$("#mpKind input:checked").value,reason:$("#mpReason").value});
      last=result.log;
      if (target===player) {
        $("#mpReason").value="";
        const picked=$("#mpKind input:checked");
        if (picked) picked.checked=false;
      }
      toast(result.delivery?"Record saved. ER:LC PM · "+result.delivery.pm+" · Discord DM · "+result.delivery.dm:
        (can("edit")?"Record saved. Press Ctrl+Z to edit.":"Record saved."),"success");
      await logs();
    } catch (err) {fail(err);}
    finally {submit.disabled=!target;}
  }
  function renderPanel() {
    const a=access(), opts=Object.keys(types).filter(k=>k!=="reset" && can(k));
    const links=(a.canConfigureSessions?btn("session",icon("calendar")+"Sessions","mp-quiet"):"")+
      (a.canManageSettings?btn("roles",icon("key")+"Staff roles","mp-quiet"):"");
    const options=opts.map(k=>'<label class="mp-choice"><input type="radio" name="kind" required value="'+k+'"><span>'+
      icon(actions[k][2])+types[k]+'</span></label>').join("");
    panel.innerHTML=heading("Moderation",btn("palette",icon("cmd")+"Shortcuts<kbd>/</kbd>","mp-quiet")+
      (!$("#panelLive").hidden?btn("actions",icon("bolt")+"Live controls"):""))+
      '<div class="mp-shift"><div class="mp-person">'+badge(a.user.name,a.user.avatar)+'<span>'+esc(a.user.name)+
      '<small>'+((a.panel?.roles||[]).map(colorName).join("")||"Staff")+'</small></span></div>'+
      '<div id="mpDuty">Loading shift…</div></div>'+
      '<div class="mp-between mp-subnav"><button type="button" class="mp-quiet" data-mp="team" aria-controls="mpOnline" aria-expanded="false">'+
      icon("user")+'Team <span id="mpOnlineCount"></span><span class="mp-chevron" aria-hidden="true">⌄</span></button>'+
      '<div class="mp-tools">'+links+'</div></div><div id="mpOnline" hidden></div>'+
      '<div class="mp-journal"><div class="mp-toolbar"><h2 id="mpLogsTitle">Case history</h2>'+tool("refresh","Refresh records","reset")+
      search("mpSearch","Filter case history")+
      btn("user",icon("user")+"Find player","mp-primary",'id="mpOpen" aria-controls="mpLogForm"')+'</div>'+
      '<form id="mpLogForm" autocomplete="off" hidden><div class="mp-between"><h3>'+(opts.length?"Add a staff record":"Find a player")+
      '</h3>'+tool("exit","Close player details","close")+'</div><div class="mp-entry"><div>'+
      field("Roblox player",'<input id="mpUser" placeholder="Search name or ID" role="combobox" aria-controls="mpResults" aria-autocomplete="list" aria-expanded="false" maxlength="21" spellcheck="false" autocapitalize="off" required>')+
      '<small id="mpMatchStatus" role="status"></small><div id="mpResults" role="listbox" aria-label="Roblox players"></div><div id="mpSelected"></div></div>'+
      (opts.length?'<div class="mp-write"><fieldset id="mpKind"><legend>Record type</legend>'+options+'</fieldset>'+
        field("Details",'<textarea id="mpReason" required maxlength="512" placeholder="What happened?"></textarea>')+
        '<div class="mp-between"><small>Saving may notify the player. It does not execute a kick or ban.</small><button type="submit" class="mp-primary" disabled>Save record</button></div></div>':
        '<small>Select a player to review their records.</small><button type="submit" hidden disabled></button>')+
      '</div></form><div id="mpLogList"></div>'+btn("more","Show earlier records","","id=mpMore hidden")+'</div>';
    const input=$("#mpUser");
    input.oninput=suggest;
    input.onfocus=()=>{if (!target && !pickerOpen) suggest();};
    input.onclick=()=>{if (!target && !pickerOpen) suggest();};
    input.onkeydown=e=>{
      if (e.key==="Tab" && pickerOpen) closePicker();
      else pickerKeys(e);
    };
    $("#mpResults").onmousedown=e=>e.preventDefault();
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
      ["user","Open player lookup","Ctrl+I"],["search","Search case history","Ctrl+F"],
      [shift?.mine.started?"end":"start",shift?.mine.started?"End shift":"Start shift",shift?.mine.started?"Ctrl+E":"Ctrl+S"],
      ["leave","Manage leave",""]
    ];
    if (!$("#panelLive").hidden) commands.push(["actions","Live actions",""]);
    if (access().canManageSettings) commands.push(["roles","Roles",""]);
    if (access().canConfigureSessions) commands.push(["session","Manage session",""]);
    modal("Shortcuts",'<input type="search" aria-label="Find a command" placeholder="Find a command">'+
      commands.map(([key,label,k])=>btn(key,label+(k?"<kbd>"+k+"</kbd>":""),"mp-command")).join(""));
    dialog.querySelector("input").oninput=e=>dialog.querySelectorAll(".mp-command").forEach(b=>b.hidden=!b.textContent.toLowerCase().includes(e.target.value.toLowerCase()));
  }
  async function act(button) {
    const key=button.dataset.mp;
    if (button.classList.contains("mp-command") || key==="cancel") dialog.close();
    if (key==="roleNew") return changeRole();
    if (key==="roleEdit") {
      const match=roleData.roles.find(r=>r.id===button.dataset.id);
      if (match && selectedRole!==match.id) changeRole(match);
      return;
    }
    if (key==="discard") {
      roleForm(roleData.roles.find(r=>r.id===selectedRole)||roleData.roles[0]);return;
    }
    if (key==="roleDelete") {
      const r=roleData.roles.find(r=>r.id===selectedRole);
      return modal("Remove staff role","<p>Remove "+esc(r.name)+" and its panel permissions? The Discord role stays in place.</p>","Remove role",async()=>{
        roleData=await api("roles",{action:"delete",id:r.id});
        $("#mpFilter").value="";roleForm(roleData.roles[0]);toast("Staff role removed.");
      });
    }
    const row=records.find(r=>r.id===Number(button.closest("[data-log]")?.dataset.log));
    switch(key) {
      case "palette": return palette();
      case "team": {
        const list=$("#mpOnline");
        list.hidden=!list.hidden;
        button.setAttribute("aria-expanded",String(!list.hidden));
        return;
      }
      case "user": return composer(true);
      case "change-player": choose(null);return composer(true);
      case "search": if (target) choose(null); return $("#mpSearch").focus();
      case "exit": return composer(false);
      case "focus": return choose({id:row.target,name:row.username});
      case "choose": {
        const match=suggestions.find(u=>u.id===button.dataset.player);
        if (match) choose(match);
        return;
      }
      case "edit": return edit(row);
      case "refresh": return Promise.all([shifts(),logs()]);
      case "more": return logs(true);
      case "copy":
        await navigator.clipboard.writeText(row?.target||target.id);
        return toast("Roblox ID copied.","success");
      case "hide": case "complete": case "delete": case "reset": {
        const labels={hide:row?.hidden?"Reveal log":"Hide log",complete:"Complete Ban BOLO",delete:"Delete record",reset:"Reset previous count"};
        const info={hide:"Only staff with record visibility permission can see hidden entries.",complete:"Marks this record complete. No ER:LC ban will be issued.",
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
  document.addEventListener("pointerdown",e=>{
    if (pickerOpen && !e.target.closest("#mpUser,#mpResults")) closePicker();
  });
  document.addEventListener("keydown",e=>{
    if (page!=="moderation" || dialog.open || e.repeat || !panel.getClientRects().length ||
        $("#actionModal")?.classList.contains("open")) return;
    const typing=e.target.matches("input,textarea,select,[contenteditable]");
    const ctrl=e.ctrlKey||e.metaKey,k=e.key.toLowerCase();
    if (k==="escape") {
      if (pickerOpen) closePicker();
      else if (!$("#mpLogForm").hidden) composer(false);
      return;
    }
    if (!ctrl && k==="/" && !typing) {e.preventDefault();return palette();}
    if (!ctrl || e.altKey || e.shiftKey) return;
    if (k==="enter" && $("#mpKind")) {e.preventDefault();return $("#mpLogForm button[type=submit]").click();}
    if (k==="z" && last && !typing && can("edit")) {e.preventDefault();return edit(last);}
    if (k==="i" || k==="f") {
      e.preventDefault();
      if (k==="i") return composer(true);
      if (target) choose(null);
      return $("#mpSearch").select();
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
    livePlayers=[];rosterRequest=null;rosterUntil=0;rosterUnavailable=false;
    matches=[];pickerOpen=false;activeIndex=-1;searchStatus="";
    dirty=false;selectedRole=null;
    target=last=shift=roleData=submitDialog=null;records=[];suggestions=[];
  }
  return {clear,show(name){
    clear();page=name;
    if (name==="staff-roles") loadRoles().catch(fail);
    if (name==="moderation") renderPanel();
  }};
};
