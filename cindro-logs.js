const categories={all:"All activity",shifts:"Shifts",moderation:"Moderation",reports:"My reports",players:"Joins & leaves",kills:"Kills",commands:"Commands",calls:"Calls"};
const gameStatus={
  live:"Recent ER:LC activity included.",
  waiting:"Waiting for the next ER:LC update.",
  restricted:"Live game logs require moderator access.",
  disconnected:"Connect ER:LC to include game activity.",
  partial:"ER:LC returned some log types. Retrying automatically.",
  offline:"ER:LC is unavailable. Retrying automatically."
};
const day=new Intl.DateTimeFormat(undefined,{weekday:"short",day:"numeric",month:"short",year:"numeric"});
const time=new Intl.DateTimeFormat(undefined,{hour:"2-digit",minute:"2-digit",second:"2-digit"});
function element(tag,text) {
  const node=document.createElement(tag);
  node.textContent=text;
  return node;
}

export function showLogs(root,signal,fetchLogs) {
  root.innerHTML=`
    <div class="page-head"><div><h1>Logs</h1><p class="sub">Recent activity for this server. Times are local to you.</p></div></div>
    <article class="card cd-logbook">
      <div class="cd-log-tools">
        <input type="search" aria-label="Search logs" placeholder="Search names, actions or locations">
        <select aria-label="Time range"><option value="0">All recent activity</option><option value="1">Last hour</option><option value="24">Last 24 hours</option><option value="168">Last 7 days</option></select>
        <button type="button" class="btn" data-reload>Refresh logs</button>
      </div>
      <div class="cd-log-kinds" role="group" aria-label="Log type"></div>
      <div class="cd-log-state" role="status">Loading logs…</div>
      <div class="cd-log-list"></div>
      <button type="button" class="btn" data-more hidden>Show more</button>
      <p class="cd-log-note"></p>
    </article>`;
  const find=s=>root.querySelector(s);
  const list=find(".cd-log-list"), kinds=find(".cd-log-kinds"), status=find("[role=status]");
  const search=find("input"), range=find("select"), reload=find("[data-reload]"), more=find("[data-more]");
  let category="all", entries=[], limit=40, timer, loading=false, next=0, game=[];
  for(const [key,name] of Object.entries(categories)) {
    const button=element("button",name);
    button.dataset.group=key;
    button.append(element("span",""));
    button.onclick=()=>{category=key;reset();};
    kinds.append(button);
  }
  function reset(){limit=40;render();}
  function render() {
    const query=search.value.trim().toLowerCase();
    const since=range.value==="0"?0:Date.now()-Number(range.value)*3600000;
    const matches=entries.filter(e=>e.at>=since && [e.title,e.detail,e.source].join(" ").toLowerCase().includes(query));
    for (const button of kinds.children) {
      const key=button.dataset.group;
      button.setAttribute("aria-pressed",String(key===category));
      button.querySelector("span").textContent=key==="all"?matches.length:matches.filter(e=>e.group===key).length;
    }
    const rows=category==="all"?matches:matches.filter(e=>e.group===category);
    const fragment=document.createDocumentFragment();
    let date;
    for(const entry of rows.slice(0,limit)) {
      const label=day.format(entry.at);
      if(label!==date) fragment.append(element("h3",date=label));
      const row=document.createElement("div");
      row.className="cd-log-row";
      row.dataset.group=entry.group;
      const when=element("time",time.format(entry.at));
      when.dateTime=new Date(entry.at).toISOString();
      const body=document.createElement("div");
      body.append(element("strong",entry.title));
      const details=[entry.detail,entry.until?"Until "+new Date(entry.until).toLocaleString():""].filter(Boolean);
      if(details.length) body.append(element("p",details.join(" · ")));
      row.append(when,element("span",entry.source),body);
      fragment.append(row);
    }
    if (!rows.length) {
      const message=element("p",query || range.value!=="0"?"No activity matches those filters.":"No recent records here yet.");
      message.className="cd-log-empty";
      fragment.append(message);
    }
    list.replaceChildren(fragment);
    more.hidden=limit>=rows.length;
  }
  search.oninput=range.onchange=reset;
  more.onclick=()=>{limit+=40;render();};
  function schedule() {
    clearTimeout(timer);
    if(!signal.aborted && !document.hidden) timer=setTimeout(update,Math.max(0,next-Date.now()));
  }
  async function update() {
    if (signal.aborted || loading || document.hidden) return;
    loading=reload.disabled=true;
    clearTimeout(timer);
    let delay=30000;
    try {
      const result=await fetchLogs();
      if(signal.aborted)return;
      const state=result.game.status;
      if(state!=="waiting") game=result.game.events||[];
      if(state==="waiting") delay=Math.max(1500,result.game.retryMs || 5000)+Math.floor(Math.random()*800);
      entries=result.events.concat(game).sort((a,b)=>b.at-a.at);
      render();
      status.textContent="Updated "+time.format(Date.now())+" · "+gameStatus[state];
      find(".cd-log-note").textContent=(result.team?"Team shifts":"Your shifts")+" and your own department reports. Refreshes every 30 seconds. Game activity comes from ER:LC’s recent logs. Command arguments are private.";
    } catch (error) {
      if(signal.aborted)return;
      entries=[];game=[];render();
      status.textContent=error.message || "Could not load logs. Try again.";
      if([401,403].includes(error.status)) delay=0;
    } finally {
      loading=reload.disabled=false;
      next=Date.now()+delay;
      if(delay)schedule();
    }
  }
  reload.onclick=update;
  signal.addEventListener("abort",()=>clearTimeout(timer),{once:true});
  document.addEventListener("visibilitychange",schedule,{signal});
  update();
}
