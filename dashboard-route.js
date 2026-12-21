(() => {
  if(location.pathname!=="/dashboard.html")return;
  const mode=new URLSearchParams(location.search).get("workspace");
  const legacy=/^#(dashboard|overview|server|moderation|logs|staff-roles|bans|commands|sessions|connection)$/.test(location.hash);
  if(mode==="erlc" || (!mode && legacy)){
    window.redirectingToCindro=true;
    location.replace("cindro-dashboard.html"+location.hash);
  }
})();
