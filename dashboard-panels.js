(() => {
  "use strict";
  // Stable keys preserve the built-in report, partnership and appeal workflows.
  const routes = {
    support: ["🎫", "Support", "Get help with the server, bot, or website."],
    bug: ["🐛", "Game bug", "Tell us what went wrong in a game."],
    report: ["🚩", "Report a User / Issue", "Send an issue or player report privately."],
    appeal: ["⚖️", "Appeal", "Ask staff to review a moderation decision."],
    partnership: ["🤝", "Partnership", "Talk to the team about a partnership."],
  };
  const extras = ["extra1", "extra2", "extra3", "extra4", "extra5"];
  const node = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  };
  function action(text, handler) {
    const el = node("button", "btn small", text);
    el.type = "button";
    el.addEventListener("click", handler);
    return el;
  }

  window.createDeskPanels = function(root, saved, guild, server, initialTab = "verify") {
    const wi = guild === "1577055441702232146";
    const defaults = {
      verify: {
        title: wi ? "Welcome to Wisconsin" : "Verify to join",
        body: wi ? "Press {button} and complete the private challenge to unlock the server. Keep chats respectful and follow the roleplay rules. Open a ticket if you need help."
          : "Please read {rules}, respect other members, and avoid spam, scams, or harassment. Press {button} to complete the private image challenge.",
        color: wi ? "#26bca6" : "#22877c", button: "Verify", success: "Verified. Welcome to the server!"
      },
      support: {
        title: "Contact support", body: "Pick a topic below to get started. Your ticket is private.",
        color: "#c7f56f", placeholder: "Choose a support topic", welcome: "",
        reason: "Why are you opening this ticket?", details: "What happened?", evidence: "Relevant links or steps you tried"
      }
    };
    root.replaceChildren();
    root.className = "card form-card desk-panels";
    const head = node("div", "desk-head");
    head.append(node("h2", "", "Member messages"));
    const switcher = node("div", "desk-switch");
    head.append(switcher);
    root.append(head, node("p", "desk-help", "Only the server owner and Discord administrators can edit these messages here. Saving updates existing panels in place. Use /setup community in Discord for initial placement."));
    const pages = {};
    let changed = false;
    function open(which) {
      for (const [kind, page] of Object.entries(pages)) {
        page.section.hidden = kind !== which;
        page.toggle.setAttribute("aria-pressed", String(kind === which));
      }
    }
    function makePage(kind, name) {
      const verify = kind === "verify";
      const base = defaults[kind], values = saved[kind] || {};
      const toggle = action(name, () => open(kind));
      switcher.append(toggle);
      const section = node("section", "desk-layout"), editor = node("div", "desk-editor");
      section.setAttribute("aria-label", name);
      const preview = node("aside", "desk-preview");
      section.append(editor, preview);
      root.append(section);
      const inputs = {}, rows = new Map();
      function field(box, title, id, limit, value, placeholder, type = "text") {
        const container = node("div", "field");
        const label = node("label", "", title);
        const input = node(type === "textarea" ? "textarea" : "input");
        if (type !== "textarea") input.type = type;
        input.id = label.htmlFor = "desk-" + kind + "-" + id;
        input.maxLength = limit;
        input.autocomplete = "off";
        input.placeholder = placeholder;
        input.value = value || "";
        container.append(label, input);
        box.append(container);
        return input;
      }
      function control(box, title, key, limit, type) {
        const fallback = base[key];
        inputs[key] = field(box, title, key, limit, values[key] || (key === "color" ? fallback : ""),
          key === "body" ? fallback.replace("{button}", "Verify") : fallback, type);
      }
      const top = node("div", "desk-title");
      editor.append(top);
      control(top, "Panel title", "title", 100);
      control(top, "Accent", "color", 7, "color");
      control(editor, "Panel message", "body", 1800, "textarea");
      editor.append(node("small", "hint", "Use {server} for the server name and {rules} for the rules channel. Leave fields blank for defaults."));
      if (verify) {
        control(editor, "Button label", "button", 80);
        control(editor, "Private message after verification", "success", 550, "textarea");
        editor.append(node("small", "hint", "Use {user} to mention the verified member. Verification roles and the image challenge stay unchanged."));
      } else {
        control(editor, "Dropdown prompt", "placeholder", 100);
        control(editor, "Welcome inside a new ticket", "welcome", 700, "textarea");
        inputs.welcome.placeholder = "Thanks, {user}. Our team will review your {topic} ticket shortly.";
        editor.append(node("small", "hint", "Use {user} and {topic} in the welcome. Leave it blank for no greeting."));
      }
      const read = key => inputs[key].value.trim() || base[key];
      const topicBox = node("details", "desk-details");
      const list = node("div", "desk-rows");
      const add = action("+ Add topic", () => {
        const key = extras.find(key => !rows.has(key));
        if (key) {
          addTopic(key, {});
          rows.get(key).label.focus();
          update();
        }
      });
      function addTopic(key, override) {
        const standard = routes[key];
        const group = node("fieldset", "desk-topic");
        group.append(node("legend", "", standard ? standard[0] + " " + standard[1] : "💬 Custom support"));
        const box = node("div", "desk-pair");
        const label = field(box, "Name", key+"-name", 80, override.label, standard?.[1] || "Topic name");
        const description = field(box, "Description", key+"-description", 100, override.description,
          standard?.[2] || "Open a private support ticket.");
        group.append(box);
        let visible;
        if (standard && key !== "support") {
          const line = node("label", "check-label");
          visible = node("input");
          visible.type = "checkbox";
          visible.checked = !override.hidden;
          line.append(visible, "Show in dropdown");
          group.append(line);
        } else if (!standard) {
          group.append(action("Remove topic", () => {
            group.remove();
            rows.delete(key);
            update();
            add.focus();
          }));
        }
        rows.set(key, { label, description, visible, group });
        list.append(group);
      }
      if (!verify) {
        topicBox.append(node("summary", "", "Ticket topics"), node("p", "hint", "Renaming a topic keeps its original workflow. Add up to five extra topics for standard private support."), list, add);
        for (const key of [...Object.keys(routes), ...extras]) {
          if (routes[key] || values.topics?.[key]) addTopic(key, values.topics?.[key] || {});
        }
        const questions = node("details", "desk-details");
        questions.append(node("summary", "", "Ticket questions"),
          node("p", "hint", "These prompts apply to the standard ticket form, including /ticket. Reports keep their own intake. Never ask for passwords or login codes."));
        control(questions, "First question · required", "reason", 45);
        control(questions, "Details · required", "details", 45);
        control(questions, "Evidence · optional", "evidence", 45);
        editor.append(topicBox, questions);
      }
      const reset = action("Restore " + name.toLowerCase() + " defaults", () => {
        for (const [key, input] of Object.entries(inputs)) input.value = key === "color" ? base.color : "";
        for (const [key, row] of rows) {
          if (!routes[key]) {
            row.group.remove();
            rows.delete(key);
          } else {
            row.label.value = row.description.value = "";
            if (row.visible) row.visible.checked = true;
          }
        }
        update();
      });
      editor.append(reset);
      const sample = node("div","desk-sample"), title = node("strong"), body = node("div","desk-body");
      const note = node("div","desk-note");
      sample.append(title, body, note);
      const choice = node(verify ? "span" : "select", verify ? "desk-verify" : "desk-menu");
      choice.setAttribute("aria-label", name + " preview");
      const privateText = node("div", "desk-body");
      preview.append(node("h3", "", "Discord preview"), sample, choice,
        node("small", "", verify ? "Only the verified member sees this" : "Inside the ticket"), privateText);
      const error = node("p", "desk-error");
      error.setAttribute("role", "alert");
      editor.append(error);
      function render() {
        const expand = (text, personal = false) => text.replace(/\{(server|rules|user|topic)\}/g, (s,key) => {
          if (key === "user" && personal) return "@Member";
          if (key === "topic" && personal && !verify) return choice.value || rows.get("support").label.value.trim() || "Support";
          return ({server, rules:"#rules"})[key] || s;
        });
        title.textContent = expand(read("title"));
        sample.style.borderLeftColor = read("color");
        body.textContent = expand(verify && !inputs.body.value.trim() ? base.body.replace("{button}", () => read("button")) : read("body"));
        if (verify) {
          note.textContent = inputs.body.value.trim() ? "Complete the private image challenge in Discord. Never share passwords or login codes." : "";
          choice.textContent = read("button");
          privateText.textContent = expand(read("success"), true);
        } else {
          const current = choice.value;
          choice.replaceChildren(new Option(read("placeholder"), ""));
          let defaultTopics = true;
          for (const key of [...Object.keys(routes), ...extras]) {
            const row = rows.get(key);
            if (!row) continue;
            const label = row.label.value.trim() || routes[key]?.[1];
            if (row.visible?.checked === false || row.label.value.trim() || row.description.value.trim()) defaultTopics = false;
            if (row.visible?.checked === false || !label) continue;
            choice.add(new Option((routes[key]?.[0] || "💬") + " " + label, label, false, current === label));
          }
          note.textContent = defaultTopics && !inputs.body.value.trim() ? "Questions and bugs\nTell us what happened and where you ran into trouble.\n\nReports and appeals\nStaff review reports and evidence privately." : "";
          privateText.textContent = expand(read("welcome"), true) || "The standard ticket details appear here.";
          add.disabled = extras.every(key => rows.has(key));
        }
      }
      function update() {
        changed = true;
        error.textContent = "";
        render();
      }
      choice.addEventListener("change", render);
      editor.addEventListener("input", update);
      function collect() {
        const data = {};
        for (const [key, input] of Object.entries(inputs)) {
          const value = input.value.trim();
          if (value && (key !== "color" || value !== base.color)) data[key] = value;
        }
        const topics = {}, names = new Set();
        for (const [key, row] of rows) {
          const copy = {};
          if (row.label.value.trim()) copy.label = row.label.value.trim();
          if (row.description.value.trim()) copy.description = row.description.value.trim();
          if (row.visible?.checked === false) copy.hidden = true;
          const name = (copy.label || routes[key]?.[1] || "").normalize("NFKC").toLowerCase();
          if (!name || (!copy.hidden && names.has(name))) {
            open(kind);
            topicBox.open = true;
            error.textContent = !name ? "Name or remove the empty topic." : "Use a different name for each visible topic.";
            row.label.focus();
            return null;
          }
          if (!copy.hidden) names.add(name);
          if (Object.keys(copy).length) topics[key] = copy;
        }
        if (Object.keys(topics).length) data.topics = topics;
        return data;
      }
      pages[kind] = {toggle, section, collect};
      render();
    }
    makePage("verify", "Verification");
    makePage("support", "Support");
    open(initialTab);
    return { guild, currentTab: () => pages.verify.section.hidden ? "support" : "verify", collect(body) {
      if (!changed) return true;
      const verify = pages.verify.collect(), support = pages.support.collect();
      if (!support) return false;
      body.panels = {verify, support};
      return true;
    }};
  };
})();
