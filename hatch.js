(() => {
  if (!window.PM_POLICY?.accepted()) return;

  const date = document.getElementById("hap-date");
  const launch = Date.parse(date.dateTime);
  const countdown = document.getElementById("hap-countdown");
  const days = document.getElementById("hap-days");
  const hours = document.getElementById("hap-hours");
  const minutes = document.getElementById("hap-minutes");
  const seconds = document.getElementById("hap-seconds");
  const action = document.getElementById("hap-action");
  const pad = value => String(value).padStart(2, "0");
  let timer;

  function tick() {
    clearTimeout(timer);
    const remaining = launch - Date.now();
    if (remaining <= 0) {
      countdown.hidden = true;
      date.hidden = true;
      date.previousElementSibling.hidden = true;
      action.textContent = "Play on Roblox";
      return;
    }
    const total = Math.ceil(remaining / 1000);
    days.hidden = total < 86400;
    days.firstElementChild.textContent = pad(Math.floor(total / 86400));
    hours.textContent = pad(Math.floor(total / 3600) % 24);
    minutes.textContent = pad(Math.floor(total / 60) % 60);
    seconds.textContent = pad(total % 60);
    countdown.hidden = false;
    timer = setTimeout(tick, remaining % 1000 || 1000);
  }

  const clip = document.getElementById("hap-video");
  const film = clip.closest("figure");
  const toggle = document.getElementById("hap-toggle");
  const full = document.getElementById("hap-full");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let wantsPlay = !reduced.matches && !navigator.connection?.saveData;
  let visible = true;
  let failed = false;

  function describe(button, text) {
    button.setAttribute("aria-label", text);
    button.title = text;
  }

  function showState() {
    toggle.classList.toggle("playing", !clip.paused);
    describe(toggle, clip.paused ? "Play video" : "Pause video");
  }

  function updatePlayback() {
    if (failed || !wantsPlay || document.hidden || !visible) {
      clip.pause();
      return;
    }
    if (!clip.hasAttribute("src")) clip.src = clip.dataset.src;
    if (clip.paused) clip.play().catch(showState);
  }

  const shot = document.getElementById("hap-shot");
  const shots = ["The gate", "Sector 6", "The Singularity"];
  clip.addEventListener("timeupdate", () => {
    const index = Math.min(2, Math.floor(clip.currentTime / 4));
    if (shot.dataset.index === String(index)) return;
    shot.dataset.index = String(index);
    shot.textContent = "0" + (index + 1) + " / 03   ·   " + shots[index];
    shot.hidden = false;
  });
  clip.muted = true;
  clip.addEventListener("play", showState);
  clip.addEventListener("pause", showState);
  clip.addEventListener("error", () => {
    failed = true;
    shot.hidden = clip.hidden = toggle.hidden = full.hidden = true;
    if (document.fullscreenElement === film) document.exitFullscreen().catch(() => {});
  });
  toggle.hidden = false;
  toggle.addEventListener("click", () => {
    wantsPlay = clip.paused;
    updatePlayback();
  });

  if ((document.fullscreenEnabled && film.requestFullscreen) || clip.webkitEnterFullscreen) {
    full.hidden = false;
    full.addEventListener("click", async () => {
      try {
        if (document.fullscreenElement === film) {
          await document.exitFullscreen();
          return;
        }
        wantsPlay = true;
        updatePlayback();
        if (document.fullscreenEnabled && film.requestFullscreen) await film.requestFullscreen();
        else clip.webkitEnterFullscreen();
      } catch {
        // Embedded browsers can allow inline playback only.
        full.hidden = true;
      }
    });
    document.addEventListener("fullscreenchange", () => {
      describe(full, document.fullscreenElement === film ? "Exit full screen" : "Watch full screen");
    });
  }

  reduced.addEventListener("change", event => {
    if (event.matches) {
      wantsPlay = false;
      updatePlayback();
    }
  });
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      updatePlayback();
    });
    observer.observe(film);
  }
  function resume() {
    if (document.hidden) clearTimeout(timer);
    else tick();
    updatePlayback();
  }
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("pageshow", resume);
  resume();
})();
