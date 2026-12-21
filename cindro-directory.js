import {openHR} from "./cindro-hr.js?v=1";
import {openDispatch} from "./cindro-dispatch.js?v=chirp";
import {services,suggestService,checkReport,needsPlayer} from "./cindro-duty.js";
import {openPartnerMap} from "./cindro-map.js?v=remote-1";

const symbols = {
  radio:'<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v4m-3 0h6"/>',
  map:'<path d="M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16m6-14v16"/>',
  servers:'<rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h1m-1 10h1"/>',
  departments:'<path d="M12 2 3 6v5q0 7 9 11 9-4 9-11V6Z"/><path d="m8 12 3 3 5-6"/>',
  edit:'<path d="m4 16 13-13 4 4L8 20l-5 1Z M14 6l4 4"/>',
  add:'<path d="M5 12h14M12 5v14"/>',
  close:'<path d="M5 5l14 14M5 19 19 5"/>',
  lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  search:'<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>',
  arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>'
};
const icon = key => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+symbols[key]+'</svg>';
const esc = value => String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const option = (id,name) => '<option value="'+esc(id)+'">'+esc(name)+'</option>';

export function openDirectory(access, api, openGuild) {
  if (document.getElementById("cd-directory")) return;
  const serverOnly=!access.directoryEnabled;
  let requests=[], requestError="";
  const manage = access.localDemo || access.canManageSettings;
  const canRequest = manage && !access.localDemo;
  const title="My dashboards";
  const dialog = document.createElement("dialog");
  dialog.id = "cd-directory";
  dialog.setAttribute("aria-labelledby","cd-title");
  const find = sel => dialog.querySelector(sel);
  let dutyTimer, map, radio;
  let data, kind="server", filter="", busy=false;
  const serverName = id => !id?"Independent":data.servers.find(s=>s.id===id)?.name;
  const guildFor = id => id && access.guilds.find(g=>g.id===id);
  dialog.innerHTML = `
    <div class="cd-head">
      <div><div class="cd-label">${icon("lock")} ${access.localDemo?"Private preview":"Cindro · ER:LC"}</div><h2 id="cd-title">My dashboards</h2></div>
      <button type="button" class="cd-square" aria-label="Close My dashboards" autofocus>${icon("close")}</button>
    </div>
    <div class="cd-body">
      <div class="cd-tabs">
        <button data-tab="server">${icon("servers")} Moderator dashboards <span></span></button>
        <button data-tab="department">${icon("departments")} ${canRequest?"All departments":"Departments"} <span></span></button>
        ${canRequest?'<button data-tab="request">Official requests <span></span></button>':""}
        ${canRequest?'<button data-tab="member">Access requests <span></span></button>':""}
        <button class="cd-primary" id="cd-new"></button>
      </div>
      <div class="cd-tools">
        <label>${icon("search")}<input type="search" aria-label="Search names" placeholder="Search by name"></label>
        <select aria-label="Filter by server" hidden></select>
        <select aria-label="Sort order"><option value="recent">Newest first</option><option value="az">Name A–Z</option></select>
      </div>
      <section id="cd-dept-access" hidden></section>
      <div role="status" class="cd-status"></div>
      <div class="cd-grid"></div>
    </div>
    <div class="cd-editor" hidden></div>`;
  const grid=find(".cd-grid"), status=find(".cd-status"), editor=find(".cd-editor");
  const search=find("input"), parentFilter=find("select"), sort=find("[aria-label='Sort order']");
  const add=find("#cd-new");
  const tabs=[...dialog.querySelectorAll("[data-tab]")];
  const setStatus = message => {status.textContent=message;};
  const close=()=>{ if(!busy) dialog.close(); };
  find("#cd-title").textContent=title;
  const exit=find(".cd-square");
  if(access.entry){
    exit.className="cd-exit";
    exit.textContent="Log out";
    exit.setAttribute("aria-label","Log out");
    exit.onclick=access.signOut;
  }else exit.onclick=close;
  const switcher=document.createElement("select");
  switcher.setAttribute("aria-label","Discord server");
  switcher.innerHTML=access.guilds.map(g=>option(g.id,g.name)).join("");
  switcher.value=access.guildId;
  switcher.onchange=()=>{if(!busy){close();openGuild(switcher.value);}};
  const intro=document.createElement("div");
  intro.className="cd-picker";
  const hint=document.createElement("p");
  hint.textContent=access.noAccess?"":serverOnly?"Choose your Discord server.":"Choose a moderator dashboard or department.";
  intro.append(hint,switcher);
  find(".cd-body").prepend(intro);
  dialog.oncancel=e=>{
    if(access.entry || busy || !editor.hidden) e.preventDefault();
    if(!busy && !editor.hidden) back();
  };
  dialog.onclose=()=>{clearInterval(dutyTimer);map?.close();radio?.close();dialog.remove();};
  document.body.append(dialog);
  dialog.showModal();

  function rowsFor(tab) {
    if(tab==="member")return data.members||[];
    const links=data.links||[];
    if(tab==="server") return access.noAccess?[]:data.servers.filter(s=>s.guildId===access.guildId);
    if(tab==="request") return links.filter(l=>l.state!=="approved");
    const linked=links.filter(l=>l.incoming && !l.outgoing && (l.state==="approved" || (canRequest && l.state==="pending")))
      .map(l=>({...l,linked:true}));
    return data.departments.filter(d=>canRequest || d.official || access.localDemo).concat(linked);
  }
  const affiliation=row=>row.linked?row:data.links?.find(l=>l.outgoing && l.department===row.id);
  const belongs=(row,id)=>row.serverId===id || (!row.linked && data.links?.some(l=>
    l.incoming && l.outgoing && l.state==="approved" && l.department===row.id && l.serverId===id));
  function showRequests(){
    const panel=find("#cd-dept-access");
    panel.replaceChildren();
    panel.hidden=kind!=="department" || access.localDemo;
    if(panel.hidden)return;
    const bar=document.createElement("div");
    bar.className="cd-picker";
    bar.innerHTML=!canRequest?'<strong>Request to join a department</strong>':'<strong>Department requests</strong>';
    panel.append(bar);
    const button=(container,label,fn)=>{
      const b=document.createElement("button");
      b.type="button";b.textContent=label;b.onclick=fn;container.append(b);
      return b;
    };
    button(bar,"Refresh",()=>{if(!busy)load("department");});
    async function send(action,details){
      if(busy)return;
      busy=true;
      try{
        const result=await api("POST",{kind:"departmentAccess",action,...details});
        applyRequests(result.requests);
        if(kind==="department")select(kind);
      }catch(error){setStatus(error.message);}
      finally{busy=false;}
    }
    if(requestError){panel.append(document.createTextNode(requestError));return;}
    if(!canRequest){
      const form=document.createElement("form");
      form.className="cd-picker";
      form.innerHTML='<input aria-label="Department code" placeholder="Department code" maxlength="80" required><button class="cd-primary">Request access</button>';
      form.onsubmit=e=>{e.preventDefault();send("request",{code:form.elements[0].value.trim()});};
      panel.append(form);
    }
    for(const row of requests){
      if(!canRequest && row.approved)continue;
      const line=document.createElement("div");
      line.className="cd-picker";
      const text=document.createElement("p");
      text.textContent=(canRequest?row.applicant+" ("+row.member+") · ":"")+row.name+(row.approved?" · Approved":" · Pending");
      line.append(text);
      for(const action of canRequest?(row.approved?["revoke"]:["approve","decline"]):["cancel"]){
        const label=action[0].toUpperCase()+action.slice(1);
        button(line,label,()=>{if(confirm(label+" access request for "+row.name+" ("+row.applicant+")?"))send(action,{id:row.id});});
      }
      panel.append(line);
    }
    if(canRequest && !requests.length)panel.append("No department requests yet. Share a department code to invite members.");
  }
  function applyRequests(rows){
    requests=rows;

  }
  function departmentPolicy(row){
    const details=document.createElement("details");
    details.innerHTML="<summary>Ranks and rules</summary>";
    const policy=document.createElement("p");
    policy.style.whiteSpace="pre-wrap";
    policy.textContent="Ranks\n"+(row.ranks||"None listed")+"\n\nRules\n"+(row.rules||"None listed");
    details.append(policy);
    return details;
  }
  function list() {
    if(!data) return;
    const servers=kind==="server";
    const term=search.value.trim().toLowerCase();
    const items=rowsFor(kind);
    // The administrative inventory already includes drafts. Personal totals only count dashboards.
    if(kind==="department" && !access.localDemo && !canRequest)items.push(...data.departments.filter(d=>!d.official));
    const rows=items.filter(row => (servers || !filter || belongs(row,filter)) &&
      row.name.toLowerCase().includes(term));
    if(sort.value==="az") rows.sort((a,b)=>a.name.localeCompare(b.name));
    grid.replaceChildren();
    find(".cd-tools").hidden=!!access.noAccess && (servers || !data.departments.length);
    if(access.noAccess && servers){
      setStatus("");
      const empty=document.createElement("div");
      empty.className="cd-empty";
      empty.innerHTML=icon("departments")+"<h3></h3><p></p><button class='cd-primary'></button>";
      empty.querySelector("h3").textContent=access.joinPending?"Request sent":"Request to join a server";
      empty.querySelector("p").textContent=access.joinPending?"Waiting for a manager of "+access.guildName+" to review your request.":"Ask for dashboard access to "+access.guildName+".";
      const send=empty.querySelector("button");
      send.textContent=access.joinPending?"Check status":"Request access";
      send.onclick=async()=>{
        send.disabled=true;
        try{if(access.joinPending){access.refreshAccess();return;} await access.join({action:"request"});access.joinPending=true;list();}
        catch(error){setStatus(error.message);send.disabled=false;}
      };
      grid.append(empty);
      return;
    }
    if(kind==="member"){
      setStatus("Approval allows monitoring. Each department requires separate approval. Moderation commands still require staff permissions.");
      if(!rows.length)grid.innerHTML='<div class="cd-empty">No access requests found.</div>';
      for(const row of rows){
        const card=document.createElement("article");
        card.innerHTML='<h3>'+esc(row.name)+'</h3><p>'+esc(row.member)+' · '+(row.approved?'Approved':'Pending')+'</p><div class="cd-actions"></div>';
        for(const action of row.approved?["revoke"]:["approve","decline"]){
          const button=document.createElement("button");
          button.textContent=action[0].toUpperCase()+action.slice(1);
          button.onclick=async()=>{
            if(busy||!confirm(button.textContent+" dashboard access for "+row.name+"?"))return;
            busy=true;
            try{data.members=(await access.join({id:row.id,action})).members;select("member");}
            catch(error){setStatus(error.message);}
            finally{busy=false;}
          };
          card.lastChild.append(button);
        }
        grid.append(card);
      }
      return;
    }
    setStatus(kind==="request"?"Verify the sender’s Discord server ID before accepting. Approval unlocks the department dashboard in its home server.":kind==="department"?(canRequest?"Showing all departments for this Discord server, including drafts, requests and linked departments.":"Default ER:LC teams are open to everyone in-game. Only custom departments need parent approval."):"");
    if(!rows.length) {
      const empty=document.createElement("div");
      empty.className="cd-empty";
      const needServer=servers && !data.servers.length;
      const title=!manage && needServer?"No server workspace yet":term?"No matches":needServer?"Create your first server":"No departments here yet";
      const hint=!manage && !servers && !term?"Ask a manager for the department code and select its Discord server above.":!manage && !term?"Ask a server manager to set up your department.":term?"Try another name.":needServer?
        "Start with a Cindro workspace, then add departments. You can link Discord later.":
        "Choose New department, then Request parent to apply for approval.";
      empty.innerHTML=kind==="request" && !term?
        "<h3>No open requests</h3><p>Share a server code from Moderator dashboards or choose Request parent on a department draft.</p>":
        `${icon(servers?"servers":"departments")}<h3>${title}</h3><p>${hint}</p>`;
      grid.append(empty);
      return;
    }
    for(const row of rows) {
      const card=document.createElement("article");
      const count=servers?rowsFor("department").filter(d=>canRequest || belongs(d,row.id)).length:0;
      const guild=guildFor(row.guildId);
      const link=guild?.name;
      const imageUrl=guild?.icon;
      const subtitle=servers?(link?"Discord · "+link:row.guildId?"Discord unavailable":"Unlinked workspace"):
        kind==="request" || row.linked?row.home+" → "+row.parent:serverName(row.serverId);
      const draft=kind==="department" && !row.linked && !row.official && !access.localDemo;
      const letters=row.name.split(" ").slice(0,2).map(s=>Array.from(s)[0]).join("").toUpperCase();
      card.innerHTML=`
        <div class="cd-card-top"><div class="cd-initial">${servers?esc(letters):icon("departments")}</div>
        <button class="cd-square" aria-label="Edit ${esc(row.name)}">${icon("edit")}</button></div>
        <h3>${esc(row.name)}</h3><p>${esc(subtitle)}</p>
        <div class="cd-actions"></div>`;
      if (servers && imageUrl) {
        const image=new Image(48,48);
        image.alt="";
        image.referrerPolicy="no-referrer";
        image.onload=()=>card.querySelector(".cd-initial").replaceChildren(image);
        image.src=imageUrl;
      }
      if((manage || (row.mine && draft && affiliation(row)?.state!=="pending")) && !servers && !row.linked && kind!=="request")card.querySelector("button").onclick=()=>edit("department",row);
      else card.querySelector("button").remove();
      function action(label,fn,mark) {
        const button=document.createElement("button");
        button.innerHTML=label+icon(mark);
        button.onclick=fn;
        card.querySelector(".cd-actions").append(button);
      }
      if(servers) {
        action("Open dashboard",()=>{close();openGuild(row.guildId);},"arrow");
        if(!serverOnly)action(count+(count===1?" department":" departments"),()=>canRequest?load("department"):select("department",row.id),"arrow");
        if(canRequest && !serverOnly) action("Copy server code",async()=>{
          try {
            await navigator.clipboard.writeText(row.id);
            setStatus("Code copied for "+row.name+". Send it privately to the department manager.");
          } catch {setStatus("Server code for "+row.name+" · "+row.id);}
        },"servers");
      } else if(kind==="request" || (row.linked && row.state==="pending")) {
        const info=document.createElement("p");
        const incoming=row.incoming && row.state==="pending";
        info.textContent=(services[row.service]?.name||"Department")+" · "+(row.state==="declined"?"Declined":incoming?"Awaiting approval":"Sent")+" · Discord server "+
          (incoming?row.sourceGuild:row.parentGuild)+" · "+new Date(row.created).toLocaleDateString();
        card.querySelector(".cd-actions").before(info);
        info.after(departmentPolicy(row));
        if(row.creator)info.textContent+=" · Created by Discord ID "+row.creator;
        if(incoming) {
          action("Approve department",()=>changeLink("accept",row),"departments");
          action("Decline",()=>changeLink("decline",row),"close");
        }
        if(row.outgoing) action(row.state==="declined"?"Dismiss":"Cancel request",()=>changeLink("cancel",row),"close");
      } else {
        const label=document.createElement("div");
        label.className="cd-service";
        const parent=affiliation(row);
        label.textContent=(services[row.service]?.name||"Department")+" · "+(draft?(parent?.state==="pending"?"Awaiting approval":parent?.state==="declined"?"Request declined":"Draft"):row.linked?"Official · Linked":row.onDuty?"Official · On duty":"Official · Off duty");
        if(row.onDuty)label.classList.add("cd-live");
        card.querySelector("h3").before(label);
        if(kind==="department" && !draft && !row.linked) action("Open dashboard",e=>showDuty(row,e.currentTarget),"arrow");
        if((canRequest || row.mine) && kind==="department" && !draft && !row.linked)action("Copy department code",async()=>{
          try{await navigator.clipboard.writeText(row.id);setStatus("Department code copied for "+row.name+".");}
          catch{setStatus("Department code for "+row.name+" · "+row.id);}
        },"departments");
        if(parent && !row.linked) card.querySelector("p").textContent+=" · "+
          ({pending:"Requested",approved:"Parent",declined:"Declined"})[parent.state]+" · "+parent.parent;
        if(row.linked) {
          card.querySelector("p").textContent+=" · Reports stay in the home server.";
          card.querySelector(".cd-actions").before(departmentPolicy(row));
        }
        if(canRequest && draft && parent?.incoming && parent.state==="pending")
          action("Review request",()=>select("request"),"departments");
        if(canRequest || (row.mine && draft)) {
          if(parent?.state==="approved") action("Unlink",()=>changeLink("unlink",parent),"close");
          else if(parent?.state==="pending") action("Cancel request",()=>changeLink("cancel",parent),"close");
          else action("Request parent",()=>requestParent(row),"servers");
        }
      }
      grid.append(card);
    }
  }

  function select(next, serverId="") {
    kind=next;
    filter=serverId;
    search.value="";
    const needsServer=!data.servers.length;
    add.hidden=kind==="server";
    add.innerHTML=icon("add")+(kind==="server"?"New server":"New department");
    add.onclick=()=>edit("department",null,filter);
    if(kind==="request" || kind==="member"){
      add.textContent="Refresh requests";
      add.onclick=()=>load(kind);
    }
    for(const tab of tabs) {
      tab.setAttribute("aria-pressed",String(tab.dataset.tab===kind));
      tab.querySelector("span").textContent=tab.dataset.tab==="member"?(data.members||[]).filter(r=>!r.approved).length:rowsFor(tab.dataset.tab).length;
    }
    parentFilter.hidden=kind!=="department" || needsServer || canRequest;
    parentFilter.innerHTML=option("","All servers")+data.servers.map(s=>option(s.id,s.name)).join("");
    parentFilter.value=filter;
    if(serverOnly)parentFilter.hidden=true;
    showRequests();
    list();
  }
  for(const tab of tabs) tab.onclick=()=>{if(!busy) ["department","request","member"].includes(tab.dataset.tab)?load(tab.dataset.tab):select(tab.dataset.tab);};
  search.oninput=list;
  sort.onchange=list;
  parentFilter.onchange=()=>{filter=parentFilter.value;list();};
  async function changeLink(action,item,code) {
    if(busy)return;
    if(action==="unlink" && !confirm("Remove official status for "+item.name+"? Active shifts will end and membership requests and grants will be cleared. Reports will remain."))return;
    busy=true;
    const controls=[...dialog.querySelectorAll("button,input,select")];
    controls.forEach(node=>node.disabled=true);
    try {
      data=await api("POST",{kind:"parent",action,id:item.id,code});
      if(!dialog.open)return;
      if(!editor.hidden)back();
      if(action==="accept")select("department");
      else if(action==="unlink")await load("department");
      else select(kind,filter);
      setStatus({accept:"Department approved. Its home dashboard is unlocked.",decline:"Request declined.",request:"Request sent. Refresh Departments to check approval.",cancel:"Request removed.",unlink:"Department unlinked."}[action]);
    } catch(error) {
      if(editor.hidden)setStatus(error.message);
      else find(".cd-editor [role=alert]").textContent=error.message;
    } finally {
      busy=false;
      controls.forEach(node=>node.disabled=false);
    }
  }
  function requestParent(item) {
    find(".cd-body").hidden=true;
    editor.hidden=false;
    editor.innerHTML=`<form>
      <h3>Request parent</h3>
      <p>Ask a manager of the parent server to open My dashboards → Moderator dashboards → Copy server code.</p>
      <label>Server code<input name="code" required maxlength="40" autocomplete="off" placeholder="Paste server code"></label>
      <p>Their managers will see <strong>${esc(item.name)}</strong>, its type, ranks, rules, workspace name, Discord server ID and your Discord ID. Approval unlocks your dashboard. Your team, duty logs and permissions stay here.</p>
      <div role="alert"></div>
      <div class="cd-controls"><button type="button" class="cd-cancel">Cancel</button><button class="cd-primary">Send request</button></div>
    </form>`;
    const form=find(".cd-editor form");
    form.elements.code.focus();
    find(".cd-cancel").onclick=back;
    form.onsubmit=e=>{e.preventDefault();changeLink("request",item,form.elements.code.value.trim());};
  }
  function showDuty(dept,trigger) {
    const index=[...grid.querySelectorAll(".cd-actions button")].indexOf(trigger);
    find(".cd-body").hidden=true;
    editor.hidden=false;
    editor.classList.add("cd-duty");
    dialog.classList.add("cd-dept-page");
    find("#cd-title").textContent=dept.name;
    find(".cd-label").textContent="Cindro / Department dashboard";
    editor.innerHTML=`
      <nav class="cd-duty-nav" aria-label="Department dashboard">
        <button class="cd-return">← Departments</button>
        <button data-view="overview">${icon("departments")} Overview</button>
        <button data-view="report">${icon("edit")} New report</button>
        <button data-view="history">${icon("servers")} My activity</button>
        <button data-view="hr" hidden>HR activity log</button>
        <button class="cd-radio-toggle" aria-expanded="false" aria-controls="cd-dispatch">${icon("radio")} Dispatch</button>
        <button class="cd-map-toggle" aria-pressed="false" aria-controls="cd-map">${icon("map")} Partner map</button>
      </nav>
      <div class="cd-main">
      <div class="cd-shift">
        <div><h3>${esc(services[dept.service].name)}</h3><p>${esc(serverName(dept.serverId))}</p></div>
        <div class="cd-clock" role="status">Loading…</div>
        <button class="cd-shift-toggle" disabled>Go on duty</button>
      </div>
      <div role="alert"></div>
      <details><summary>Ranks and rules</summary>
        <p style="white-space:pre-wrap"><strong>Ranks</strong><br>${esc(dept.ranks||"None listed")}</p>
        <p style="white-space:pre-wrap"><strong>Rules</strong><br>${esc(dept.rules||"None listed")}</p>
      </details>
      <p class="cd-feedback" role="status"></p>
      <section class="cd-hr" hidden></section>
      <section class="cd-summary">
        <h3>Current shift</h3>
        <p class="cd-since"></p>
        <div class="cd-quick"></div>
      </section>
      <section id="cd-dispatch" aria-label="Department radio" hidden></section>
      <div id="cd-map" hidden></div>
      <div class="cd-columns">
        <section>
          <h3>New report</h3>
          <form>
            <label>Report type<select name="type"></select></label>
            <label hidden>Roblox username<input name="player" maxlength="20" placeholder="In-game username" autocomplete="off"></label>
            <label>Location<input name="location" required maxlength="80" placeholder="Street or postal code"></label>
            <label><span>Summary</span><textarea name="notes" rows="3" required maxlength="400"></textarea></label>
            <small>Use roleplay details only. Leave out real names and personal information.</small>
            <button class="cd-primary">Save report</button>
          </form>
        </section>
        <section>
          <h3>My activity log</h3>
          <ol></ol>
          <button class="cd-older" hidden>Load earlier activity</button>
        </section>
      </div></div>`;
    dialog.scrollTop=0;
    const goBack=find(".cd-return"), clock=find(".cd-clock"), toggle=find(".cd-shift-toggle");
    const error=find("[role=alert]"), feedback=find(".cd-feedback"), history=find("ol"), older=find(".cd-older");
    const form=find(".cd-editor form"), {player,notes,type}=form.elements;
    const mapButton=find(".cd-map-toggle"), mapPanel=find("#cd-map"), columns=find(".cd-columns");
    let shift=null, cursor;
    radio=openDispatch(find("#cd-dispatch"),find(".cd-radio-toggle"),api,dept,access);
    const views=[...editor.querySelectorAll("[data-view]")];
    const hr=find(".cd-hr"), hrTab=find('[data-view="hr"]');
    const hrAPI=fields=>api("POST",{kind:"shiftHR",department:dept.id,...fields});
    if(!access.localDemo)hrAPI({action:"check"}).then(result=>{hrTab.hidden=!result.allowed;}).catch(()=>{});
    function navigate(view){
      hr.hidden=view!=="hr";
      if(view==="hr")openHR(hr,hrAPI,dept.name);
      else hr.replaceChildren();
      for(const button of views)button.setAttribute("aria-pressed",String(button.dataset.view===view));
      find(".cd-summary").hidden=view!=="overview";
      columns.hidden=view==="map" || view==="hr";
      columns.firstElementChild.hidden=view!=="report";
      columns.lastElementChild.hidden=view==="report";
      columns.lastElementChild.querySelector("h3").textContent=view==="overview"?"Recent activity":"My activity log";
      mapPanel.hidden=view!=="map";
      mapButton.setAttribute("aria-pressed",String(view==="map"));
      if(view==="map" && !map){
        map=openPartnerMap(mapPanel,api,dept,access.localDemo===true);
        map.sync(shift);
      }else if(view!=="map" && map){
        map.close();
        map=null;
      }
      dialog.scrollTop=0;
    }
    for(const button of views)button.onclick=()=>navigate(button.dataset.view);
    mapButton.onclick=()=>navigate("map");
    navigate("overview");
    const elapsed=ms=>[Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,"0")).join(":");
    const stamp=ms=>new Date(ms).toLocaleString(undefined,{month:"short",day:"numeric",year:"numeric",hour:"2-digit",minute:"2-digit"});
    function tick(){
      clock.textContent=shift?"On duty · "+elapsed(Math.max(0,Date.now()-shift.started)):"Off duty";
      clock.classList.toggle("cd-live",!!shift);
    }
    function fields(){
      const enforce=needsPlayer(type.value);
      player.parentElement.hidden=!enforce;
      player.required=enforce;
      notes.parentElement.querySelector("span").textContent=enforce?"Reason and outcome":"Incident and outcome";
      notes.placeholder=enforce?"Violation and action taken":"What happened and how did it end?";
    }
    type.onchange=fields;
    function drawLog(result,append) {
      if(!append)history.replaceChildren();
      for(const row of result.entries){
        const li=document.createElement("li");
        const duty=row.type==="Shift";
        const detail=duty?(row.ended?"Duration "+elapsed(row.credited??(row.ended-row.started)):"Currently on duty"):
          (row.player?"@"+row.player+" · ":"")+row.location;
        li.innerHTML=`<strong>${esc(duty?(row.ended?"Completed shift":"Shift started"):row.type)}</strong>
          <time>${esc(stamp(row.started))}</time>
          <div>${esc(detail)}</div>${row.notes?"<p>"+esc(row.notes)+"</p>":""}`;
        history.append(li);
      }
      if(!history.children.length)history.innerHTML="<li>Go on duty to start this department’s log.</li>";
      cursor=result.entries.at(-1)?.id;
      older.hidden=!result.more;
    }
    async function perform(action,extra={}) {
      if(busy)return;
      busy=true;
      error.textContent="";
      feedback.textContent="";
      goBack.disabled=older.disabled=toggle.disabled=mapButton.disabled=true;
      for(const el of form.elements)el.disabled=true;
      if(action==="end"){map?.sync(null);radio?.sync(null);}
      try{
        const result=await api("POST",{kind:"duty",id:dept.id,action,shiftId:shift?.id,...extra});
        if(!dialog.open || !editor.contains(form))return;
        shift=result.shift;
        dept.onDuty=shift?.started||null;
        dept.service=result.service;
        if(!type.options.length){
          type.innerHTML=services[dept.service].types.map(t=>option(t,t)).join("");
          for(const name of services[dept.service].types){
            const quick=document.createElement("button");
            quick.textContent="+ "+name;
            quick.onclick=()=>{navigate("report");type.value=name;fields();form.querySelector("input:required")?.focus();};
            find(".cd-quick").append(quick);
          }
          fields();
        }
        if(action==="report"){
          form.reset();
          fields();
          feedback.textContent="Report saved.";
          navigate("history");
        }
        if(action==="end")feedback.textContent="Shift ended.";
        drawLog(result,!!extra.before);
      }catch(e){error.textContent=e.message;}
      finally{
        busy=false;
        goBack.disabled=older.disabled=mapButton.disabled=false;
        toggle.disabled=!type.options.length;
        toggle.textContent=shift?"End duty":"Go on duty";
        find(".cd-since").textContent=shift?"On duty since "+stamp(shift.started):"Go on duty to file a report or use dispatch and the partner map.";
        for(const button of editor.querySelectorAll(".cd-quick button"))button.disabled=!shift;
        toggle.classList.toggle("cd-primary",!shift);
        for(const el of form.elements)el.disabled=!shift;
        form.querySelector("button").textContent=shift?"Save report":"Go on duty to log reports";
        tick();
        if(dialog.open && editor.contains(form)){map?.sync(shift);radio?.sync(shift);}
      }
    }
    goBack.onclick=()=>{back();grid.querySelectorAll(".cd-actions button")[index]?.focus();};
    toggle.onclick=()=>perform(shift?"end":"start");
    older.onclick=()=>perform("history",{before:cursor});
    form.onsubmit=e=>{
      e.preventDefault();
      if(!shift)return;
      const report=Object.fromEntries(new FormData(form));
      const issue=checkReport(dept.service,report);
      if(issue){error.textContent=issue;return;}
      if(!needsPlayer(report.type))delete report.player;
      perform("report",report);
    };
    goBack.focus();
    dutyTimer=setInterval(tick,1000);
    perform("history");
  }

  function back(){
    clearInterval(dutyTimer);
    map?.close();
    map=null;
    radio?.close();
    radio=null;
    if(editor.classList.contains("cd-duty")){
      dialog.classList.remove("cd-dept-page");
      find(".cd-label").textContent="Cindro · ER:LC";
      editor.classList.remove("cd-duty");
      find("#cd-title").textContent=title;
      list();
    }
    find(".cd-body").hidden=false;
    editor.replaceChildren();
    editor.hidden=true;
    (add.hidden?search:add).focus();
  }
  function edit(type,item,preferred=""){
    if(!manage && (type!=="department" || (item && !item.mine)))return;
    const server=type==="server";
    const title=(item?"Edit ":"New ")+type;
    const linkedElsewhere=server && item?.guildId && (item.guildId!==access.guildId || !access.canManageSettings);
    const canLink=access.canManageSettings && !data.servers.some(s=>s.id!==item?.id && s.guildId===access.guildId);
    find(".cd-body").hidden=true;
    editor.hidden=false;
    editor.innerHTML=`<form>
      <h3>${title}</h3>
      <label>${server?"Server":"Department"} name<input name="name" required maxlength="64" autocomplete="off" placeholder="${server?"Wisconsin State Roleplay":"State Patrol"}"></label>
      ${server?`<label>Discord server<select name="guild">
        ${option("","Keep unlinked")}${canLink?option(access.guildId,access.guildName):""}
        ${linkedElsewhere?option(item.guildId,guildFor(item.guildId)?.name||"Existing link"):""}
      </select></label>
      <p>This workspace is shared with this Discord server’s authorized staff. Link it to enable the partner map and dispatch.</p>`:
      `<label>Home server (optional)<select name="parent"><option value="">Independent</option>${data.servers.map(s=>option(s.id,s.name)).join("")}</select></label>
      <label>Ranks<textarea name="ranks" maxlength="1000" placeholder="One rank per line"></textarea></label>
      <label>Rules<textarea name="rules" maxlength="1000" placeholder="Department rules"></textarea></label>
      <label>Department type<select name="service">${Object.entries(services).map(([id,s])=>option(id,s.name)).join("")}</select></label>`}
      <div role="alert"></div>
      <div class="cd-controls">
        ${item?'<button type="button" class="cd-delete">Delete</button>':""}
        <button type="button" class="cd-cancel">Cancel</button>
        <button class="cd-primary">${item?"Save changes":"Create "+type}</button>
      </div>
    </form>`;
    const form=find(".cd-editor form"), fields=form.elements;
    const name=fields.namedItem("name");
    name.value=item?.name||"";
    if(server) fields.guild.value=item?(item.guildId||""):(canLink?access.guildId:"");
    else fields.parent.value=item?item.serverId||"":preferred||data.servers.find(s=>s.guildId===access.guildId)?.id||"";
    if(!server){
      if(!manage){fields.parent.value="";fields.parent.closest("label").hidden=true;}
      fields.ranks.value=item?.ranks||"";
      fields.rules.value=item?.rules||"";
      const service=fields.namedItem("service");
      service.value=item?.service || "general";
      let chosen=!!item;
      service.onchange=()=>{chosen=true;};
      name.oninput=()=>{if(!chosen)service.value=suggestService(name.value);};
    }
    name.focus();
    find(".cd-cancel").onclick=back;
    const alert=find("[role=alert]");
    async function save(method,body) {
      if(busy)return;
      busy=true;
      for(const field of fields)field.disabled=true;
      alert.textContent="";
      try {
        data=await api(method,{kind:type,id:item?.id,...body});
        if(!dialog.open)return;
        back();
        select(server?"server":"department");
        setStatus(method==="DELETE"?"Removed from Cindro.":!server && !item?"Draft saved. Choose Request parent to send it for approval.":(server?"Server":"Department")+(item?" updated.":" created."));
      } catch(error) {
        alert.textContent=error.message;
      } finally {
        busy=false;
        for(const field of fields)field.disabled=false;
      }
    }
    form.onsubmit=e=>{
      e.preventDefault();
      const body={name:name.value};
      if(server) {
        if(fields.guild.value!==item?.guildId) body.guildId=fields.guild.value||null;
      }
      else {body.serverId=fields.parent.value||null;body.service=fields.service.value;body.ranks=fields.ranks.value.trim();body.rules=fields.rules.value.trim();}
      save(item?"PUT":"POST",body);
    };
    if(item) find(".cd-delete").onclick=()=>{
      if(server && data.departments.some(d=>d.serverId===item.id)){
        alert.textContent="Move or remove this server’s departments first.";return;
      }
      if(confirm("Delete "+item.name+(server?"":" and all its duty logs")+" from this server’s Cindro directory?")) save("DELETE",{});
    };
  }
  async function load(view="server"){
    for(const el of [...tabs,add,search,sort])el.disabled=true;
    setStatus("Loading your servers…");
    grid.replaceChildren();
    try {
      data=serverOnly?await api("POST",{kind:"myDepartments"}):await api("GET");
      requestError="";
      if(!access.localDemo){
        try{applyRequests((await api("POST",{kind:"departmentAccess",action:"list"})).requests);}
        catch(error){requestError=error.message;}
      }
      if(canRequest && access.join){try{data.members=(await access.join()).members;}catch(error){if(view==="member")throw error;}}
      if(!dialog.open)return;
      select(view);
      for(const el of [...tabs,add,search,sort])el.disabled=false;
    } catch (error) {
      setStatus(error.message);
      const retry=document.createElement("button");
      retry.textContent="Try again";
      retry.onclick=()=>load(view);
      grid.append(retry);
    }
  }
  load();
}
