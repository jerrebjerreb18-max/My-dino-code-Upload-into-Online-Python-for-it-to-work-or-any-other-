const unitLabel = point => point.callsign?.trim() || 'Unassigned';
// The duty map uses v2 image offsets. The teleport tool uses a different coordinate system.
const size = 5355;
const clamp = (x,lo,hi) => Math.max(lo,Math.min(x,hi));
const bearing = (a,b) => {
  if(!a || a===b) return "";
  const dx=b.x-a.x, dz=b.z-a.z;
  if(Math.hypot(dx,dz)<4) return "Nearby";
  return ["N","NE","E","SE","S","SW","W","NW"][(Math.round(Math.atan2(dx,-dz)*4/Math.PI)+8)%8];
};

export function openPartnerMap(panel,api,dept,demo) {
  panel.innerHTML=`
    <div class="cd-atlas">
      <div class="cd-terrain" tabindex="0" role="group" aria-label="ER:LC map. Drag or use arrow keys to pan. Plus and minus zoom.">
        <img alt="Liberty County" draggable="false" referrerpolicy="no-referrer">
        <div class="cd-pins"></div>
      </div>
      <div class="cd-layers">
        <select aria-label="Map season"><option value="summer">Summer</option><option value="fall">Fall</option><option value="snow">Snow</option><option value="spring">Spring</option></select>
        <button class="cd-postals" aria-pressed="true">Postals</button>
      </div>
      <div class="cd-zoom">
        <button aria-label="Zoom in" title="Zoom in">+</button>
        <button aria-label="Zoom out" title="Zoom out">−</button>
        <button aria-label="Full map" title="Full map"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/></svg></button>
      </div>
      <button class="cd-follow" hidden></button>
      <div class="cd-map-loading" role="status"></div>
    </div>
    <aside class="cd-units">
      <div class="cd-unit-title"><h3>Partner map</h3><span></span></div>
      <p class="cd-map-state"></p>
      <input type="search" class="cd-unit-filter" placeholder="Find a callsign" aria-label="Filter by callsign" hidden>
      <div class="cd-unit-list"></div>
      <p class="cd-map-help"></p>
    </aside>`;
  const el=sel=>panel.querySelector(sel);
  const surface=el(".cd-terrain"), image=el("img"), pins=el(".cd-pins"), list=el(".cd-unit-list");
  const season=el("select"), postal=el(".cd-postals"), loading=el(".cd-map-loading");
  const state=el(".cd-map-state"), help=el(".cd-map-help"), follow=el(".cd-follow");
  const [plus,minus,fit]=panel.querySelectorAll(".cd-zoom button");
  const badge=el(".cd-unit-title span");
  const filter=el(".cd-unit-filter");
  const units=new Map();
  let selected="", mode="all", level=1, x=0, z=0, drag, ready=false;
  let dispatchMode=false, shiftId, closed=false, generation=0, timer, expiry, lastUpdate=0;

  function layer(){
    ready=false;
    loading.textContent="Loading map…";
    image.hidden=pins.hidden=true;
    const variant=postal.getAttribute("aria-pressed")==="true"?"postals":"blank";
    image.src=(demo?"maps/":"assets/erlc-maps/")+season.value+"_"+variant+(demo?".png":".webp");
  }
  image.onload=()=>{
    if(image.naturalWidth!==size || image.naturalHeight!==size){
      loading.textContent="Unexpected map size. Try another layer.";
      return;
    }
    ready=true;
    image.hidden=pins.hidden=false;
    loading.textContent="";
    draw();
  };
  image.onerror=()=>{if(image.src.endsWith(".webp")){image.src="https://api.erlc.gg/maps/"+image.src.split("/").pop().replace(".webp",".png");return;} loading.textContent="Map unavailable. Try another layer.";};
  season.onchange=layer;
  postal.onclick=()=>{
    postal.setAttribute("aria-pressed",String(postal.getAttribute("aria-pressed")!=="true"));
    layer();
  };
  const scale=()=>Math.min(surface.clientWidth,surface.clientHeight)*level/size;
  function draw(){
    const w=surface.clientWidth,h=surface.clientHeight;
    if(!w || !h) return;
    const target=units.get(selected)?.point;
    const visible=[...units.values()].filter(u=>!u.row.hidden);
    // Keep the frame still as units travel. Refit only when one leaves the safe area.
    if(mode==="hold"){
      const s=scale();
      if(visible.some(({point:p})=>Math.abs(p.x-x)*s>w/2-48 || Math.abs(p.z-z)*s>h/2-64))mode="all";
    }
    if(target){
      x=target.x; z=target.z;
    }else if(mode==="all" && visible.length){
      const pts=visible.map(u=>u.point);
      const xs=pts.map(p=>p.x), zs=pts.map(p=>p.z);
      x=(Math.min(...xs)+Math.max(...xs))/2;
      z=(Math.min(...zs)+Math.max(...zs))/2;
      const ratio=Math.min((w-180)/Math.max(1,Math.max(...xs)-Math.min(...xs)),
        (h-208)/Math.max(1,Math.max(...zs)-Math.min(...zs)));
      level=clamp(ratio*size/Math.min(w,h),1,7);
      mode="hold";
    }else if(mode==="full" || mode==="all"){
      x=z=0;level=1;
    }
    const s=scale();
    x=clamp(x,-size/2,size/2);
    z=clamp(z,-size/2,size/2);
    image.style.width=image.style.height=(size*s)+"px";
    image.style.transform="translate("+(w/2-(size/2+x)*s)+"px,"+(h/2-(size/2+z)*s)+"px)";
    for(const {point:p,dot,row} of units.values()){
      const tracked=p.unitId===selected;
      for(const button of [dot,row])button.setAttribute("aria-pressed",String(tracked));
      const px=w/2+(p.x-x)*s,py=h/2+(p.z-z)*s;
      dot.hidden=row.hidden || px<0 || px>w || py<0 || py>h;
      dot.style.left=px+"px";dot.style.top=py+"px";
    }
    follow.hidden=!target || !ready;
    if(target)follow.textContent="Following "+unitLabel(target)+"  ×";
  }
  function focus(name){
    if(selected===name){selected="";mode="all";}
    else {selected=name;level=Math.max(5,level);mode="follow";}
    draw();
    if(selected && surface.getBoundingClientRect().top<0)surface.scrollIntoView({block:"center"});
  }
  follow.onclick=()=>focus(selected);
  function zoom(factor,dx=0,dz=0){
    const from=scale();
    level=clamp(level*factor,1,18);
    if(!selected){
      mode="free";
      x+=dx*(1/from-1/scale());z+=dz*(1/from-1/scale());
    }
    draw();
  }
  plus.onclick=()=>zoom(1.45);
  minus.onclick=()=>zoom(1/1.45);
  fit.onclick=()=>{selected="";mode="full";draw();};
  surface.onwheel=e=>{
    e.preventDefault();
    const r=surface.getBoundingClientRect();
    zoom(e.deltaY<0?1.18:1/1.18,e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2);
  };
  function pan(dx,dz){
    mode="free";selected="";
    x+=dx/scale();z+=dz/scale();draw();
  }
  surface.onpointerdown=e=>{
    if(e.button!==0 || !e.isPrimary || e.target.closest("button"))return;
    drag=e; surface.setPointerCapture(e.pointerId);
  };
  surface.onpointermove=e=>{
    if(e.pointerId!==drag?.pointerId)return;
    pan(drag.clientX-e.clientX,drag.clientY-e.clientY);
    drag=e;
  };
  surface.onlostpointercapture=()=>{drag=null;};
  surface.onkeydown=e=>{
    const action=({"+":plus.onclick,"=":plus.onclick,"-":minus.onclick,Home:fit.onclick,
      ArrowLeft:()=>pan(-48,0),ArrowRight:()=>pan(48,0),ArrowUp:()=>pan(0,-48),ArrowDown:()=>pan(0,48)})[e.key];
    if(typeof action==="function"){e.preventDefault();action();}
  };
  const observer=new ResizeObserver(draw);
  observer.observe(surface);
  layer();

  function filterUnits(){
    const term=filter.value.trim().toLowerCase();
    for(const {point:p,row} of units.values()){
      row.hidden=!p.self && !unitLabel(p).toLowerCase().includes(term);
    }
    if(units.get(selected)?.row.hidden){selected="";mode="all";}
    draw();
  }
  filter.oninput=()=>{selected="";mode="all";filterUnits();};
  function update(points){
    if(mode==="hold" && (points.length!==units.size || points.some(p=>!units.has(p.unitId))))mode="all";
    const me=points.find(p=>p.self);
    for(const [name,unit] of units){
      if(!points.some(p=>p.unitId===name)){
        unit.row.remove();unit.dot.remove();units.delete(name);
      }
    }
    if(selected && !units.has(selected)){selected="";mode="all";}
    for(const p of [...points].sort((a,b)=>Number(b.self)-Number(a.self))){
      let u=units.get(p.unitId);
      if(!u){
        const row=document.createElement("button"),dot=document.createElement("button");
        dot.className="cd-pin";
        dot.innerHTML="<span></span>";
        row.innerHTML="<strong></strong><span></span><small></small>";
        row.onclick=dot.onclick=()=>focus(p.unitId);
        list.append(row);pins.append(dot);
        u={dot,row};
        units.set(p.unitId,u);
      }
      u.point=p;
      const title=unitLabel(p);
      const place=[p.street,p.postal&&"#"+p.postal].filter(Boolean).join(" · ") || "In game";
      u.dot.classList.toggle("cd-self",p.self);
      u.row.classList.toggle("cd-self",p.self);
      u.dot.firstChild.textContent=title;
      u.dot.setAttribute("aria-label","Follow "+title+" on map");
      u.dot.title=place;
      u.row.querySelector("strong").textContent=title;
      u.row.querySelector("span").textContent=p.self?"You":bearing(me,p);
      u.row.querySelector("small").textContent=place;
      u.row.title=title;
    }
    filter.hidden=units.size<=4 && !filter.value;
    filterUnits();
  }
  function clear(){
    clearTimeout(expiry);
    filter.value="";
    mode="all";
    update([]);
    badge.textContent=demo?"Demo":"";
    help.textContent="";
    lastUpdate=0;
  }
  function timestamp(){
    if(!lastUpdate)return;
    const ago=Math.max(0,Math.floor((Date.now()-lastUpdate)/1000));
    state.textContent=(demo?"Simulated units":dispatchMode?"Remote dispatch":"Same ER:LC team")+" · "+(ago<2?"just updated":ago+"s ago");
  }
  const clock=setInterval(timestamp,1000);
  async function poll(epoch){
    if(closed || epoch!==generation || document.hidden || !shiftId)return;
    let wait=demo?1800:10000;
    try{
      const data=await api("POST",{kind:"map",id:dept.id,shiftId});
      if(epoch!==generation || closed)return;
      if(data.retryMs){
        wait=Math.max(wait,data.retryMs);
        if(!lastUpdate)state.textContent="Waiting for ER:LC to refresh…";
      }else{
        dispatchMode=!!data.dispatchMode; update(data.pins);
        badge.textContent=demo?"Demo":data.pins.length?"Live":"";
        lastUpdate=Date.now();
        timestamp();
        if(data.message){lastUpdate=0;state.textContent=data.message;}
        help.textContent=data.pins.some(p=>!p.self)?"Select a unit to follow. Drag to stop following.":data.message?"":dispatchMode?"No on-duty partners have a live in-game position.":"No partners with a position on your team yet.";
        clearTimeout(expiry);
        expiry=setTimeout(()=>{clear();state.textContent="Waiting for fresh positions…";},25000);
      }
    }catch(error){
      if(epoch!==generation || closed)return;
      clear();
      state.textContent=error.message;
      if(error.status>=400 && error.status<500 && error.status!==429)return;
      wait=20000;
    }
    timer=setTimeout(()=>poll(epoch),wait);
  }
  function sync(shift){
    generation++;
    clearTimeout(timer);
    clear();
    shiftId=shift?.id;
    if(!shiftId){
      state.textContent="Go on duty to see your partners.";
      help.textContent="Browse the map or switch seasons while off duty.";
    }else if(!document.hidden){
      state.textContent="Finding your team…";
      poll(generation);
    }
  }
  const visibility=()=>sync(shiftId?{id:shiftId}:null);
  document.addEventListener("visibilitychange",visibility);
  return {sync,close(){
    closed=true;generation++;
    clearTimeout(timer);clearTimeout(expiry);clearInterval(clock);
    observer.disconnect();
    document.removeEventListener("visibilitychange",visibility);
    panel.replaceChildren();
  }};
}
