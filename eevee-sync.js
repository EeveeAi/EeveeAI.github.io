/* Eevee accounts + sync. Loaded after eevee-extras.js.
   Chats, projects and settings are stored in localStorage as before; when signed in they are also
   synced to the Worker (D1). Conflicts: last write wins per chat/project. Images are never synced. */
(() => {
  if (!WORKER_URL) return;
  const base = WORKER_URL.replace(/\/+$/, "");
  const AKEY = "eevee_auth", KKEY = "eevee_sync_known", CKEY = "eevee_sync_cursor";
  const CHUNK = 80;
  // true = the sign-in prompt cannot be skipped (client-side only; see the Worker for real enforcement)
  const REQUIRE_LOGIN = false;
  const SKIP_KEY = "eevee_gate_skip";

  /* ---------- helpers ---------- */
  const rd = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const wr = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const getAuth = () => rd(AKEY, null);
  const hash = s => {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  };

  // what is stored locally, as sync items (device-only view state like "active chat" is left out)
  function snapshot() {
    const p = persistable(), m = new Map();
    p.chats.forEach(c => m.set(c.id, { kind: "chat", data: c }));
    p.projects.forEach(x => m.set(x.id, { kind: "project", data: x }));
    m.set("settings", { kind: "settings", data: { theme: settings.theme, instructions: settings.instructions || "" } });
    return m;
  }
  const hOf = it => hash(JSON.stringify(it.data));

  /* ---------- styles + account UI (inside Settings) ---------- */
  const st = document.createElement("style");
  st.textContent = `
    .acct-in { display: block; width: 100%; margin-bottom: 8px; background: var(--g-900); color: var(--ink);
      border: 1px solid rgba(126,226,168,.18); border-radius: 12px; padding: 10px 14px; font: inherit; font-size: .95rem; outline: 0; }
    .acct-in:focus { border-color: var(--g-400); }
    .acct-in[hidden] { display: none; }
    #acct .row { margin-top: 4px; }
  `;
  document.head.appendChild(st);
  const box = document.createElement("div");
  box.className = "field"; box.id = "acct";
  $("themeSeg").closest(".field").before(box);

  const setMsg = (t, p = "a") => { const e = $(p + "Msg"); if (e) e.textContent = t || ""; };
  const setStat = t => { const e = $("syncStat"); if (e) e.textContent = t || ""; };
  let lastOk = 0;

  function renderAcct() {
    const a = getAuth();
    if (a) {
      box.innerHTML = `<label>Account</label>
        <div class="proj-hint" style="margin:0 0 10px 4px">Signed in as <b>${esc(a.username)}</b>. <span id="syncStat"></span></div>
        <div class="row"><button type="button" class="ebtn" id="syncNow">Sync now</button>
        <button type="button" class="ebtn danger" id="signOut">Sign out</button></div>`;
      if (lastOk) setStat("Synced " + new Date(lastOk).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) + ".");
    } else {
      box.innerHTML = `<label>Account (sync your chats across devices)</label>
        <input class="acct-in" id="aUser" placeholder="Username" autocomplete="username" maxlength="24" autocapitalize="none">
        <input class="acct-in" id="aPass" type="password" placeholder="Password (8+ characters)" autocomplete="current-password" maxlength="128">
        <input class="acct-in" id="aCode" placeholder="Invite code" maxlength="64" hidden>
        <div class="row"><button type="button" class="ebtn primary" id="aIn">Sign in</button>
        <button type="button" class="ebtn" id="aUp">Create account</button></div>
        <div class="proj-hint" id="aMsg">Without an account, chats stay in this browser only.</div>`;
    }
  }
  renderAcct();

  /* ---------- network ---------- */
  async function post(path, body, token) {
    const r = await fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: JSON.stringify(body)
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error || `Error ${r.status}`); e.status = r.status; e.data = d; throw e; }
    return d;
  }

  /* ---------- sync engine ---------- */
  const _save = window.save;
  let syncing = false, again = false, timer = 0;

  function applyIncoming(items) {
    const known = rd(KKEY, {});
    const local = snapshot();
    let touchedView = false, any = false, skipped = false;

    for (const it of items) {
      const k = known[it.id], cur = local.get(it.id);
      if (k && k.m === it.mtime) continue;                         // already have this version
      if (cur && (!k || k.h !== hOf(cur))) { skipped = true; continue; } // unsynced local edit wins; pushed next round

      if (it.kind === "settings") {
        if (it.deleted || !it.data) continue;
        if (["dark", "light", "system"].includes(it.data.theme)) settings.theme = it.data.theme;
        settings.instructions = String(it.data.instructions || "").slice(0, 2000);
        saveSettings(); applyTheme(); any = true;
      } else if (it.kind === "chat") {
        const i = state.chats.findIndex(c => c.id === it.id);
        if (it.deleted) {
          if (i >= 0) state.chats.splice(i, 1);
          if (state.active === it.id) { state.active = null; touchedView = true; }
        } else if (it.data) {
          if (i >= 0) state.chats[i] = it.data; else state.chats.push(it.data);
          if (state.active === it.id) touchedView = true;
        }
        any = true;
      } else if (it.kind === "project") {
        const i = state.projects.findIndex(p => p.id === it.id);
        if (it.deleted) {
          if (i >= 0) state.projects.splice(i, 1);
          state.chats.forEach(c => { if (c.projectId === it.id) delete c.projectId; });
          if (state.proj === it.id) { state.proj = null; touchedView = true; }
        } else if (it.data) {
          if (i >= 0) state.projects[i] = it.data; else state.projects.push(it.data);
          if (state.proj === it.id) touchedView = true;
        }
        any = true;
      }
      if (it.deleted) delete known[it.id]; else known[it.id] = { kind: it.kind, h: "", m: it.mtime };
    }

    if (any) {
      _save();
      const after = snapshot();
      for (const id in known) if (!known[id].h && after.has(id)) known[id].h = hOf(after.get(id));
      renderSidebar();
      if (touchedView) renderThread();
    }
    wr(KKEY, known);
    return skipped;
  }

  async function sync() {
    const auth = getAuth();
    if (!auth) return;
    if (syncing) { again = true; return; }
    if (busy) { schedule(3000); return; }              // never swap chats while a reply is streaming
    syncing = true; setStat("Syncing…");
    try {
      let known = rd(KKEY, {}), cursor = rd(CKEY, 0), now = Date.now();
      const snap = snapshot(), push = [];
      for (const [id, it] of snap) {
        const h = hOf(it), k = known[id];
        if (k && k.h === h) continue;
        push.push({ id, kind: it.kind, data: it.data, mtime: now, ...(id === "settings" && !k ? { soft: true } : {}) });
      }
      for (const id in known) if (!snap.has(id)) push.push({ id, kind: known[id].kind, deleted: true, mtime: now });

      const chunks = [];
      for (let i = 0; i < push.length; i += CHUNK) chunks.push(push.slice(i, i + CHUNK));
      if (!chunks.length) chunks.push([]);

      let needAgain = false;
      for (const ch of chunks) {
        let items = ch;
        for (;;) {
          if (busy) { schedule(3000); return; }
          const r = await post("/sync", { since: cursor, items }, auth.token);
          if (items.length) {
            known = rd(KKEY, {});
            for (const p of items) {
              if (p.deleted) delete known[p.id];
              else known[p.id] = { kind: p.kind, h: hash(JSON.stringify(p.data)), m: p.mtime };
            }
            wr(KKEY, known);
            items = [];
          }
          if (applyIncoming(r.items)) needAgain = true;
          cursor = r.cursor; wr(CKEY, cursor);
          if (!r.more) break;
        }
      }
      lastOk = Date.now();
      setStat("Synced just now.");
      if (needAgain) schedule(1500);
    } catch (e) {
      if (e.status === 401) {
        localStorage.removeItem(AKEY); renderAcct(); setMsg("Your session expired. Please sign in again."); showGate("Your session expired. Please sign in again.");
      } else {
        setStat("Sync failed: " + (e.message || "network error") + ". Will retry.");
        schedule(30000);
      }
    } finally {
      syncing = false;
      if (again) { again = false; schedule(500); }
    }
  }
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(sync, ms); }

  // sync soon after anything is saved
  window.save = function () { _save.apply(this, arguments); if (getAuth()) schedule(2500); };
  document.addEventListener("visibilitychange", () => { if (!document.hidden && getAuth()) schedule(300); });
  window.addEventListener("online", () => { if (getAuth()) schedule(300); });
  setInterval(() => { if (!document.hidden && getAuth()) sync(); }, 60000);

  /* ---------- sign in / out ---------- */
  async function signIn(path, p = "a") {
    const username = $(p + "User").value.trim(), password = $(p + "Pass").value, code = $(p + "Code").value.trim();
    if (!username || !password) { setMsg("Enter a username and password.", p); return; }
    setMsg("Working…", p);
    let d;
    try { d = await post(path, { username, password, code }); }
    catch (e) {
      if (e.data && e.data.needCode) $(p + "Code").hidden = false;
      setMsg(e.message || "Couldn't reach the server.", p);
      return;
    }
    // this device may hold chats from before the account existed
    if (state.chats.length || state.projects.length) {
      const keep = confirm(
        `This device has ${state.chats.length} chat(s). Add them to this account?\n\nOK = upload them.\nCancel = remove them from this device and load the account's chats instead.`);
      if (!keep) { state = { chats: [], projects: [], active: null, proj: null }; }
    }
    wr(AKEY, { token: d.token, username: d.username });
    localStorage.removeItem(KKEY); localStorage.removeItem(CKEY);
    closeGate();
    _save(); renderSidebar(); renderThread(); renderAcct();
    sync();
  }

  async function signOut() {
    const a = getAuth();
    if (!a || busy) return;
    if (!confirm(`Sign out of ${a.username}?`)) return;
    const wipe = confirm("Also remove this account's chats from this device?\n\nOK = remove them (recommended on shared devices).\nCancel = keep them here.");
    try { await post("/auth/logout", {}, a.token); } catch {}
    localStorage.removeItem(AKEY); localStorage.removeItem(KKEY); localStorage.removeItem(CKEY);
    if (wipe) state = { chats: [], projects: [], active: null, proj: null };
    _save(); renderSidebar(); renderThread(); renderAcct();
    sessionStorage.removeItem(SKIP_KEY); showGate();
  }

  box.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.id === "aIn") signIn("/auth/login");
    else if (b.id === "aUp") signIn("/auth/register");
    else if (b.id === "syncNow") sync();
    else if (b.id === "signOut") signOut();
  });
  box.addEventListener("keydown", e => { if (e.key === "Enter" && $("aIn")) { e.preventDefault(); signIn("/auth/login"); } });

  /* ---------- sign-in prompt for signed-out visitors ---------- */
  const gate = document.createElement("div");
  gate.className = "modal"; gate.id = "gate"; gate.hidden = true;
  gate.innerHTML = `<div class="modal-card" role="dialog" aria-label="Sign in">
    <div class="modal-head"><h3>Welcome to Eevee</h3></div>
    <div class="proj-hint" style="margin:0 0 14px 4px">Sign in to keep your chats and sync them across your devices.</div>
    <input class="acct-in" id="gUser" placeholder="Username" autocomplete="username" maxlength="24" autocapitalize="none">
    <input class="acct-in" id="gPass" type="password" placeholder="Password (8+ characters)" autocomplete="current-password" maxlength="128">
    <input class="acct-in" id="gCode" placeholder="Invite code" maxlength="64" hidden>
    <div class="row"><button type="button" class="ebtn primary" id="gIn">Sign in</button>
    <button type="button" class="ebtn" id="gUp">Create account</button></div>
    <div class="proj-hint" id="gMsg"></div>
    ${REQUIRE_LOGIN ? "" : `<div class="row" style="margin-top:14px"><button type="button" class="ebtn" id="gSkip">Continue without an account</button></div>`}
  </div>`;
  document.body.appendChild(gate);

  function showGate(msg) {
    if (getAuth() || (!REQUIRE_LOGIN && sessionStorage.getItem(SKIP_KEY))) return;
    setMsg(msg || "", "g");
    gate.hidden = false;
    setTimeout(() => { const u = $("gUser"); if (u && !gate.hidden) u.focus(); }, 50);
  }
  function closeGate() { gate.hidden = true; }

  gate.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.id === "gIn") signIn("/auth/login", "g");
    else if (b.id === "gUp") signIn("/auth/register", "g");
    else if (b.id === "gSkip") { try { sessionStorage.setItem(SKIP_KEY, "1"); } catch {} closeGate(); }
  });
  gate.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); signIn("/auth/login", "g"); }
    else if (e.key === "Escape" && !REQUIRE_LOGIN) { try { sessionStorage.setItem(SKIP_KEY, "1"); } catch {} closeGate(); }
  });

  if (getAuth()) schedule(800); else showGate();
})();