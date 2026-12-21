import {readFileSync,writeFileSync} from "node:fs"
// Keep one copy of form IDs, permission-dependent actions and OAuth controls.
const template=readFileSync("dashboard.html","utf8")
const logo=readFileSync("cindro.html","utf8").match(/<svg\b[\s\S]*?<\/svg>/)?.[0]
if(!logo || !template.includes('class="pm-site-header"')) throw Error("Missing Cindro dashboard template")
const page=template
 .replace(/connect-src 'self' https:\/\/([^ ;]+)/,(match,host)=>match+" wss://"+host)
 .replace(/<title>.*?<\/title>/,"<title>Cindro | ER:LC dashboard</title>")
 .replace('class="pm-dashboard"','class="pm-dashboard cindro-desk"')
 .replace(/<header class="pm-site-header">[\s\S]*?<\/header>/,`<header class="cindro-bar">
 <a href="cindro.html" class="cindro-brand">${logo}Cindro <span>ER:LC</span></a>
 <nav aria-label="Cindro"><a class="cd-info" href="support.html">Contact</a><a class="cd-info" href="policies.html">Policies</a></nav>
 </header>`)
 .replace(/<div class="dashboard-switch"[^>]*>[\s\S]*?<\/div>/,'<div class="dashboard-switch" hidden></div>')
 .replaceAll("Discord Bot Dashboard","Cindro | ER:LC")
 .replace("Sign in with your Discord account to view the dashboard. Moderator access requires a valid invite code and owner approval.","Sign in with Discord to open your dashboards or request access to a server.")
 .replace("Verify to continue","Welcome back")
 .replace("Sign in to continue","Open your dashboard")
 .replace("DISCORD STAFF ACCESS","SERVER ACCESS")
 .replace("ER:LC overview","Server overview")
 .replace("Cindro · ER:LC","Workspace")
 .replace('id="userAvatar">PM','id="userAvatar">C')
 .replace('<section id="siteEntryGate"', '<link rel="stylesheet" href="cindro-dashboard.css?v=hr-1">\n<section id="siteEntryGate"')
if(!page.includes('cindro-dashboard.css') || page.includes('class="pm-site-header"'))throw Error("Cindro page missing branding")
writeFileSync("cindro-dashboard.html",page)
