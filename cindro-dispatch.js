// Kenney, Interface Sounds (CC0), toggle_002, filtered and pitched for radio key-up.
// https://kenney.nl/assets/interface-sounds
const radioPrefs = "cindro.dispatch.v1";
const radioKeys = ["Space",..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"];
const radioCode = key => key === "Space" ? key : (/\d/.test(key) ? "Digit" : "Key") + key;

// Only the standalone demo uses the local transport. It never contacts a remote relay.
function localRadio(room, receive, failed) {
  const channel = new BroadcastChannel(room);
  let unlock, closed=false, attempt=0;
  channel.onmessage=event=>receive(event.data);
  function release() {
    attempt++;
    if (unlock) {
      channel.postMessage("idle");
      unlock();
      unlock=null;
    }
  }
  return {
    send(data) {
      if (closed) return;
      if (data === "release") return release();
      if (data !== "press") {
        if (unlock) channel.postMessage(data);
        return;
      }
      const mine=++attempt;
      navigator.locks.request(room,{ifAvailable:true},lock=>{
        if (mine!==attempt || closed) return;
        if (!lock) return receive("busy");
        return new Promise(resolve=>{
          unlock=resolve;
          channel.postMessage("rx");
          receive("granted");
        });
      }).catch(failed);
    },
    close(){release();closed=true;channel.close();}
  };
}

function remoteRadio(origin, getTicket, grant, receive, connected, failed) {
  const url = new URL("/api/erlc/dispatch?client=cindro",origin);
  url.protocol="wss:";
  url.searchParams.set("room",grant.room);
  const socket = new WebSocket(url,["cindro-radio",grant.ticket]);
  socket.binaryType="arraybuffer";
  let timer = setTimeout(failed,12000);
  async function renew(){
    try {
      const current = await getTicket();
      if (socket.readyState !== WebSocket.OPEN) return;
      if (current.room !== grant.room) return failed();
      socket.send("renew "+current.ticket);
      timer=setTimeout(renew,40000);
    } catch { failed(); }
  }
  socket.onopen=()=>{
    clearTimeout(timer);
    timer=setTimeout(renew,40000);
    connected();
  };
  socket.onmessage=event=>receive(event.data);
  socket.onclose=socket.onerror=failed;
  return {
    send(data) {
      if (socket.readyState!==WebSocket.OPEN) return failed();
      if (typeof data==="string" || socket.bufferedAmount<6400) socket.send(data);
    },
    close(){
      clearTimeout(timer);
      socket.onclose=socket.onerror=socket.onopen=socket.onmessage=null;
      socket.close();
    }
  };
}

export function openDispatch(panel, button, api, dept, access) {
  const demo = access.localDemo === true;
  const abort = new AbortController();
  const listen = (target,event,fn)=>target.addEventListener(event,fn,{signal:abort.signal});
  const get = name=>panel.querySelector(".cd-"+name);
  panel.innerHTML=`
    <div class="cd-radio-bar">
      <div class="cd-radio-title">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <circle cx="12" cy="12" r="2"/><path d="M8 8a6 6 0 0 0 0 8m8-8a6 6 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/>
        </svg>
        <div><h3>Dispatch</h3><span class="cd-radio-state" role="status"></span></div>
      </div>
      <button class="cd-mic cd-primary">Enable microphone</button>
      <button class="cd-ptt" aria-pressed="false" hidden>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v4m-3 0h6"/></svg>
        <span>Hold to talk</span><kbd></kbd>
      </button>
      <button class="cd-radio-options" aria-expanded="false" aria-controls="cd-radio-settings">Settings</button>
      <button class="cd-radio-leave" hidden>Disconnect</button>
    </div>
    <div id="cd-radio-settings" class="cd-radio-settings" hidden>
      <label>Push-to-talk key<select class="cd-radio-key"></select></label>
      <label>Beep volume<input class="cd-radio-level" type="range" min="0" max="100" step="5"></label>
      <label class="cd-audio-device" hidden>Microphone<select class="cd-radio-input"></select></label>
      <label class="cd-audio-device" hidden>Headset output<select class="cd-radio-output"></select></label>
      <div class="cd-audio-check" hidden>
        <button class="cd-pick-headset" hidden>Allow headset</button>
        <button class="cd-radio-test">Test headset</button>
        <button class="cd-radio-join cd-primary" disabled>I heard it · Join dispatch</button>
      </div>
    </div>
    <p class="cd-radio-note"></p>`;
  const state=get("radio-state"), note=get("radio-note"), settings=get("radio-settings");
  const mic=get("mic"), options=get("radio-options"), ptt=get("ptt"), leave=get("radio-leave");
  const key=get("radio-key"), level=get("radio-level"), devices=get("audio-check");
  const input=get("radio-input"), output=get("radio-output"), pick=get("pick-headset");
  const test=get("radio-test"), join=get("radio-join");
  const media=navigator.mediaDevices;
  const hint = demo ? "Local preview · Only tabs in this browser on the same shift can hear you." :
    "Only connected units in this department can hear you. Audio is relayed live and never recorded.";
  const canRemember=()=>demo || window.pmCookieConsent?.preferencesAllowed()===true;
  let prefs={};
  try { if(canRemember())prefs=JSON.parse(localStorage.getItem(radioPrefs))||{}; } catch {}
  for(const name of radioKeys) key.add(new Option(name,name));
  key.value=radioKeys.includes(prefs.key)?prefs.key:"V";
  level.value=Number.isFinite(prefs.volume)?prefs.volume:55;
  function showKey(){
    ptt.querySelector("kbd").textContent=key.value;
    ptt.setAttribute("aria-keyshortcuts",key.value);
    level.setAttribute("aria-valuetext",level.value+" percent");
  }
  function saveSettings(){
    showKey();
    try { if(canRemember())localStorage.setItem(radioPrefs,JSON.stringify({key:key.value,volume:+level.value})); } catch {}
  }
  showKey();
  let shiftId, ctx, stream, capture, beep, transport, limit, rxTimer;
  let revision=0, epoch=0, held="", live=false, joined=false, tested=false, scheduled=0, receiving=false;
  function expand(on){
    settings.hidden=!on;
    options.setAttribute("aria-expanded",String(on));
  }
  function status(text,mode=""){
    state.textContent=text;
    panel.dataset.mode=mode;
  }
  function ready(){
    status(receiving?"Receiving":"Listening · Mic muted",receiving?"rx":"listen");
  }
  function release(){
    const down=held;
    held="";
    clearTimeout(limit);
    live=false;
    if(stream) stream.getAudioTracks().forEach(track=>track.enabled=false);
    capture?.port.postMessage(0);
    ptt.setAttribute("aria-pressed","false");
    ptt.querySelector("span").textContent="Hold to talk";
    if(joined) ready();
    if(down) transport?.send("release");
  }
  function disconnect(message){
    revision++;
    clearTimeout(rxTimer);
    const previous=transport;
    transport=null;
    joined=receiving=tested=false;
    release();
    previous?.close();
    stream?.getTracks().forEach(track=>track.stop());
    if(capture){capture.port.onmessage=null;capture.disconnect();}
    ctx?.close().catch(()=>{});
    ctx=stream=capture=beep=null;
    scheduled=0;
    input.replaceChildren();output.replaceChildren();
    ptt.hidden=leave.hidden=devices.hidden=input.parentElement.hidden=output.parentElement.hidden=true;
    mic.hidden=false;
    mic.disabled=!shiftId;
    options.disabled=test.disabled=pick.disabled=input.disabled=output.disabled=false;
    join.disabled=true;
    expand(false);
    status(shiftId?"Disconnected":"Off duty");
    note.textContent=message || (shiftId?"Connect a headset and test the beep before joining. "+hint:"Go on duty to connect your department radio.");
  }
  function play(testing=false){
    if(!ctx || !beep) return;
    const gain=ctx.createGain(), source=ctx.createBufferSource();
    source.buffer=beep;
    gain.gain.value=(testing ? Math.max(12,+level.value) : +level.value)/100;
    source.connect(gain).connect(ctx.destination);
    source.start();
  }
  function receive(data){
    if(!joined) return;
    if(data==="granted"){
      if(!held) return; // A quick tap already sent release while awaiting the grant.
      clearTimeout(limit);
      receiving=false;
      live=true;
      status("Transmitting","tx");
      ptt.setAttribute("aria-pressed","true");
      ptt.querySelector("span").textContent="Release to mute";
      play();
      stream.getAudioTracks()[0].enabled=true;
      capture.port.postMessage(++epoch);
      limit=setTimeout(()=>{release();status("30-second limit · Press again");},30000);
    }else if(data==="busy" || data==="cutoff"){
      release();
      status(data==="busy"?"Channel busy":"30-second limit · Press again");
    }else if(data==="idle"){
      receiving=false;
      if(!held)ready();
    }else if(data==="rx" || (data instanceof ArrayBuffer && data.byteLength===1280)){
      if(live)return;
      clearTimeout(rxTimer);
      if(!receiving){receiving=true;ready();}
      rxTimer=setTimeout(()=>{receiving=false;if(!held)ready();},1500);
      if(data==="rx" || ctx.state!=="running" || scheduled>ctx.currentTime+.2)return;
      const pcm=new Int16Array(data), buffer=ctx.createBuffer(1,pcm.length,16000);
      const samples=buffer.getChannelData(0);
      for(let i=0;i<pcm.length;i++)samples[i]=pcm[i]/32768;
      const source=ctx.createBufferSource();
      source.buffer=buffer;
      source.connect(ctx.destination);
      if(scheduled<ctx.currentTime)scheduled=ctx.currentTime+.055;
      source.start(scheduled);
      scheduled+=buffer.duration;
    }
  }
  function press(kind){
    if(!joined || held || !shiftId || document.hidden || panel.hidden || !panel.closest("dialog[open]"))return;
    if(ctx.state!=="running" || stream.getAudioTracks()[0].readyState!=="live"){
      disconnect("Audio stopped. Reconnect your microphone and headset.");
      return;
    }
    held=kind;
    status("Requesting channel…");
    limit=setTimeout(()=>{release();status("No response · Try again");},3000);
    transport.send("press");
  }
  function showDevices(list,type,select,defaultName){
    select.replaceChildren(new Option(defaultName,""));
    for(const device of list.filter(d=>d.kind===type && d.deviceId && d.deviceId!=="default")){
      select.add(new Option(device.label || "Device "+select.length,device.deviceId));
    }
    select.parentElement.hidden=false;
    select.disabled=select.length<=1;
  }
  async function prepare(id=""){
    disconnect();
    const version=revision;
    if(!media?.getUserMedia || !window.AudioContext || !window.AudioWorkletNode ||
        (demo && (!window.BroadcastChannel || !navigator.locks))){
      return disconnect("Open Cindro in a current browser with microphone access.");
    }
    mic.hidden=true;
    leave.hidden=false;
    options.disabled=true;
    status("Waiting for microphone…");
    note.textContent="Allow microphone access in your browser. The mic stays muted until you hold push to talk.";
    try {
      const audio=ctx=new AudioContext({latencyHint:"interactive"});
      await audio.resume();
      if(version!==revision)return;
      const tracks=await media.getUserMedia({video:false,audio:{
        ...(id?{deviceId:{exact:id}}:{}),channelCount:1,echoCancellation:true,noiseSuppression:true
      }});
      tracks.getTracks().forEach(track=>track.enabled=false);
      if(version!==revision){tracks.getTracks().forEach(track=>track.stop());return;}
      stream=tracks;
      const track=stream.getAudioTracks()[0];
      track.onended=()=>{if(version===revision)disconnect("Microphone disconnected. Reconnect to continue.");};
      const moduleUrl=demo?"data:text/javascript;charset=utf-8,"+encodeURIComponent(access.captureSource):"./cindro-capture.js";
      const sample=demo?Uint8Array.from(atob(access.beepData),c=>c.charCodeAt(0)).buffer:
        await fetch("assets/dispatch-beep.wav").then(r=>r.arrayBuffer());
      if(version!==revision)return;
      const [decoded,list]=await Promise.all([audio.decodeAudioData(sample),media.enumerateDevices(),audio.audioWorklet.addModule(moduleUrl)]);
      if(version!==revision)return;
      beep=decoded;
      capture=new AudioWorkletNode(audio,"dispatch-capture");
      audio.createMediaStreamSource(stream).connect(capture).connect(audio.destination);
      capture.port.onmessage=({data})=>{
        if(version===revision && live && held && epoch===data.epoch)transport.send(data.data);
      };
      capture.onprocessorerror=()=>{if(version===revision)disconnect("Audio processing stopped. Reconnect your radio.");};
      showDevices(list,"audioinput",input,"Default microphone");
      if(id)input.value=id;
      showDevices(typeof ctx.setSinkId==="function"?list:[],"audiooutput",output,"System audio output");
      pick.hidden=!(media.selectAudioOutput && ctx.setSinkId);
      options.disabled=false;
      devices.hidden=false;
      expand(true);
      status("Check your headset");
      note.textContent="Choose your headset or set it as the system output. Join only if you hear the test beep through it.";
    }catch(error){
      if(version!==revision)return;
      disconnect(error.name==="NotAllowedError"?"Microphone blocked. Allow access in your browser settings, then try again.":
        error.name==="NotFoundError"?"No microphone found. Connect a headset and try again.":"Audio setup failed. Check your devices and try again.");
    }
  }
  async function testHeadset(selectOutput){
    const version=revision;
    join.disabled=test.disabled=pick.disabled=output.disabled=input.disabled=true;
    tested=false;
    try{
      if(selectOutput){
        const device=await media.selectAudioOutput();
        if(version!==revision)return;
        if(!Array.from(output.options).some(o=>o.value===device.deviceId))output.add(new Option(device.label||"Headset",device.deviceId));
        output.value=device.deviceId;
      }
      if(ctx.setSinkId)await ctx.setSinkId(output.value);
      if(version!==revision)return;
      await ctx.resume();
      if(version!==revision)return;
      play(true);
      tested=true;
      join.disabled=false;
      status("Confirm headset audio");
      note.textContent="If the beep came through your headset, confirm to join. "+hint;
    }catch{
      if(version===revision)note.textContent="Couldn’t play the beep. Check your output permissions or choose another headset.";
    }finally{
      if(version===revision){
        test.disabled=pick.disabled=false;
        input.disabled=input.length<=1;
        output.disabled=output.length<=1;
      }
    }
  }
  join.onclick=async()=>{
    if(!tested || !shiftId || joined || join.disabled)return;
    const version=revision;
    const connected=()=>{
      if(version!==revision)return;
      joined=true;
      ready();
      expand(false);
      options.disabled=ptt.hidden=false;
      note.textContent="Hold the button or use your key with this tab focused. "+hint;
    };
    const failed=()=>{if(version===revision)disconnect("Radio connection lost. Reconnect to rejoin dispatch.");};
    join.disabled=options.disabled=devices.hidden=input.parentElement.hidden=output.parentElement.hidden=true;
    status("Connecting…");
    note.textContent=hint;
    try{
      if(demo){
        let secret=localStorage.getItem("cindro.dispatch.room");
        if(!secret){secret=crypto.randomUUID();localStorage.setItem("cindro.dispatch.room",secret);}
        transport=localRadio([secret,dept.serverId,dept.id,shiftId].join("."),receive,failed);
        connected();
      }else{
        const ticket=()=>api("POST",{kind:"dispatch",id:dept.id,shiftId});
        const grant=await ticket();
        if(version===revision)transport=remoteRadio(access.dispatchOrigin,ticket,grant,receive,connected,failed);
      }
    }catch(error){if(version===revision)disconnect(error.message||"Unable to join dispatch.");}
  };
  mic.onclick=()=>prepare();
  input.onchange=()=>prepare(input.value);
  output.onchange=()=>{tested=false;join.disabled=true;status("Check your headset");};
  test.onclick=()=>testHeadset(false);
  pick.onclick=()=>testHeadset(true);
  key.onchange=()=>{release();saveSettings();};
  level.oninput=saveSettings;
  options.onclick=()=>{release();expand(settings.hidden);};
  leave.onclick=()=>disconnect();
  button.onclick=()=>{
    panel.hidden=!panel.hidden;
    button.setAttribute("aria-expanded",String(!panel.hidden));
    if(panel.hidden)disconnect();
  };
  ptt.oncontextmenu=e=>e.preventDefault();
  ptt.onpointerdown=e=>{
    if(!e.isPrimary || e.button!==0 || held)return;
    e.preventDefault();
    ptt.focus({preventScroll:true});
    ptt.setPointerCapture(e.pointerId);
    press("pointer"+e.pointerId);
  };
  for(const type of ["pointerup","pointercancel","lostpointercapture"]){
    listen(ptt,type,e=>{if(held==="pointer"+e.pointerId)release();});
  }
  listen(window,"keydown",e=>{
    if(!joined || e.repeat || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey ||
       e.target?.closest?.("input,textarea,select,[contenteditable]"))return;
    const activation=e.target===ptt && ["Space","Enter"].includes(e.code);
    if(!activation && (e.code!==radioCode(key.value) || (e.code==="Space" && e.target.closest?.("button,a"))))return;
    e.preventDefault();
    press(e.code);
  });
  listen(window,"keyup",e=>{if(held===e.code)release();});
  listen(window,"blur",release);
  listen(document,"visibilitychange",()=>{if(document.hidden)release();});
  listen(document,"focusin",e=>{if(held && e.target!==ptt)release();});
  listen(window,"pagehide",()=>disconnect());
  if(media)listen(media,"devicechange",()=>{
    if(stream)disconnect("Audio devices changed. Check your headset again before joining.");
  });
  if(demo)listen(window,"storage",e=>{
    if(e.key!==access.storageKey && e.key!==null)return;
    const saved=JSON.parse(e.newValue||"null");
    if(!saved?.departments?.find(d=>d.id===dept.id)?.activity?.some(a=>a.type==="Shift" && a.id===shiftId && !a.ended)){
      shiftId=null;
      disconnect("Shift changed. Reopen Duty & logs.");
    }
  });
  disconnect();
  return {
    sync(shift){
      if(shiftId===shift?.id)return;
      shiftId=shift?.id;
      disconnect();
    },
    close(){abort.abort();disconnect();}
  };
}
