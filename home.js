(() => {
  if (!window.PM_POLICY?.accepted()) return;

  const scene = document.getElementById("coaster-scene");
  const frame = document.getElementById("coaster-frame");
  const clip = document.getElementById("coaster-video");
  const caption = document.getElementById("coaster-caption");
  const play = document.getElementById("coaster-play");
  const picker = document.getElementById("coaster-scenes");
  const scenes = {
    draw: ["assets/drawcoaster-home-draw.webp", "A curved red track sketched in the blue track editor.", "Sketch your route in the track editor"],
    test: ["assets/drawcoaster-obstacles.webp", "A cart approaching a glowing obstacle on a pink coaster track.", "Try obstacles and boosts in Sandbox"],
    ride: [frame.getAttribute("src"), frame.alt, caption.textContent],
  };
  let selected = "ride";
  let playRequest = 0;

  function choose(name) {
    if (selected === name) return;
    selected = name;
    playRequest++;
    clip.pause();
    clip.hidden = true;
    play.disabled = false;
    play.textContent = "Play ride clip";
    [frame.src, frame.alt, caption.textContent] = scenes[name];
    play.hidden = name !== "ride";
    scene.classList.toggle("has-video", name === "ride");
    for (const button of picker.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.scene === name));
    }
  }

  picker.addEventListener("click", event => {
    const button = event.target.closest("button[data-scene]");
    if (button && Object.hasOwn(scenes, button.dataset.scene)) choose(button.dataset.scene);
  });

  play.addEventListener("click", async () => {
    if (!clip.paused) {
      clip.pause();
      play.textContent = "Resume ride clip";
      return;
    }
    const request = ++playRequest;
    play.disabled = true;
    if (!clip.getAttribute("src")) clip.src = clip.dataset.src;
    try {
      await clip.play();
      if (request !== playRequest) return;
      clip.hidden = false;
      caption.textContent = scenes.ride[2];
      play.textContent = "Pause ride clip";
    } catch {
      if (request === playRequest) {
        clip.hidden = true;
        clip.removeAttribute("src");
        caption.textContent = "The ride clip could not play. Try again.";
        play.textContent = "Play ride clip";
      }
    } finally {
      if (request === playRequest) play.disabled = false;
    }
  });

  picker.hidden = false;
  play.hidden = false;
  scene.classList.add("has-video");
})();
