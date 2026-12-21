const esc=v=>String(v??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const stamp=ms=>new Date(ms).toLocaleString();
const time=ms=>{
  if(ms===null)return "Removed";
  const n=Math.floor(ms/1000);
  return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(x=>String(x).padStart(2,"0")).join(":");
};

export function openHR(root,api,scope){
  const host=document.createElement("div");
  host.className="hr-log";
  root.replaceChildren(host);
  let busy=false;
  async function load(body={},message=""){
    if(busy||!host.isConnected)return;
    busy=true;
    host.setAttribute("aria-busy","true");
    try{
      const data=await api(body);
      if(host.isConnected)render(data,message);
    }catch(error){
      const alert=host.querySelector("[role=alert]");
      if(alert)alert.textContent=error.message;
      else host.textContent=error.message;
    }finally{busy=false;host.removeAttribute("aria-busy");}
  }
  function render(data,message){
    const {options,selected,shifts,history}=data;
    host.innerHTML=`
      <header><div><small>${esc(scope)}</small><h2>Activity log</h2></div><button data-refresh>Refresh</button></header>
      ${options?`<details class="hr-box"><summary>HR roles · ${selected.length} selected</summary>
      <p>These Discord roles can review, edit and remove other members’ completed shifts here. Members still need dashboard access.</p>
      <div class="hr-roles">${options.map(r=>`<label><input type="checkbox" value="${esc(r.id)}" ${selected.includes(r.id)?"checked":""}> ${esc(r.name)}</label>`).join("")||"No assignable roles"}</div><button data-save>Save HR roles</button></details>`:""}
      <p role="status">${esc(message)}</p>
      <div class="hr-toolbar"><h3>Completed shifts</h3><input type="search" aria-label="Find shifts" placeholder="Search name or Discord ID"></div>
      <small>Latest 200 shifts · Credited time in hours, minutes and seconds</small>
      <div data-list></div>
      <details class="hr-box"><summary>Change history · ${history.length}</summary>
      ${history.map(h=>`<div class="hr-line"><div><strong>${time(h.old_ms)} → ${time(h.new_ms)}</strong> · ${esc(h.source)}<p>Member ${esc(h.member)} · Reviewed by ${esc(h.actor)} · ${stamp(h.at)}</p>${esc(h.reason)}</div></div>`).join("")||"<p>No changes yet.</p>"}</details>`;
    const q=s=>host.querySelector(s);
    q("[data-refresh]").onclick=()=>load();
    if(options)q("[data-save]").onclick=()=>load({action:"roles",roles:[...host.querySelectorAll("input:checked")].map(x=>x.value)},"HR roles saved.");
    const search=q("input[type=search]");
    function list(){
      const rows=shifts.filter(s=>(s.name+" "+s.member).toLowerCase().includes(search.value.trim().toLowerCase()));
      const box=q("[data-list]");
      box.innerHTML=rows.map((row,i)=>`<div class="hr-line">
        <div><strong>${esc(row.name)}</strong><small>${row.name!==row.member?" · "+esc(row.member):""}</small>
        <p>${esc(row.source)} · Ended ${stamp(row.at)}</p></div>
        <strong>${time(row.ms)}</strong>
        ${row.member===data.member?"<small>Your shift</small>":`<button data-edit="${i}">Edit time</button><button data-delete="${i}">Delete</button>`}</div>`).join("")||"<p>No completed shifts found.</p>";
      for(const b of box.querySelectorAll("button"))b.onclick=()=>{
        if(busy)return;
        box.querySelector("form")?.remove();
        const remove=b.hasAttribute("data-delete"),row=rows[b.dataset.edit??b.dataset.delete];
        const form=document.createElement("form");
        form.className="hr-box";
        form.innerHTML=`<strong>${remove?"Remove shift from credited time":"Edit credited time"} · ${esc(row.name)}</strong>
          ${remove?"<p>The original time will remain in change history.</p>":`<label>Hours, minutes, seconds<input required name="duration" pattern="[0-9]+:[0-5][0-9]:[0-5][0-9]" value="${time(row.ms)}"></label>`}
          <label>Reason<input name="reason" required maxlength="300" placeholder="Explain this correction"></label>
          <div role="alert"></div><button type="submit">${remove?"Confirm deletion":"Save time"}</button> <button type="button">Cancel</button>`;
        b.parentElement.after(form);
        form.querySelector('[type=button]').onclick=()=>form.remove();
        form.onsubmit=e=>{
          e.preventDefault();
          const seconds=remove?undefined:form.elements.duration.value.split(":").reduce((n,x)=>n*60+Number(x),0);
          load({action:remove?"delete":"edit",reason:form.elements.reason.value,source:row.source,ref:row.ref,version:row.version,seconds},remove?"Shift removed.":"Shift time updated.");
        };
        form.querySelector("input").focus();
      };
    }
    search.oninput=list;
    list();
  }
  host.textContent="Loading shifts…";
  load();
}
