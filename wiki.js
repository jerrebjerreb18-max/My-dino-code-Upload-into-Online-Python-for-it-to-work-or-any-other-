(() => {
  "use strict";
  if (!window.PM_POLICY?.accepted()) return;

  const el = (name, cls, text) => {
    const n = document.createElement(name);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const link = (to, cls, label) => {
    const a = el("a", cls, label);
    a.href = to;
    return a;
  };
  const symbols = {
    arrow: "M4 12h16m-7-7 7 7-7 7",
    prev: "M20 12H4m7-7-7 7 7 7",
    next: "m9 6 6 6-6 6",
    launch: "M6 18 18 6M7 6h11v11",
    book: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
    play: "M6 4v16l14-8Z",
    track: "M3 19C9 19 6 5 12 5s3 14 9 14M3 14c2 0 2-12 9-12s7 12 9 12M6 8l3 2M18 8l-3 2M12 5v13m-4-4h8M3 22h18",
    pen: "m15 5 4 4M4 20l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L5 15Z",
    flag: "M5 22V4m0 1c6-6 9 4 15-1v10c-6 5-9-5-15 1",
    code: "M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2",
    pod: "M20 14a8 8 0 0 1-16 0c0-5 5-12 8-12s8 7 8 12ZM5 11l4 2 3-3 3 3 4-2",
    planet: "M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM4 12c-8 9 3 6 9 3s13-10 6-9",
    spark: "m10 3 2.2 6.8L19 12l-6.8 2.2L10 21l-2.2-6.8L1 12l6.8-2.2ZM19 2v6m-3-3h6m-2 11v4m-2-2h4",
    shield: "m12 2 8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5Zm-4 9 3 3 5-5",
    cycle: "M3 10a9 9 0 0 1 15-5l3 3m0-6v6h-6m6 6a9 9 0 0 1-15 5l-3-3m0 6v-6h6",
    flask: "M9 2h6m-5 0v7L3 19q-1 3 2 3h14q3 0 2-3L14 9V2M7 14h10",
    bag: "M5 7h14l2 14H3L5 7ZM9 10V6a3 3 0 0 1 6 0v4",
    base: "M3 10 12 2l9 8v11H3Zm6 11v-8h6v8",
    sliders: "M4 7h4m4 0h8M4 17h8m4 0h4M8 4h4v6H8Zm4 10h4v6h-4Z",
    map: "m2 6 7-3 6 3 7-3v15l-7 3-6-3-7 3ZM9 3v15m6-12v15",
    trophy: "M7 3h10v7a5 5 0 0 1-10 0ZM7 5H3c0 4 1 6 4 6M17 5h4c0 4-1 6-4 6m-5 4v5m-4 1h8",
    tip: "M9 18c0-4-4-4-4-9a7 7 0 1 1 14 0c0 5-4 5-4 9Zm1 4h4",
    check: "m4 12 5 5L20 6",
  };
  function icon(name) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("viewBox", "0 0 24 24");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", symbols[name] || symbols.book);
    svg.append(path);
    return svg;
  }
  const glyphs = {
    departments:"shield",reports:"pen",dispatch:"map",sessions:"flag",workspace:"sliders",rules:"book",
    tickets:"tip",reporting:"shield",setup:"sliders",commands:"code",applications:"pen",
    "first-ride":"track", "track-tools":"pen", "editor-controls":"sliders", "station-run":"flag",
    "ride-controls":"play", about:"book", codes:"code", "planet-facts":"spark", "daily-challenges":"trophy", troubleshooting:"tip",
    "first-hatch":"pod", sectors:"map", station:"base", raids:"shield", "planet-bag":"bag",
    voyages:"spark", rebirth:"cycle", potions:"flask", settings:"sliders", index:"planet"
  };
  const games = {
    wi:{title:"Wisconsin State Roleplay", id:"wisconsin", theme:"wi", url:"cindro-dashboard.html", cta:"Open Cindro",
      art:"assets/cindro-fire.png", picks:["departments","reports","dispatch","sessions"]},
    bot:{title:"Discord bot", id:"discord", theme:"bot", url:"support.html#commands", cta:"Command guide",
      art:"assets/wiki-discord.svg", picks:["tickets","reporting","setup","commands"]},
    draw: { title:"DrawCoaster", id:"drawcoaster", theme:"draw", place:"93604002425617",
      art:"assets/wiki-drawcoaster.webp", picks:["about","first-ride","track-tools","station-run"] },
    hatch: { title:"Hatch a Planet!", id:"hatch-a-planet", theme:"hatch", place:"93780774246658",
      art:"assets/wiki-hatch.webp", picks:["planet-facts","codes","index","first-hatch"] }
  };
  const allGames = Object.values(games);
  const routes = new Map();
  const searchEntries = [];
  const main = document.querySelector(".wiki-main");
  const content = document.querySelector("#view");
  const form = document.querySelector(".wiki-search");
  const search = document.querySelector("#find-guide");
  const results = document.querySelector("#matches");
  const reset = document.querySelector(".dismiss");
  const status = document.querySelector("#wiki-status");
  const normalize = s => s.toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
  const slug = s => normalize(s).replaceAll(" ","-");
  const planets = [];
  const catalogFilters = { q:"", family:"", tier:"", order:"collection" };
  const planetGuide = {id:"index", title:"Planet index", category:"Collection", summary:"All 112 results on the free Planet Roll have at least a 0.25% chance in the next update. The list shows base chances before Luck. Aurelia Prime stays exclusive to the group."};

  function register(item, extra) {
    routes.set(item.route, item);
    searchEntries.push({item, name:normalize(item.title), tags:normalize(extra), full:normalize(JSON.stringify(item.sections || "") + " " + (item.tip || ""))});
  }
  function loadTopics(guides, worlds) {
    for (const game of allGames) {
      game.route = game.id;
      game.guides = guides[game.theme];
      game.count = game.guides.length;
      if (game === games.hatch) game.guides.splice(3, 0, planetGuide);
      register(game, game.url ? "community guides "+(game===games.wi?"ER:LC Cindro Wisconsin":"Potential Millionaire Bot CommunityDesk") : "game guides");
      for (const a of game.guides) {
        a.game = game;
        a.route = game.theme + "-" + a.id;
        register(a, [game.title, a.category, a.summary, a.keywords].join(" "));
      }
    }
    routes.set("draw-share-codes", routes.get("draw-about"));
    for (const p of worlds) {
      p.route = "planet-" + slug(p.name);
      p.title = p.name;
      p.game = games.hatch;
      planets.push(p);
      register(p, [p.tier, p.family, p.family.replaceAll(" ",""), sourceOf(p), rollChance(p), p.note].join(" "));
    }
  }

  function banner(game, large = false) {
    const art = large ? el("div", "banner wide") : link("#"+game.id, "banner");
    const pic = el("img");
    pic.src = game.art;
    pic.alt = "";
    const text = el("div","caption");
    const meta = el("div","meta");
    meta.append(icon("book"), game.count+" guides");
    if (game === games.hatch) meta.append(el("span","dot"), planets.length+" collectibles");
    text.append(el(large ? "h1" : "h2","",game.title),meta);
    art.append(pic,text);
    if (!large) {
      const arrow = el("span","go");
      arrow.append(icon("arrow"));
      art.append(arrow);
    }
    return art;
  }
  function topic(a, full = false, current = false) {
    const entry = link("#"+a.route, "topic");
    const label = el("span","topic-txt",a.title);
    if (full) label.append(el("span","blurb",a.summary));
    if (current) entry.setAttribute("aria-current","page");
    entry.append(icon(glyphs[a.id]),label,icon("next"));
    return entry;
  }
  function landing() {
    const shelf = el("div","shelf");
    for (const game of allGames) {
      const card = el("section","game-card "+game.theme);
      const picks = el("div","picks");
      const heading = el("div","pick-head");
      const all = link("#"+game.id,"see-all","All guides");
      all.append(icon("arrow"));
      all.setAttribute("aria-label","All "+game.title+" guides");
      heading.append(el("h3","","Quick links"), all);
      picks.append(heading);
      for (const id of game.picks) picks.append(topic(routes.get(game.theme+"-"+id)));
      card.append(banner(game),picks);
      shelf.append(card);
    }
    content.append(el("h1","sr","Community Wiki"),shelf);
  }
  function crumb(item) {
    const nav = el("nav","trail");
    nav.setAttribute("aria-label","Breadcrumb");
    nav.append(link("wiki.html","","Community Wiki"));
    if (item.game) nav.append(icon("next"),link("#"+item.game.id,"",item.game.title));
    if (item.family) nav.append(icon("next"),link("#"+planetGuide.route,"","Planet index"));
    nav.append(icon("next"),el("span","",item.title));
    return nav;
  }
  function play(game) {
    const a = link(game.url || "https://www.roblox.com/games/"+game.place, "play-game", game.cta || (game===games.draw ? "View on Roblox" : "Play on Roblox"));
    a.append(icon("launch"));
    return a;
  }
  function directory(game) {
    const top = el("div","directory-top");
    top.append(el("h2","",game===games.hatch ? "Guides & index" : "All guides"),play(game));
    const list = el("div","directory");
    for (const a of game.guides) list.append(topic(a,true));
    content.append(banner(game,true),top,list);
  }
  function share() {
    const btn = el("button","share","Copy link");
    btn.prepend(icon("code"));
    btn.onclick = async () => {
      const here = location.href;
      try {
        await navigator.clipboard.writeText(here);
        btn.replaceChildren(icon("check"),"Copied");
        status.textContent = "Link copied";
        setTimeout(() => btn.replaceChildren(icon("code"),"Copy link"),1800);
      } catch {
        const input = el("input","copy-link");
        input.readOnly = true;
        input.value = here;
        input.setAttribute("aria-label","Link to this page");
        btn.replaceWith(input);
        input.select();
      }
    };
    return btn;
  }
  function sideMenu(a) {
    const game = a.game;
    const nav = el("nav","side");
    nav.setAttribute("aria-label",game.title+" articles");
    const top = link("#"+game.id,"side-top",game.title);
    top.append(icon("arrow"));
    nav.append(top);
    for (const t of game.guides) nav.append(topic(t,false,t===a || (a.family && t===planetGuide)));
    nav.append(play(game));
    return nav;
  }
  function heading(a,category) {
    const header = el("header","article-head");
    const bar = el("div","byline");
    bar.append(el("span","eyeline",category),share());
    header.append(bar,el("h1","",a.title));
    if (a.summary) header.append(el("p","summary",a.summary));
    return header;
  }
  function reading(a) {
    const layout = el("div","reader");
    const article = el("article","copy");
    layout.append(article,sideMenu(a));
    content.append(layout);
    if (a.family) return planetPage(a,article);
    article.append(heading(a,a.category));
    for (const part of a.sections) {
      const section = el("section","part");
      section.append(el("h2","",part.title),el("p","",part.body));
      if (part.steps) {
        const list = el("ol","steps");
        for (const step of part.steps) list.append(el("li","",step));
        section.append(list);
      }
      if (part.collection) {
        const group = part.collection === "originals" ? planets.filter(p => p.family === "Originals")
          : part.collection.map(name => routes.get("planet-" + slug(name)));
        const table = el("div", "chance-list");
        const labels = el("div", "chance-head");
        labels.append(el("span","","Collectible"), el("span","", "Next update · Base chance"));
        table.append(labels);
        for (const p of group) {
          const row = link("#"+p.route,"chance-row");
          row.append(planetIcon(p),el("span","topic-txt",p.name),el("strong","",rollChance(p)),icon("next"));
          table.append(row);
        }
        section.append(table);
        if (part.collection === "originals") section.append(link("#hatch-index","inline","Compare all Planet Roll chances"));
      }
      if (part.rows) {
        const pairs = el("dl","pairs");
        for (const [label,body] of part.rows) {
          const row = el("div");
          row.append(el("dt","",label),el("dd","",body));
          pairs.append(row);
        }
        section.append(pairs);
      }
      if(part.link) section.append(link(part.link[1],"inline",part.link[0]));
      article.append(section);
    }
    if (a.tip) {
      const note = el("aside","note");
      note.append(icon("tip"),el("p","",a.tip));
      article.append(note);
    }
    const ends = el("nav","ends");
    ends.setAttribute("aria-label","Related guides");
    const entries = a.game.guides;
    const i = entries.indexOf(a);
    const prev = entries[i-1] || a.game;
    const next = entries[i+1] || a.game;
    const back = link("#"+prev.route,"",prev.title);
    back.prepend(icon("prev"));
    const forward = link("#"+next.route,"",next.title);
    forward.append(icon("arrow"));
    ends.append(back,forward);
    article.append(ends);
  }
  function planetIcon(p) {
    const badge = el("span","orb "+slug(p.family));
    badge.style.setProperty("--orb", p.color);
    badge.setAttribute("aria-hidden","true");
    return badge;
  }
  function rollChance(p) {
    return p.rollPercent == null ? "Group only" : p.rollPercent + "%";
  }
  function sourceOf(p) {
    if (p.family==="Originals") return "Planet Roll";
    if (p.family==="Community") return "Group reward";
    return p.tier==="Cosmic" ? "Cosmic" : "Voyages";
  }
  function planetPage(p, article) {
    article.append(heading(p, p.tier+" · "+p.family));
    const box = el("div", "specimen");
    const stats = el("div");
    const caption = p.rollPercent == null ? "Group reward" : rollChance(p)+" on Planet Roll · Next update";
    stats.append(el("strong","",caption),el("p","",p.note));
    box.append(planetIcon(p),stats);
    article.append(box);
    const section = el("section","part");
    const source=sourceOf(p);
    if (source==="Cosmic" || source==="Voyages") {
      section.append(el("h2","","Where to find "+p.name),
        el("p","","Open Planets → "+source+" → "+p.family+". When "+p.name+" is ready, make room in your bag and select it to claim it."),
        link("#hatch-voyages","inline","Voyages and Cosmic rewards"));
      if (source==="Voyages") section.append(el("p","blurb","Field eggs can also contain this planet. The chance varies by sector and egg."));
    } else if (p.family==="Community") {
      section.append(el("h2","","Group reward"),el("p","","Join the Potential Millionaires community and return to the game to claim your reward."),
        link("https://www.roblox.com/communities/304226960/Potential-Millionaires","inline","View the group on Roblox"));
    } else {
      section.append(el("h2","","Core discoveries"),el("p","",p.name+" counts toward Rebirth 2. Open Rebirth, then Dictionary to check whether you’ve already discovered it. Collecting another copy leaves the discovery count unchanged."),
        link("#hatch-planet-facts","inline","Compare Planet Roll chances"));
    }
    const back = link("#"+planetGuide.route,"back-index","Back to planet index");
    back.prepend(icon("prev"));
    const related = el("div","universe");
    const peers = planets.filter(w => p.family===w.family && w!==p);
    for (const w of peers.slice(0,4)) related.append(worldRow(w));
    article.append(section,back);
    if (peers.length) article.append(el("h2","related","More in "+p.family), el("p","blurb","Next update · Planet Roll chances before Luck."), related);
  }
  function worldRow(p) {
    const a=link("#"+p.route,"world");
    const names=el("span","topic-txt",p.name);
    names.append(el("span","blurb",p.family+" · "+p.tier));
    a.append(planetIcon(p),names,el("span","chance",rollChance(p)),icon("next"));
    return a;
  }
  function catalog() {
    const panel = el("div","catalog");
    const controls = el("div","filters");
    const name = el("input");
    name.type="search";
    name.setAttribute("aria-label","Find a planet");
    name.placeholder="Find a planet or Cosmic";
    name.value=catalogFilters.q;
    name.oninput=()=>{catalogFilters.q=name.value; update();};
    controls.append(name);
    function select(key,label,values) {
      const box = el("select");
      box.setAttribute("aria-label",label);
      box.add(new Option(label,""));
      for (const x of values) box.add(new Option(x,x));
      box.value=catalogFilters[key];
      box.onchange=()=>{catalogFilters[key]=box.value; update();};
      controls.append(box);
    }
    select("family","All families",[...new Set(planets.map(p=>p.family))].sort());
    select("tier","All rarities",[...new Set(planets.map(p=>p.tier))]);
    const clear=el("button","clear","Reset");
    clear.onclick=()=>{
      catalogFilters.q=catalogFilters.family=catalogFilters.tier=name.value="";
      for (const box of controls.querySelectorAll("select")) box.value="";
      update();
      name.focus();
    };
    controls.append(clear);
    const tally=el("div","tally");
    const count=el("span");
    count.setAttribute("role","status");
    const sort=el("select");
    sort.setAttribute("aria-label","Sort collectibles");
    sort.add(new Option("Collection order","collection"));
    sort.add(new Option("Highest chance","chance"));
    sort.add(new Option("Lowest chance","rarest"));
    sort.add(new Option("Name A–Z","name"));
    sort.value=catalogFilters.order;
    sort.onchange=()=>{catalogFilters.order=sort.value; update();};
    tally.append(count,sort);
    const list=el("div","universe");
    function update() {
      const f=catalogFilters;
      const matching=planets.filter(p=>(!f.family||p.family===f.family) && (!f.tier||p.tier===f.tier)
        && includes(p.name+" "+p.family+" "+p.tier, f.q));
      if (f.order==="chance") matching.sort((a,b)=>(b.rollPercent ?? -1)-(a.rollPercent ?? -1));
      if (f.order==="rarest") matching.sort((a,b)=>(a.rollPercent ?? Infinity)-(b.rollPercent ?? Infinity));
      if (f.order==="name") matching.sort((a,b)=>a.name.localeCompare(b.name));
      count.textContent=matching.length+" of "+planets.length+" collectibles";
      list.replaceChildren(...matching.map(worldRow));
      if (!matching.length) list.append(el("p","empty","No matches. Try another name or reset the filters."));
    }
    update();
    const header=heading(planetGuide,"Hatch a Planet!");
    header.querySelector(".eyeline").textContent="Hatch a Planet! · Next update";
    panel.append(header,controls,tally,list);
    content.append(panel);
  }
  function includes(text,q) {
    return normalize(text).replaceAll(" ","").includes(normalize(q).replaceAll(" ",""));
  }
  function resultScore(entry, needle) {
    const {name,tags,full} = entry;
    if (name===needle) return 100;
    if (name.startsWith(needle)) return 80;
    if (includes(name,needle)) return 60;
    const words=needle.split(" ");
    if (words.every(w=>(name+" "+tags).includes(w))) return 40;
    const body=name+" "+tags+" "+full;
    return words.every(w=>body.includes(w)) ? 20 : 0;
  }
  function updateSearch() {
    const needle = normalize(search.value);
    const active = search.value.trim().length>0;
    form.querySelector("kbd").hidden = active;
    reset.hidden = !active;
    results.hidden=!active;
    content.hidden=active;
    results.replaceChildren();
    if (!active) return;
    const hits=needle ? searchEntries.map(entry=>({item:entry.item,score:resultScore(entry,needle)}))
      .filter(x=>x.score).sort((a,b)=>b.score-a.score) : [];
    const caption = hits.length+" result"+(hits.length===1 ? "" : "s");
    status.textContent=caption;
    results.append(el("h2","result-count",caption+" for “"+search.value.trim()+"”"));
    if (!hits.length) {
      results.append(el("p","empty","Try a department, a bot command or a game name."));
      return;
    }
    for (const {item} of hits) {
      const a=link("#"+item.route,"hit "+(item.game || item).theme);
      const label=el("div","topic-txt",item.title);
      const type=item.family ? item.tier+" · "+rollChance(item)+(item.rollPercent == null ? "" : " on Planet Roll · Next update") : item.category || "All guides";
      label.append(el("span","blurb",(item.game ? item.game.title+"  /  " : "")+type));
      a.append(item.family ? planetIcon(item) : icon(glyphs[item.id]),label,icon("next"));
      results.append(a);
    }
  }

  let currentPage;
  function go(restoreFocus=true) {
    search.value="";
    updateSearch();
    const key=location.hash.slice(1);
    const a=routes.get(key);
    const home = !a;
    const title = home ? "Community Wiki" : a.title + (a.game ? " | "+a.game.title : "");
    document.title=title+" | Potential Millionaires";
    main.classList.toggle("inside",!home);
    content.className=home ? "" : (a.game || a).theme;
    content.replaceChildren();
    if (home) {
      if (key && key!=="main") content.append(el("p","empty","That entry is unavailable. Choose a guide below."));
      landing();
    } else {
      content.append(crumb(a));
      if (a===planetGuide) catalog();
      else if (a.guides) directory(a);
      else reading(a);
    }
    const previous = currentPage;
    currentPage = a;
    if (restoreFocus && a===planetGuide && previous?.family) {
      const row = content.querySelector('.world[href="#'+previous.route+'"]');
      if (row) {
        row.focus({preventScroll:true});
        row.scrollIntoView({block:"center",behavior:"instant"});
        return;
      }
    }
    if (restoreFocus) {
      content.focus({preventScroll:true});
      window.scrollTo({top:0,behavior:"instant"});
    }
  }
  function clearSearch() {
    search.value="";
    updateSearch();
    search.focus();
  }
  async function fetchJSON(url) {
    const r=await fetch(url);
    if (!r.ok) throw new Error("Cannot load "+url);
    return r.json();
  }
  async function init() {
    const [guides,worlds]=await Promise.all([fetchJSON("wiki-guides.json?v=community-1"),fetchJSON("wiki-planets.json?v=roll-floor-025")]);
    loadTopics(guides,worlds);
    go(false);
    window.addEventListener("hashchange",()=>{ if (location.hash!=="#main") go(); });
    document.querySelector(".skip-link").onclick=e=>{
      e.preventDefault();
      (results.hidden ? content : results).focus();
    };
    results.tabIndex=-1;
    search.addEventListener("input", updateSearch);
    reset.addEventListener("click",clearSearch);
    form.onsubmit=e=>{ e.preventDefault(); results.querySelector("a")?.click(); };
    results.addEventListener("click",e=>{
      const a=e.target.closest("a");
      if (a && a.hash===location.hash && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        go();
      }
    });
    document.addEventListener("keydown",e=>{
      if (e.ctrlKey||e.altKey||e.metaKey) return;
      if (e.key==="/" && !e.target.matches("input,textarea,select,[contenteditable]")) {
        e.preventDefault();
        search.focus();
        search.select();
      } else if (e.key==="Escape" && !results.hidden) {
        e.preventDefault();
        clearSearch();
      } else if (e.key==="ArrowDown" && e.target===search && !results.hidden) {
        e.preventDefault();
        results.querySelector("a")?.focus();
      } else if (results.contains(e.target) && ["ArrowUp","ArrowDown"].includes(e.key)) {
        e.preventDefault();
        if (e.key==="ArrowDown") e.target.nextElementSibling?.focus();
        else (e.target.previousElementSibling?.closest("a") || search).focus();
      }
    });
  }
  init().catch(error=>{
    console.error(error);
    form.hidden=true;
    const retry=el("button","clear","Reload wiki");
    retry.onclick=()=>location.reload();
    content.replaceChildren(el("p","empty","The wiki couldn’t load. Check your connection and try again."),retry);
  });
})();
