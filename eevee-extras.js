/* Eevee extras: voice, read-aloud, in-chat find, model picker, slash prompts,
   export, keyboard shortcuts, PWA. Loaded after the main script in index.html. */
(() => {
  /* ---------- extra icons + styles ---------- */
  Object.assign(ICON, {
    mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
    speaker: '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    chevup: '<path d="m18 15-6-6-6 6"/>',
    chevdown: '<path d="m6 9 6 6 6-6"/>'
  });
  const style = document.createElement("style");
  style.textContent = `
    .icon-btn.rec { background: rgba(255,90,90,.18); color: #ff8a8a; animation: recpulse 1.2s infinite; }
    @keyframes recpulse { 50% { box-shadow: 0 0 0 6px rgba(255,90,90,.12); } }
    .act.speak.on { color: var(--g-300); }
    .model-sel {
      background: var(--g-900); color: var(--ink); border: 1px solid rgba(126,226,168,.2);
      border-radius: 999px; padding: 5px 10px; font: inherit; font-size: .82rem; outline: 0; cursor: pointer; flex: none;
    }
    .findbar { display: flex; align-items: center; gap: 6px; padding: 6px 14px; border-bottom: 1px solid var(--line); background: var(--side); flex: none; }
    .findbar[hidden] { display: none; }
    .findbar input {
      flex: 1; min-width: 0; background: var(--g-900); border: 1px solid rgba(126,226,168,.2); border-radius: 10px;
      padding: 7px 12px; color: var(--ink); font: inherit; font-size: .92rem; outline: 0;
    }
    .findbar input:focus { border-color: var(--g-400); }
    .findbar .cnt { font-size: .8rem; color: var(--muted); min-width: 44px; text-align: center; }
    mark.hit { background: rgba(255,214,90,.35); color: inherit; border-radius: 3px; padding: 0 1px; }
    mark.hit.cur { background: #ffd65a; color: #1a1400; }
    .slashmenu { max-width: 780px; margin: 0 auto 8px; background: var(--menu-bg); border: 1px solid var(--menu-bd); border-radius: 14px; padding: 6px; max-height: 220px; overflow-y: auto; }
    .slashmenu[hidden] { display: none; }
    .slashmenu button { display: block; width: 100%; text-align: left; border: 0; background: transparent; padding: 8px 10px; border-radius: 9px; cursor: pointer; font-size: .9rem; }
    .slashmenu button b { color: var(--g-300); margin-right: 8px; }
    .slashmenu button span { color: var(--muted); }
    .slashmenu button.sel, .slashmenu button:hover { background: rgba(63,191,127,.16); }
  `;
  document.head.appendChild(style);
  const mkBtn = (cls, icon, title) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = cls; b.title = title; b.innerHTML = ic(icon);
    return b;
  };

  /* ---------- 1. voice input ---------- */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR) {
    const mic = mkBtn("icon-btn attach", "mic", "Voice input");
    let rec = null, base = "";
    mic.onclick = () => {
      if (rec) { rec.stop(); return; }
      rec = new SR();
      rec.interimResults = true; rec.continuous = true; rec.lang = navigator.language || "en-US";
      base = input.value ? input.value.trimEnd() + " " : "";
      rec.onresult = e => {
        let t = "";
        for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
        input.value = (base + t).slice(0, 2000);
        input.dispatchEvent(new Event("input"));
      };
      const done = () => { rec = null; mic.classList.remove("rec"); };
      rec.onend = done; rec.onerror = done;
      try { rec.start(); mic.classList.add("rec"); } catch { done(); }
    };
    form.insertBefore(mic, sendBtn);
  }

  /* ---------- 1b. read aloud ---------- */
  const plain = s => s
    .replace(/```[\s\S]*?```/g, " code block. ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_#>|~]/g, "");
  if ("speechSynthesis" in window) {
    new MutationObserver(() => {
      thread.querySelectorAll(".msg.bot .actions").forEach(a => {
        if (a.querySelector(".speak")) return;
        const copy = a.querySelector('[data-act="copy"]');
        if (!copy) return;
        const b = mkBtn("act speak", "speaker", "Read aloud");
        b.dataset.act = "speak";
        copy.after(b);
      });
    }).observe(thread, { childList: true, subtree: true });
    thread.addEventListener("click", e => {
      const b = e.target.closest(".speak");
      if (!b) return;
      const was = b.classList.contains("on");
      speechSynthesis.cancel();
      thread.querySelectorAll(".speak.on").forEach(x => x.classList.remove("on"));
      if (was) return;
      const c = current(), m = c && c.messages[+b.closest(".msg").dataset.i];
      if (!m) return;
      const u = new SpeechSynthesisUtterance(plain(m.content));
      u.onend = u.onerror = () => b.classList.remove("on");
      b.classList.add("on");
      speechSynthesis.speak(u);
    });
  }

  /* ---------- 2. in-chat find ---------- */
  const top = document.querySelector(".topbar");
  const status = top.querySelector(".status");
  const findBtn = mkBtn("icon-btn", "search", "Find in chat (Alt+F)");
  const shareBtn = mkBtn("icon-btn", "download", "Export chat as Markdown");
  const bar = document.createElement("div");
  bar.className = "findbar"; bar.hidden = true;
  bar.innerHTML = `<input type="search" placeholder="Find in this chat" autocomplete="off"><span class="cnt"></span>
    <button type="button" class="icon-btn" data-f="prev" title="Previous">${ic("chevup")}</button>
    <button type="button" class="icon-btn" data-f="next" title="Next">${ic("chevdown")}</button>
    <button type="button" class="icon-btn" data-f="close" title="Close">${ic("x")}</button>`;
  top.after(bar);
  const fIn = bar.querySelector("input"), cnt = bar.querySelector(".cnt");
  let hits = [], idx = -1;

  function clearMarks() {
    thread.querySelectorAll("mark.hit").forEach(m => {
      const p = m.parentNode;
      p.replaceChild(document.createTextNode(m.textContent), m);
      p.normalize();
    });
    hits = []; idx = -1;
  }
  function showHit() {
    hits.forEach(h => h.classList.remove("cur"));
    if (idx < 0) { cnt.textContent = fIn.value.trim() ? "0" : ""; return; }
    const h = hits[idx];
    h.classList.add("cur");
    h.scrollIntoView({ block: "center", behavior: "smooth" });
    cnt.textContent = `${idx + 1}/${hits.length}`;
  }
  function runFind() {
    clearMarks();
    const q = fIn.value.trim().toLowerCase();
    if (!q) { showHit(); return; }
    thread.querySelectorAll(".bubble").forEach(b => {
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT), nodes = [];
      while (w.nextNode()) nodes.push(w.currentNode);
      nodes.forEach(n => {
        const t = n.nodeValue, l = t.toLowerCase();
        let i = l.indexOf(q);
        if (i < 0) return;
        const f = document.createDocumentFragment();
        let last = 0;
        while (i >= 0) {
          f.append(t.slice(last, i));
          const m = document.createElement("mark");
          m.className = "hit"; m.textContent = t.slice(i, i + q.length);
          f.append(m); hits.push(m);
          last = i + q.length; i = l.indexOf(q, last);
        }
        f.append(t.slice(last));
        n.parentNode.replaceChild(f, n);
      });
    });
    idx = hits.length ? 0 : -1;
    showHit();
  }
  const step = d => { if (hits.length) { idx = (idx + d + hits.length) % hits.length; showHit(); } };
  function openFind() { bar.hidden = false; fIn.focus(); fIn.select(); }
  function closeFind() { clearMarks(); fIn.value = ""; cnt.textContent = ""; bar.hidden = true; }
  findBtn.onclick = () => (bar.hidden ? openFind() : closeFind());
  fIn.addEventListener("input", runFind);
  fIn.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
    else if (e.key === "Escape") closeFind();
  });
  bar.addEventListener("click", e => {
    const b = e.target.closest("[data-f]");
    if (!b) return;
    if (b.dataset.f === "close") closeFind();
    else step(b.dataset.f === "next" ? 1 : -1);
  });

  /* ---------- 5. export as Markdown ---------- */
  function exportMd() {
    const c = current();
    if (!c || !c.messages.length) { alert("Nothing to export yet."); return; }
    const md = `# ${c.title}\n\n` + c.messages.map(m => {
      const n = (m.images && m.images.length) || m.imgCount || 0;
      return `**${m.role === "user" ? "You" : "Eevee"}:**${n ? ` _(${n} image${n > 1 ? "s" : ""} attached)_` : ""}\n\n${m.content}`;
    }).join("\n\n---\n\n") + "\n";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([md], { type: "text/markdown" }));
    a.download = (c.title.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "chat") + ".md";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  shareBtn.onclick = exportMd;

  /* ---------- 3. per-chat model picker ---------- */
  const MODELS = [["fast", "Fast"], ["smart", "Smart"], ["vision", "Vision"]];
  const MKEY = "eevee_model";
  let newModel = "fast";
  try { newModel = localStorage.getItem(MKEY) || "fast"; } catch {}
  const sel = document.createElement("select");
  sel.className = "model-sel"; sel.title = "Model for this chat";
  sel.innerHTML = MODELS.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
  sel.onchange = () => {
    const c = current();
    if (c) { c.model = sel.value; save(); }
    newModel = sel.value;
    try { localStorage.setItem(MKEY, newModel); } catch {}
  };
  top.insertBefore(sel, status);
  top.insertBefore(findBtn, status);
  top.insertBefore(shareBtn, status);
  const syncModel = () => { const c = current(); sel.value = (c && c.model) || newModel; };

  // attach the chat's model to every request that goes to the Worker
  const _fetch = window.fetch.bind(window);
  window.fetch = (u, o = {}) => {
    try {
      if (WORKER_URL && String(u).startsWith(WORKER_URL) && o.body && !/\/(auth|sync)(\/|$)/.test(String(u))) {
        const c = current();
        if (c && !c.model) { c.model = newModel; save(); }
        const b = JSON.parse(o.body);
        b.model = (c && c.model) || newModel;
        o = { ...o, body: JSON.stringify(b) };
      }
    } catch {}
    return _fetch(u, o);
  };

  // keep UI in sync when the chat view re-renders
  const _render = window.renderThread;
  window.renderThread = function () {
    _render();
    syncModel();
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    if (!bar.hidden) runFind();
  };
  syncModel();

  /* ---------- 4. prompt library (slash commands) ---------- */
  const PKEY = "eevee_prompts";
  const DEFAULTS = {
    explain: "Explain this clearly, step by step, with a simple example:\n",
    summarize: "Summarize the following in a few bullet points:\n",
    eli5: "Explain like I'm five:\n",
    fix: "Find and fix the bugs in this code, and explain what was wrong:\n",
    proofread: "Proofread this and fix grammar and clarity, keeping my voice:\n",
    translate: "Translate this into English (or tell me the target language you'd prefer):\n"
  };
  const readCustom = () => {
    let raw = ""; try { raw = localStorage.getItem(PKEY) || ""; } catch {}
    const o = {};
    raw.split("\n").forEach(l => {
      const i = l.indexOf(":");
      if (i > 0) {
        const k = l.slice(0, i).trim().toLowerCase().replace(/[^\w-]/g, "");
        if (k) o[k] = l.slice(i + 1).trim().replace(/\\n/g, "\n") + " ";
      }
    });
    return o;
  };
  const prompts = () => ({ ...DEFAULTS, ...readCustom() });

  const menuEl = document.createElement("div");
  menuEl.className = "slashmenu"; menuEl.hidden = true;
  document.querySelector(".composer").prepend(menuEl);
  let items = [], pick = 0;

  function renderSlash() {
    const m = input.value.match(/^\/([\w-]*)$/);
    if (!m) { menuEl.hidden = true; items = []; return; }
    const all = prompts();
    items = Object.keys(all).filter(k => k.startsWith(m[1].toLowerCase())).slice(0, 8);
    if (!items.length) { menuEl.hidden = true; return; }
    pick = Math.min(pick, items.length - 1);
    menuEl.innerHTML = items.map((k, i) =>
      `<button type="button" data-k="${esc(k)}" class="${i === pick ? "sel" : ""}"><b>/${esc(k)}</b><span>${esc(all[k].trim().slice(0, 60))}</span></button>`).join("");
    menuEl.hidden = false;
  }
  function applySlash(k) {
    input.value = prompts()[k] || "";
    menuEl.hidden = true; items = [];
    input.dispatchEvent(new Event("input"));
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
  input.addEventListener("input", () => { pick = 0; renderSlash(); });
  input.addEventListener("keydown", e => {
    if (menuEl.hidden || !items.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault(); e.stopImmediatePropagation();
      pick = (pick + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      renderSlash();
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault(); e.stopImmediatePropagation();
      applySlash(items[pick]);
    } else if (e.key === "Escape") {
      menuEl.hidden = true;
    }
  }, true);
  menuEl.addEventListener("mousedown", e => {
    const b = e.target.closest("[data-k]");
    if (b) { e.preventDefault(); applySlash(b.dataset.k); }
  });

  // edit your own prompts in Settings
  const dataField = $("exportBtn").closest(".field");
  const pf = document.createElement("div");
  pf.className = "field";
  pf.innerHTML = `<label>Saved prompts</label>
    <textarea class="instr" id="pLib" maxlength="3000" placeholder="One per line, as name: prompt text&#10;e.g. standup: Turn these notes into a short standup update:"></textarea>
    <div class="proj-hint">Type / in the message box to use them. Built-ins: ${Object.keys(DEFAULTS).map(k => "/" + k).join(", ")}. Yours override built-ins with the same name.</div>`;
  dataField.before(pf);
  const pLib = pf.querySelector("#pLib");
  try { pLib.value = localStorage.getItem(PKEY) || ""; } catch {}
  pLib.addEventListener("input", () => { try { localStorage.setItem(PKEY, pLib.value); } catch {} });

  /* ---------- 7. keyboard shortcuts ---------- */
  document.addEventListener("keydown", e => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const map = {
        KeyN: () => newChat(),
        KeyB: () => setSide(shell.classList.contains("closed")),
        KeyL: () => input.focus(),
        KeyF: () => openFind(),
        KeyE: () => exportMd()
      };
      if (map[e.code]) { e.preventDefault(); map[e.code](); }
    } else if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey) {
      e.preventDefault(); input.focus();
    }
  });
  input.title = "Enter to send, Shift+Enter for a new line, / for saved prompts";

  /* ---------- 6. PWA ---------- */
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
})();