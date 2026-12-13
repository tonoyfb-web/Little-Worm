(() => {
  "use strict";

  // ---------- helpers ----------
  const $ = (s) => document.querySelector(s);
  const cfg = window.NEARBY_CONFIG || {};
  const CELL_DEG = 0.01;          // grid size, about 1.1 km
  const MAX_LEN = 500;
  const KIND_LABEL = { msg: "", medical: "Needs medical help", danger: "Danger", need: "Needs water or food", safe: "Safe" };

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } }
  };

  const state = {
    sb: null,
    uid: null,
    pos: null,              // { lat, lon, acc }
    cell: null,
    cells: [],
    channel: null,
    msgs: new Map(),        // id -> message
    pending: new Set(),
    nick: store.get("nick", ""),
    radius: store.get("radius", 1),
    alerts: store.get("alerts", false),
    sw: null
  };

  const el = {
    feed: $("#feed"), empty: $("#empty"), area: $("#area"), conn: $("#conn"), banner: $("#banner"),
    text: $("#text"), send: $("#send"), count: $("#count"),
    dlg: $("#settings"), nick: $("#nick"), radius: $("#radius"), alerts: $("#alerts"), iosHint: $("#ios-hint")
  };

  const round3 = (n) => Math.round(n * 1000) / 1000;
  const cellId = (lat, lon) => `${Math.floor(lat / CELL_DEG)}_${Math.floor(lon / CELL_DEG)}`;
  function neighborCells(lat, lon) {
    const y = Math.floor(lat / CELL_DEG), x = Math.floor(lon / CELL_DEG), out = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) out.push(`${y + dy}_${x + dx}`);
    return out;
  }
  function km(a, b) {
    const R = 6371, rad = (d) => d * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  const fmtDist = (d) => d < 0.95 ? `${Math.max(10, Math.round(d * 100) * 10)} m` : `${d.toFixed(1)} km`;
  const fmtTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  function showBanner(text) {
    if (!text) { el.banner.hidden = true; return; }
    el.banner.textContent = text;
    el.banner.hidden = false;
  }
  function setConn(label, s) { el.conn.textContent = label; el.conn.dataset.state = s; }

  // ---------- rendering ----------
  function render() {
    const list = [...state.msgs.values()]
      .filter((m) => !state.pos || km(state.pos, m) <= state.radius || m.user_id === state.uid)
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

    const nearBottom = el.feed.scrollHeight - el.feed.scrollTop - el.feed.clientHeight < 120;
    el.feed.querySelectorAll(".msg").forEach((n) => n.remove());
    el.empty.hidden = list.length > 0;

    for (const m of list) {
      const mine = m.user_id === state.uid;
      const box = document.createElement("article");
      box.className = "msg" + (mine ? " mine" : "") + (state.pending.has(m.id) ? " pending" : "");
      box.dataset.kind = m.kind || "msg";

      const who = document.createElement("div");
      who.className = "who";
      who.textContent = mine ? "You" : m.nick;
      if (KIND_LABEL[m.kind]) {
        const tag = document.createElement("span");
        tag.className = "tag";
        tag.textContent = KIND_LABEL[m.kind];
        who.appendChild(tag);
      }

      const body = document.createElement("div");
      body.className = "body";
      body.textContent = m.body;

      const meta = document.createElement("div");
      meta.className = "meta";
      const parts = [fmtTime(m.created_at)];
      if (!mine && state.pos) parts.push(`${fmtDist(km(state.pos, m))} away`);
      if (state.pending.has(m.id)) parts.push("waiting to send");
      meta.textContent = parts.join(", ");

      box.append(who, body, meta);
      el.feed.appendChild(box);
    }
    if (nearBottom) el.feed.scrollTop = el.feed.scrollHeight;
  }

  function addMessage(m, fromRealtime) {
    const known = state.msgs.has(m.id);
    state.msgs.set(m.id, { ...state.msgs.get(m.id), ...m });
    state.pending.delete(m.id);
    render();
    if (fromRealtime && !known && m.user_id !== state.uid) notify(m);
  }

  // ---------- notifications ----------
  async function notify(m) {
    if (!state.alerts || !state.pos || km(state.pos, m) > state.radius) return;
    if (!document.hidden || !("Notification" in window) || Notification.permission !== "granted") return;
    const title = m.kind && m.kind !== "msg" ? `${m.nick}: ${KIND_LABEL[m.kind]}` : m.nick;
    try {
      const reg = state.sw || await navigator.serviceWorker.ready;
      reg.showNotification(title, { body: m.body, icon: "icons/icon-192.png", tag: m.id });
    } catch { /* notifications unavailable */ }
  }

  // ---------- backend ----------
  function configured() {
    return cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && !/YOUR/.test(cfg.SUPABASE_URL + cfg.SUPABASE_ANON_KEY);
  }

  async function signIn() {
    const { data } = await state.sb.auth.getSession();
    if (data.session) { state.uid = data.session.user.id; return; }
    const res = await state.sb.auth.signInAnonymously();
    if (res.error) throw res.error;
    state.uid = res.data.user.id;
  }

  async function loadRecent() {
    if (!state.cells.length) return;
    const { data, error } = await state.sb.from("messages").select("*")
      .in("cell", state.cells).order("created_at", { ascending: false }).limit(150);
    if (error) { showBanner("Could not load messages. Check your connection."); return; }
    showBanner("");
    for (const m of data) state.msgs.set(m.id, m);
    render();
  }

  function subscribe() {
    if (state.channel) { state.sb.removeChannel(state.channel); state.channel = null; }
    setConn("Connecting", "connecting");
    state.channel = state.sb.channel("area-" + state.cell)
      .on("postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `cell=in.(${state.cells.join(",")})` },
        (payload) => addMessage(payload.new, true))
      .subscribe((status) => {
        if (status === "SUBSCRIBED") { setConn("Live", "live"); loadRecent(); flushOutbox(); }
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setConn("Offline", "offline");
      });
  }

  // ---------- sending (with offline queue) ----------
  const outbox = {
    all() { return store.get("outbox", []); },
    save(list) { store.set("outbox", list); }
  };

  async function insertRow(row) {
    const { error } = await state.sb.from("messages").insert(row);
    if (error && error.code !== "23505") throw error;   // 23505 = already stored
  }

  const isNetworkError = (e) => !navigator.onLine || /fetch|network|failed/i.test(String(e && e.message));

  async function flushOutbox() {
    if (!state.sb || !state.uid || !navigator.onLine) return;
    const list = outbox.all();
    if (!list.length) return;
    const left = [];
    for (const row of list) {
      try { await insertRow(row); state.pending.delete(row.id); }
      catch (e) { if (isNetworkError(e)) left.push(row); }
      await new Promise((r) => setTimeout(r, 2100));    // respect the 2 second limit
    }
    outbox.save(left);
    render();
  }

  async function send(kind, body) {
    body = (body || "").trim().slice(0, MAX_LEN);
    if (!body) return;
    if (!state.nick) { openSettings(); return; }
    if (!state.pos) { showBanner("Waiting for your location. Allow location access to send messages."); return; }

    const row = {
      id: crypto.randomUUID(),
      cell: state.cell,
      lat: round3(state.pos.lat),
      lon: round3(state.pos.lon),
      nick: state.nick,
      kind,
      body
    };
    el.send.disabled = true;
    setTimeout(() => { el.send.disabled = false; }, 2000);

    state.pending.add(row.id);
    addMessage({ ...row, user_id: state.uid, created_at: new Date().toISOString() }, false);
    state.pending.add(row.id);
    render();

    try {
      await insertRow(row);
      state.pending.delete(row.id);
      render();
    } catch (e) {
      if (isNetworkError(e)) {
        outbox.save([...outbox.all(), row]);
        showBanner("You are offline. Your message will send when you reconnect.");
      } else {
        state.pending.delete(row.id);
        state.msgs.delete(row.id);
        render();
        showBanner(/slow down/i.test(e.message) ? "Please wait a moment before sending again." : "Message was not sent. Try again.");
      }
    }
  }

  // ---------- location ----------
  function onPosition(p) {
    state.pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy };
    const cell = cellId(state.pos.lat, state.pos.lon);
    el.area.textContent = `Area ${cell.replace("_", " / ")}, within ${state.radius < 1 ? state.radius * 1000 + " m" : state.radius + " km"}`;
    if (cell !== state.cell) {
      state.cell = cell;
      state.cells = neighborCells(state.pos.lat, state.pos.lon);
      if (state.sb && state.uid) subscribe();
    }
    showBanner("");
    render();
  }

  function onPositionError(err) {
    el.area.textContent = "Location off";
    showBanner(err && err.code === 1
      ? "Location access is blocked. Allow location for this site in your browser or phone settings."
      : "Could not find your location. Move outdoors or check that location is turned on.");
  }

  function startLocation() {
    if (!("geolocation" in navigator)) { onPositionError(); return; }
    navigator.geolocation.watchPosition(onPosition, onPositionError,
      { enableHighAccuracy: false, maximumAge: 30000, timeout: 20000 });
  }

  // ---------- settings ----------
  function openSettings() {
    el.nick.value = state.nick;
    el.radius.value = String(state.radius);
    el.alerts.checked = state.alerts;
    el.iosHint.hidden = !/iphone|ipad|ipod/i.test(navigator.userAgent);
    if (typeof el.dlg.showModal === "function") el.dlg.showModal();
  }

  async function saveSettings() {
    state.nick = el.nick.value.trim().slice(0, 24);
    state.radius = parseFloat(el.radius.value) || 1;
    state.alerts = el.alerts.checked;
    store.set("nick", state.nick);
    store.set("radius", state.radius);
    if (state.alerts && "Notification" in window && Notification.permission === "default") {
      try { await Notification.requestPermission(); } catch { /* ignore */ }
    }
    if (state.alerts && (!("Notification" in window) || Notification.permission !== "granted")) state.alerts = false;
    store.set("alerts", state.alerts);
    if (state.pos) onPosition({ coords: { latitude: state.pos.lat, longitude: state.pos.lon, accuracy: state.pos.acc } });
    render();
  }

  // ---------- wiring ----------
  function wire() {
    $("#btn-settings").addEventListener("click", openSettings);
    $("#settings-form").addEventListener("submit", (e) => {
      if (e.submitter && e.submitter.value === "save") {
        if (!el.nick.value.trim()) { e.preventDefault(); el.nick.focus(); return; }
        saveSettings();
      }
    });

    document.querySelectorAll(".chip").forEach((b) =>
      b.addEventListener("click", () => send(b.dataset.kind, b.dataset.text)));

    el.send.addEventListener("click", () => { send("msg", el.text.value); el.text.value = ""; autosize(); });
    el.text.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); el.send.click(); }
    });
    el.text.addEventListener("input", autosize);

    window.addEventListener("online", () => { showBanner(""); flushOutbox(); if (state.sb && state.cell) subscribe(); });
    window.addEventListener("offline", () => { setConn("Offline", "offline"); showBanner("You are offline. Messages you send will wait and go out when you reconnect."); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden && state.sb && state.cell) loadRecent(); });
  }

  function autosize() {
    el.text.style.height = "auto";
    el.text.style.height = Math.min(el.text.scrollHeight, 120) + "px";
    const left = MAX_LEN - el.text.value.length;
    el.count.textContent = left < 100 ? `${left} characters left` : "";
  }

  // ---------- start ----------
  async function init() {
    wire();
    if ("serviceWorker" in navigator) {
      try { state.sw = await navigator.serviceWorker.register("sw.js"); } catch { /* offline shell unavailable */ }
    }
    if (!configured()) {
      setConn("Not set up", "offline");
      showBanner("Setup needed: add your Supabase URL and key in config.js (see README).");
      startLocation();
      return;
    }
    if (!window.supabase) {
      setConn("Offline", "offline");
      showBanner("The app could not load. Connect once to finish installing it.");
      startLocation();
      return;
    }
    state.sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
    try { await signIn(); }
    catch (e) {
      setConn("Offline", "offline");
      showBanner(navigator.onLine ? "Sign-in failed. Enable Anonymous Sign-Ins in Supabase." : "You are offline. Connect to start.");
    }
    startLocation();
    if (state.uid && state.cell) subscribe();
    if (!state.nick) openSettings();
    autosize();
  }

  init();
})();
