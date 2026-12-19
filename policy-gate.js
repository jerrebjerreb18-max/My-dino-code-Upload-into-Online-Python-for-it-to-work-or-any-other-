(() => {
  const version = "2026-12-16";
  const key = "pm_site_policy_version";
  const readable = new Set([
    "/policies.html", "/terms.html", "/privacy.html", "/cookies.html",
    "/acceptable-use.html", "/community-guidelines.html",
  ]);
  const destinations = new Set([
    "/", "/index.html", "/cindro.html", "/cindro-dashboard.html", "/news.html", "/dashboards.html", "/dashboard.html",
    "/support.html", "/staff.html", "/plans.html", "/drawcoaster.html", "/wiki.html",
  ]);

  function accepted() {
    try { if (localStorage.getItem(key) === version) return true; } catch {}
    try { return sessionStorage.getItem(key) === version; } catch { return false; }
  }

  function siteDestination(value) {
    const url = new URL("/", location.origin);
    try {
      const target = new URL(value || "/", location.origin);
      if (target.origin !== url.origin || !destinations.has(target.pathname)) return url.pathname;
      url.pathname = target.pathname;
      const workspace = target.searchParams.get("workspace");
      if (url.pathname === "/dashboard.html" && ["bot", "erlc"].includes(workspace)) {
        url.searchParams.set("workspace", workspace);
      }
      if (/^#[a-z][a-z0-9-]{0,40}$/i.test(target.hash)) url.hash = target.hash;
    } catch {}
    return url.pathname + url.search + url.hash;
  }

  function enforce() {
    const agreed = accepted();
    document.documentElement.dataset.pmPolicy = agreed ? "accepted" : "required";
    if (!agreed && !readable.has(location.pathname)) {
      const next = siteDestination(location.href);
      location.replace("/policies.html?next=" + encodeURIComponent(next));
    }
  }

  window.PM_POLICY = Object.freeze({ version, accepted });
  enforce();
  window.addEventListener("pageshow", enforce);
  window.addEventListener("storage", event => { if (!event.key || event.key === key) enforce(); });
  document.addEventListener("DOMContentLoaded", () => {
    const requestedPage = new URLSearchParams(location.search).get("next");
    const next = siteDestination(requestedPage);
    if (requestedPage && readable.has(location.pathname)) {
      for (const link of document.querySelectorAll("a[href]")) {
        const target = new URL(link.href, location.origin);
        if (target.origin === location.origin && readable.has(target.pathname)) {
          target.searchParams.set("next", next);
          link.href = target.pathname + target.search + target.hash;
        }
      }
    }
    const form = document.getElementById("policy-acceptance");
    if (!form) return;
    const status = document.getElementById("policy-acceptance-status");
    const alreadyAccepted = document.getElementById("policy-accepted");
    form.hidden = accepted();
    alreadyAccepted.hidden = !form.hidden;
    alreadyAccepted.querySelector("a").href = next;
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      try { localStorage.setItem(key, version); } catch {
        try { sessionStorage.setItem(key, version); } catch {}
      }
      if (!accepted()) {
        status.textContent = "Allow this site to save browser storage, then try again.";
        return;
      }
      location.replace(next);
    });
  });
})();
