/* ============================================================================
   COMMUNITY-1 stage 1b — THE LEADERBOARD PAGE (read-only).
   Rows: GET <match server>/board?kind&faction&limit. Your row: GET /board/me?kind&faction&address.
   The match server URL is the Hall's (DY_CONFIG.matchServer.url, overridable per browser by
   localStorage["dyhall::matchServerUrl"]), its ws(s):// turned into http(s)://.
   The wallet is READ ONLY: DYWallet.init() asks eth_accounts / eth_chainId, which never prompt. Nothing here
   calls connect() or asks the wallet for anything.
   ========================================================================== */
(function () {
  "use strict";
  var CFG = window.DY_CONFIG || {};
  var $ = function (id) { return document.getElementById(id); };
  var FETCH_MS = 8000, LIMIT = 100;
  var FACTIONS = [
    { id: "devas", word: "Devas" }, { id: "asuras", word: "Asuras" },
    { id: "vanaras", word: "Vanaras" }, { id: "nagas", word: "Nagas" },
  ];
  var WORDS = {
    noWallet: "Connect your wallet in the Hall to see your rank.",
    noMatch: "You have no counted match this week.",
    // owner ruling (7 Dec): with a faction filter on, the faction is named
    noMatchFaction: function (word) { return "You have no counted " + word + " match this week."; },
    empty: "No matches yet this week.",
    unreachable: "The leaderboard can't be reached just now.",
    find: "Find my rank",
    you: "You",
    all: "All",
  };

  var kind = "free", faction = null, me = null, walletKnown = false;
  var board = null, boardState = "loading";   // loading | ok | dead
  var mine = null, mineState = "idle";        // idle | loading | ok | dead
  var gen = 0;

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function shortAddr(a) { a = String(a || ""); return a.length >= 10 ? a.slice(0, 6) + "…" + a.slice(-4) : a; }
  function lsGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function serverBase() {
    var u = lsGet("dyhall::matchServerUrl") || (CFG.matchServer && CFG.matchServer.url) || "";
    return String(u).replace(/^ws(s?):\/\//i, "http$1://").replace(/\/+$/, "");
  }
  function getJson(pathAndQuery) {
    var base = serverBase();
    if (!base) return Promise.reject(new Error("no server"));
    var ctl = typeof AbortController === "function" ? new AbortController() : null;
    var t = setTimeout(function () { if (ctl) ctl.abort(); }, FETCH_MS);
    return fetch(base + pathAndQuery, { method: "GET", cache: "no-store", signal: ctl ? ctl.signal : undefined })
      .then(function (r) { clearTimeout(t); if (!r.ok) throw new Error("status " + r.status); return r.json(); },
            function (e) { clearTimeout(t); throw e; });
  }

  // ── THE WEEK — Monday 00:00 to Sunday 24:00 IST, named ISO-style (the server's own rule, board.js) ──
  var IST_MS = (5 * 60 + 30) * 60000, DAY_MS = 86400000;
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function istWeek(ms) {
    var d = new Date(ms + IST_MS), dow = (d.getUTCDay() + 6) % 7;
    var thu = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow + 3), y = new Date(thu).getUTCFullYear();
    var jan4 = Date.UTC(y, 0, 4), mon1 = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY_MS;
    var w = Math.floor((thu - 3 * DAY_MS - mon1) / (7 * DAY_MS)) + 1;
    return y + "-W" + (w < 10 ? "0" : "") + w;
  }
  function weekStart(name) {
    var m = /^(\d{4})-W(\d{2})$/.exec(String(name || "")); if (!m) return null;
    var y = Number(m[1]), w = Number(m[2]);
    var jan4 = Date.UTC(y, 0, 4), mon1 = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY_MS;
    var start = mon1 + (w - 1) * 7 * DAY_MS - IST_MS;
    return istWeek(start) === name ? start : null;
  }
  function weekLine(name) {
    var s = weekStart(name); if (s == null) return "";
    var a = new Date(s + IST_MS), b = new Date(s + 6 * DAY_MS + IST_MS);
    var range = a.getUTCMonth() === b.getUTCMonth()
      ? a.getUTCDate() + "–" + b.getUTCDate() + " " + MONTHS[b.getUTCMonth()]
      : a.getUTCDate() + " " + MONTHS[a.getUTCMonth()] + " – " + b.getUTCDate() + " " + MONTHS[b.getUTCMonth()];
    return "This week · " + range;
  }

  function sigil(f) { return '<img class="lb-sigil" src="../assets/hall/sigil_' + esc(f) + '.jpg" alt="" aria-hidden="true">'; }
  function factionWord(f) { for (var i = 0; i < FACTIONS.length; i++) if (FACTIONS[i].id === f) return FACTIONS[i].word; return ""; }

  // ── RENDER ──
  function renderSwitch() {
    Array.prototype.forEach.call(document.querySelectorAll(".lb-switch [data-kind]"), function (b) {
      var on = b.getAttribute("data-kind") === kind;
      b.setAttribute("aria-selected", on ? "true" : "false"); b.classList.toggle("on", on);
    });
  }
  function renderFilter() {
    var h = '<button type="button" class="lb-chip' + (faction == null ? " on" : "") + '" data-faction="" aria-pressed="' + (faction == null) + '">' + esc(WORDS.all) + '</button>';
    FACTIONS.forEach(function (f) {
      var on = faction === f.id;
      h += '<button type="button" class="lb-chip lb-chip-' + f.id + (on ? " on" : "") + '" data-faction="' + f.id + '" aria-pressed="' + on + '" aria-label="' + esc(f.word) + '">' + sigil(f.id) + '<span>' + esc(f.word) + '</span></button>';
    });
    $("lb-filter").innerHTML = h;
  }
  function rowHtml(r, isMe) {
    var top = r.rank <= 3 ? " lb-top" : "";
    return '<li class="lb-row' + top + (isMe ? " lb-row-me" : "") + '" data-address="' + esc(r.address) + '">' +
      '<span class="lb-rank">' + esc(r.rank) + '</span>' +
      '<span class="lb-who"><span class="lb-name">' + esc(r.name) + (isMe ? ' <span class="lb-you">· ' + esc(WORDS.you) + '</span>' : "") + '</span>' +
        '<span class="lb-addr">' + esc(shortAddr(r.address)) + '</span></span>' +
      '<span class="lb-fac">' + (r.faction ? sigil(r.faction) + '<span class="lb-fac-word">' + esc(factionWord(r.faction)) + '</span>' : "") + '</span>' +
      '<span class="lb-wins">' + esc(r.wins) + '</span>' +
    '</li>';
  }
  function renderBoard() {
    var host = $("lb-board");
    $("lb-week").textContent = weekLine(board && board.week ? board.week : istWeek(Date.now()));
    if (boardState === "loading") { host.innerHTML = '<p class="lb-line lb-busy">…</p>'; return; }
    if (boardState === "dead") { host.innerHTML = '<p class="lb-line">' + esc(WORDS.unreachable) + '</p>'; return; }
    var rows = (board && board.rows) || [];
    if (!rows.length) { host.innerHTML = '<p class="lb-line">' + esc(WORDS.empty) + '</p>'; return; }
    var my = me ? me.toLowerCase() : null;
    host.innerHTML = '<ol class="lb-list">' + rows.map(function (r) { return rowHtml(r, my && r.address === my); }).join("") + '</ol>';
  }
  function renderMe() {
    var host = $("lb-me");
    // owner ruling (7 Dec): nothing here until the board has answered, and an empty week shows ONLY its one line
    if (boardState !== "ok" || !board || !board.rows || !board.rows.length) { host.innerHTML = ""; return; }
    if (!me) { host.innerHTML = walletKnown ? '<p class="lb-line lb-me-line">' + esc(WORDS.noWallet) + '</p>' : ""; return; }
    if (mineState === "loading" || mineState === "idle") { host.innerHTML = ""; return; }
    if (mineState === "dead") { host.innerHTML = ""; return; }
    if (!mine || mine.rank == null || !mine.row) { host.innerHTML = '<p class="lb-line lb-me-line">' + esc(faction ? WORDS.noMatchFaction(factionWord(faction)) : WORDS.noMatch) + '</p>'; return; }
    var inList = !!(board && board.rows && board.rows.some(function (r) { return r.address === mine.row.address; }));
    host.innerHTML = '<ol class="lb-list lb-pinned">' + rowHtml(mine.row, true) + '</ol>' +
      (inList ? '<button type="button" class="lb-find" id="lb-find">' + esc(WORDS.find) + '</button>' : "");
  }
  function render() { renderSwitch(); renderFilter(); renderBoard(); renderMe(); }

  // ── READS ──
  function q(extra) {
    var p = "kind=" + encodeURIComponent(kind) + (faction ? "&faction=" + encodeURIComponent(faction) : "");
    return p + (extra || "");
  }
  function load() {
    var g = ++gen;
    boardState = "loading"; mineState = me ? "loading" : "idle"; mine = null; render();
    getJson("/board?" + q("&limit=" + LIMIT)).then(function (j) {
      if (g !== gen) return; board = j; boardState = "ok"; render();
    }, function () { if (g !== gen) return; board = null; boardState = "dead"; render(); });
    loadMe(g);
  }
  function loadMe(g) {
    if (!me) { mineState = "idle"; mine = null; renderMe(); return; }
    var who = me;
    mineState = "loading";
    getJson("/board/me?" + q("&address=" + encodeURIComponent(who.toLowerCase()))).then(function (j) {
      if (g !== gen || who !== me) return; mine = j; mineState = "ok"; renderBoard(); renderMe();
    }, function () { if (g !== gen || who !== me) return; mine = null; mineState = "dead"; renderMe(); });
  }

  function findMine() {
    if (!me) return;
    var row = document.querySelector('#lb-board .lb-row[data-address="' + me.toLowerCase() + '"]');
    if (!row) return;
    row.scrollIntoView({ behavior: "smooth", block: "center" });
    row.classList.remove("lb-flash"); void row.offsetWidth; row.classList.add("lb-flash");
  }

  document.addEventListener("click", function (e) {
    var t = e.target.closest ? e.target.closest("[data-kind],[data-faction],#lb-find") : null;
    if (!t) return;
    if (t.id === "lb-find") return findMine();
    if (t.hasAttribute("data-kind")) { var k = t.getAttribute("data-kind"); if (k !== kind) { kind = k; load(); } return; }
    var f = t.getAttribute("data-faction") || null; if (f !== faction) { faction = f; load(); }
  });

  // ── THE WALLET, read only ──
  function onWallet(st) {
    var a = st && st.connected && st.address ? String(st.address).toLowerCase() : null;
    var known = !!(st && (st.hasProvider || st.absenceConcluded));
    var changed = a !== me;
    me = a; walletKnown = known || !!a;
    if (changed) { if (me) loadMe(gen); else { mine = null; mineState = "idle"; } renderBoard(); }
    renderMe();
  }
  if (window.DYWallet && window.DYWallet.onChange) {
    window.DYWallet.onChange(onWallet);
    try { window.DYWallet.init(); } catch (e) {}
  } else { walletKnown = true; }

  load();
  window.DYLeaderboard = { _state: function () { return { kind: kind, faction: faction, me: me, walletKnown: walletKnown, boardState: boardState, mineState: mineState, board: board, mine: mine }; } };
})();
