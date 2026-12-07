/* Divya Yuddha — MATCH CLIENT (M-P3). The client half of the wire match: connects to the match server over WS,
 * authenticates (throwaway wallet or dev paste-address), drives the lobby (open/join a table), and runs a local
 * MIRROR of the byte-identical engine (owner ruling Q1 — MIRROR for the free era). The server is AUTHORITATIVE:
 * the client sends move INTENTS and applies moves only when the server RELAYS them (lockstep, seq-ordered), so the
 * mirror stays in step with the server's canonical instance. Hidden info is NOT redacted here (peekable) — accepted
 * for FREE matches; a redacted thin-client view is the M-P5 money-gate (on record).
 *
 * `E` = the engine adapter (window globals from the synced game/src/engine.js). `W` = the M-P2 wrapper (applyMove).
 * UMD: window.DYMatchClient.
 */
(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) module.exports = factory();
  else root.DYMatchClient = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // seeded PRNG — MUST be byte-identical to services/match-server/src/rng.js, or the mirror desyncs from the server.
  function seeded(seed) {
    var s = seed >>> 0;
    return function () { s |= 0; s = (s + 0x6D2B79F5) | 0; var t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  var LOGIN = "Divya Yuddha — match server login\nnonce: ";

  function createClient(deps) {
    var E = deps.E, W = deps.W, ethers = deps.ethers, log = deps.log || function () {};
    var onUpdate = deps.onUpdate || function () {};
    //  S-HALL-WIRE-1 (R7) — THE RELAY HOOK, additive. A host that shows the match in the GAME'S OWN SCREEN (the Hall's
    //  battle frame) needs the ordered stream itself, not view snapshots: the deal, each {apply} in seq order, the
    //  refusals, a resync, the end. A host without the hook (wire.html, the frozen rig) is unaffected; a host that
    //  throws cannot break the client.
    //  S-HALL-STAKED-1 (R1) — THE GATE LIFTS FOR THE STAKED ROAD. The relay used to return early while `redacted`, so
    //  the staked road could never reach a frame at all. It now relays two more kinds — {match-redacted} (the deal,
    //  NO seed, ever) and {view} (the server's message UNTOUCHED, because normalizeServerView is a lossy render shape:
    //  it folds heroes into units and drops events / shielded / ghosts / discards / artifacts / totals / the W3-VIEW-2
    //  fields). {reject}, {result} and {abandoned} simply start reaching the host on this road too. The mirror road's
    //  stream and normalizeServerView are untouched.
    var onRelay = deps.onRelay || null;
    function relay(e) { if (!onRelay) return; try { onRelay(e); } catch (err) { log("relay host threw: " + (err && err.message ? err.message : err)); } }
    var heldMirror = [];           // S-HALL-WIRE-1 — mirror-road frames that land while the engine is still loading
    var HELD_WHILE_ENGINE = { apply: 1, resync: 1, result: 1, abandoned: 1, clock: 1, turn: 1, phase: 1, "opponent-vanished": 1, "opponent-returned": 1, "you-returned": 1 };
    var ws = null, nonce = null, devMode = false, chain = null;
    var me = null;                 // my address
    var tables = [];
    var match = null;              // { matchId, seat, opponent, seed, factions, winTarget }
    var g = null;                  // the local mirror
    var phase = null, turn = null, lastSeq = 0, outcome = null, lastReject = null;
    var seatedElsewhere = null;    // S-HALL-ELSEWHERE-1 — { matchId, seat } while THIS session's address holds a seat elsewhere
    var settlement = null;         // M-P5 — the signed slip + settle state (persisted, resume-able). S-HALL-SLIP-SCOPE-1:
                                   //   THE LIVE MATCH'S OWN SLIP ONLY. Stamped with the matchId the server names.
    var pendingSlip = null;        // S-HALL-SLIP-SCOPE-1 — a slip that is NOT this match's (resumed from storage, or a
                                   //   frame for an older match). It never rides the match screen; the Hall gives it
                                   //   the lobby home. A slip renders only in the context of the match it names.
    var clock = null;              // M-P6 — { kind, seat, deadline, thinkMs, warnMs } (server-broadcast; client draws only)
    var vanish = null;             // M-P6 — { deadline } while the opponent is away. HALL-WALKOVER-1: + { walkover, localDeadline } —
                                   //   the countdown is DISPLAY ONLY (S4): drawn from the server's remainingMs at receipt, never
                                   //   compared with the server's own clock, never deciding anything (the server sends the result)
    var selfReturn = null;         // HALL-WALKOVER-1 — { absences, absenceMax, awayMs, awayTotalMs, at } after MY absence ended
    var absenceExpired = null;     // HALL-WALKOVER-1 — { matchId } my own clock ran out; the result follows from the server
    var seatMoved = null;          // HALL-WALKOVER-1 (R9) — { matchId, at } my seat went to my other window
    var lossLimit = null;          // M-P6 — { cap, netLossToday, remaining }
    var authMode = null, authAddr = null; // for auto-reconnect: replay the same auth on a dropped socket
    var lastOpened = null;         // S-HALL-L3-FIX-1 (B2) — the server's {opened} ack, surfaced to the view
    // S-HALL-CODE-LOOKUP-1 (C1/R3) — ONE in-flight lookup. The server's {lookup-result} does not echo the code, so
    // concurrent lookups would be indistinguishable on the wire; a new lookup therefore supersedes the old, which
    // resolves UNREACHABLE. (Echoing the code is a future web3 rider, not built here.)
    var pendingLookup = null, LOOKUP_MS = 5000;
    function settleLookup(out) {
      if (!pendingLookup) return;
      var p = pendingLookup; pendingLookup = null;
      if (p.timer) clearTimeout(p.timer);
      try { p.resolve(out); } catch (e) {}
    }
    var reconnecting = false;
    var enginePending = false;     // S-HALL-FREE-1 — one in-flight engine load, never a second
    var redacted = false, serverView = null; // M-A3 — staked road: pure view renderer (no mirror `g`)

    // M-P5 slip persistence (persist-before-wait, resume): a received slip is saved locally so a dropped socket or a
    // reload never loses the winner's ability to cast settle. Keyed by escrowMatchId.
    function slipKey(eid) { return "dy_mp_slip_" + eid; }
    // S-HALL-SLIP-SCOPE-1 — is this slip the LIVE match's own? A slip with no matchId is an old record written before
    //   the client kept the word; it is ruled NOT this match (the safe reading) and goes to the lobby home.
    function isLiveSlip(mid) { return !!(mid != null && match && match.matchId != null && String(mid) === String(match.matchId)); }
    function fileSlip(rec) { if (isLiveSlip(rec.matchId)) { settlement = rec; } else { pendingSlip = rec; } }
    function persistSlip(s) { try { if (typeof localStorage !== "undefined" && s && s.escrowMatchId) localStorage.setItem(slipKey(s.escrowMatchId), JSON.stringify(s)); } catch (e) {} }
    // S-HALL-SLIP-LIST-1 — EVERY pot the player is owed, newest first. The old loader returned only the newest, so an
    //   uncast WIN could sit invisible behind a later uncast draw until that one settled (SLIP-SCOPE-1 P3c proved it).
    //   Read from storage at every call, never cached: a cast marks its own record settled and the next read drops it.
    function loadUnsettledSlips() {
      try {
        if (typeof localStorage === "undefined") return [];
        var out = [];
        for (var i = 0; i < localStorage.length; i++) {
          var k = localStorage.key(i); if (k.indexOf("dy_mp_slip_") !== 0) continue;
          var s = JSON.parse(localStorage.getItem(k) || "null");
          if (s && !s.settled) out.push(s);
        }
        return out.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
      } catch (e) { return []; }
    }
    function loadLatestUnsettledSlip() {
      try {
        return loadUnsettledSlips()[0] || null;
      } catch (e) { return null; }
    }

    // S-HALL-L3-FIX-1 (B1) — send REPORTS: true ONLY when the socket exists, is OPEN, and ws.send did not throw.
    // A dropped message can no longer look like a delivered one. Additive — callers that ignore the return are unchanged.
    function send(o) { try { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(o)); return true; } } catch (e) {} return false; }

    // HALL-CARDS-1 stage 2 — CHECK 1 (deck-check). One at a time; no answer in DECK_MS, or a socket that did not carry the
    //   ask, resolves as deck-unchecked — "we could not ask" is never "not owned".
    var DECK_MS = 20000, pendingDeck = null, openRefused = null, deckDropped = null;
    function settleDeck(ans) { var p = pendingDeck; pendingDeck = null; if (p) { clearTimeout(p.timer); p.resolve(ans); } }

    // M-A3 — normalize a server {view} to the same render shape the mirror `view()` produces (so wire.html renders both).
    function normalizeServerView(v) {
      return {
        screen: "match", me: me, matchId: v.matchId, seat: v.seat, phase: v.phase, turn: v.turn, myTurn: v.myTurn,
        opponent: match ? match.opponent : v.oppName, round: v.round, roundWins: v.roundWins, winTarget: v.winTarget,
        myName: v.myName, myFaction: v.myFaction, oppName: v.oppName, oppFaction: v.oppFaction,
        myHand: v.myHand.map(function (c) { return { i: c.i, n: c.n, t: c.t, p: c.p, playable: c.playable }; }),
        // board DISPLAY folds heroes in (targeting uses the server legal block, so conflation is display-only)
        myUnits: v.myUnits.concat(v.myHeroes || []).map(function (u) { return { uid: u.uid, n: u.n, power: u.power }; }),
        oppUnits: v.oppUnits.concat(v.oppHeroes || []).map(function (u) { return { uid: u.uid, n: u.n, power: u.power }; }),
        oppHandCount: v.oppHand.count, oppHandRevealed: !!v.oppHand.revealed, oppHandCards: v.oppHand.cards || null,
        myMulliganed: v.myMulliganed, oppMulliganed: v.oppMulliganed,
        outcome: outcome, lastReject: lastReject, settlement: settlement, pendingSlip: pendingSlip,
        clock: clock, vanish: vanish, lossLimit: lossLimit, reconnecting: reconnecting, selfReturn: selfReturn,
        redacted: true, legal: v.legal, lastMove: v.lastMove, deckCounts: v.deckCounts,
        // S-HALL-CHROME-1 (M2) — the lobby list rides the MATCH view too. Without it the Hall's `tables` cannot be
        // updated while a battle owns the screen (its onUpdate returns before the lobby reconcile), so the floor
        // came back frozen at its pre-join frame. Additive: the rig ignores keys it does not read.
        tables: tables,
      };
    }
    function view() {
      if (redacted && serverView && match) return normalizeServerView(serverView);
      if (!g || !match) return { screen: "lobby", me: me, tables: tables, seatedElsewhere: seatedElsewhere, connected: !!(ws && ws.readyState === 1), settlement: settlement, pendingSlip: pendingSlip, lossLimit: lossLimit, reconnecting: reconnecting, lastReject: lastReject, lastOpened: lastOpened, absenceExpired: absenceExpired, seatMoved: seatMoved, outcome: outcome }; // S-HALL-L2: lastReject surfaces server refusals (FREE tier-0, join-not-locked, loss backstop) to the Hall
      var seat = match.seat, mine = g.players[seat], opp = g.players[1 - seat];
      var legal = (phase === "play" && turn === seat) ? E.playableIndices(g, seat) : [];
      return {
        screen: "match", me: me, matchId: match.matchId, seat: seat, phase: phase, turn: turn, myTurn: turn === seat,
        opponent: match.opponent, round: g.round, roundWins: [g.players[0].roundWins, g.players[1].roundWins], winTarget: g.winTarget,
        myName: mine.name, myFaction: mine.faction, oppName: opp.name, oppFaction: opp.faction,
        myHand: mine.hand.map(function (c, i) { return { i: i, uid: c.uid, n: c.n, t: c.t, p: c.p, playable: legal.indexOf(i) >= 0 }; }),
        myUnits: mine.units.filter(function (u) { return !u.ghost; }).map(function (u) { return { uid: u.uid, n: u.n, power: E.effPower ? E.effPower(g, seat, u) : u.power }; }),
        oppUnits: opp.units.filter(function (u) { return !u.ghost; }).map(function (u) { return { uid: u.uid, n: u.n, power: E.effPower ? E.effPower(g, 1 - seat, u) : u.power }; }),
        oppHandCount: opp.hand.length, // COUNT only in the UI (peekable in memory — the free-era cost, Q1)
        myMulliganed: mine.mulliganed, oppMulliganed: opp.mulliganed,
        outcome: outcome, lastReject: lastReject, settlement: settlement, pendingSlip: pendingSlip,
        clock: clock, vanish: vanish, lossLimit: lossLimit, reconnecting: reconnecting, selfReturn: selfReturn,
        tables: tables,                     // S-HALL-CHROME-1 (M2) — see normalizeServerView
      };
    }
    function push() { try { onUpdate(view()); } catch (e) {} }

    function targetSpecFor(handIndex) {
      if (redacted) {
        // M-A3 — targets come FROM THE SERVER view (the client has no engine). Shape like E.targetSpec's return.
        if (!serverView || !serverView.legal) return null;
        var entry = serverView.legal.playable.find(function (p) { return p.i === handIndex; });
        if (!entry || !entry.needsTarget || !entry.targets) return null;
        return { kind: "server", options: entry.targets.map(function (t) { return { idx: t.idx, uid: t.uid, n: t.label }; }) };
      }
      if (!g || !match) return null;
      var card = g.players[match.seat].hand[handIndex];
      return E.targetSpec ? E.targetSpec(g, match.seat, card) : null;
    }

    // apply a server-relayed move to the MIRROR — INDEX-BASED (re-resolve every index to THIS instance's uids).
    function applyRelayed(mv) {
      var pi = mv.seat, pl = g.players[pi];
      if (mv.type === "mulligan") { E.mulligan(g, pi, mv.indices.map(function (ix) { return pl.hand[ix].uid; })); return; }
      if (mv.type === "play") {
        var card = pl.hand[mv.handIndex], targetUid = null;
        if (mv.targetIndex != null) { var spec = E.targetSpec(g, pi, card); if (spec && spec.options) targetUid = spec.options[mv.targetIndex].uid; }
        E.playCard(g, pi, mv.handIndex, targetUid, mv.position != null ? mv.position : null, mv.movePosition != null ? mv.movePosition : null); return;
      }
      if (mv.type === "pass") { E.pass(g, pi); return; }
      if (mv.type === "shield") { E.designateShield(g, pi, pl.units[mv.unitIndex].uid); return; }
      if (mv.type === "leap") { E.doLeap(g, pi, pl.units[mv.leaperIndex], pl.units[mv.targetIndex], false); return; }
    }

    function handle(m) {
      if (m.type === "challenge") { nonce = m.nonce; devMode = !!m.devMode; log("challenge"); if (authMode) doAuth(); push(); return; } // S-HALL-L3: if an auth mode is already chosen (e.g. authConnected called before the challenge), sign this challenge now — robust to either ordering. On a first connect authMode is null (unchanged), so the client's own authWallet/authDev/authConnected drives it; on reconnect authMode is set (as before).
      if (m.type === "authed") { me = m.address; log("authed " + (m.dev ? "(dev) " : "") + m.address); push(); return; }
      if (m.type === "auth-error") { lastReject = "auth: " + m.error; log("AUTH REJECTED " + m.error); push(); return; }
      // S-HALL-ELSEWHERE-1 — the {tables} handler used to keep `m.tables` and DROP every other field, so the
      //   server's `seated` word never reached the view. The assignment is UNCONDITIONAL on purpose: an `if`
      //   would hold the last true value forever and print "your warrior is already seated" after the battle
      //   ended — the stale lie this task exists to kill, mirrored onto the client. The room-end broadcast
      //   carries no `seated`, so the client forgets on the very same frame the server clears it.
      if (m.type === "tables") { tables = m.tables; seatedElsewhere = m.seated || null; push(); return; }
      // S-HALL-L3-FIX-1 (B2) — the ACK. Was log-only and did not push, so no caller could ever learn the server
      // accepted the open. Now recorded and pushed: the Hall clears its pending record ONLY on this (or on our
      // escrowMatchId appearing in {tables}), never on a fire-and-forget send.
      // S-HALL-CODE-LOOKUP-1 (C1) — the answer to {lookup}. `table` is null when the code matches nothing; that is
      // an ANSWER, distinct from UNREACHABLE (no answer at all).
      if (m.type === "lookup-result") { settleLookup({ found: m.table || null }); return; }
      if (m.type === "opened") { lastOpened = { table: m.table, at: Date.now() }; log("opened table " + m.table.id); push(); return; }
      if (m.type === "error") { lastReject = m.error; log("ERROR " + m.error); push(); return; }
      // HALL-CARDS-1 stage 2 — the server's card answers. CODES ONLY: the Hall renders the owner's words.
      if (m.type === "deck-ok" || m.type === "deck-refused" || m.type === "deck-unchecked") { settleDeck(m); return; }
      if (m.type === "open-refused") { openRefused = { escrowMatchId: String(m.escrowMatchId), code: m.code, card: m.card || null, at: Date.now() }; log("open refused for its deck (" + m.code + ")"); push(); return; }
      if (m.type === "deck-dropped") { deckDropped = { matchId: String(m.matchId), code: m.code, at: Date.now() }; log("this seat plays the launch deck (" + m.code + ")"); push(); return; }
      if (m.type === "match") {
        //  S-HALL-FREE-1 (R1) — THE MIRROR ROAD NEEDS AN ENGINE. The Hall stubs E (its staked road is redacted and
        //  needs none), so a FREE {match} frame used to throw here. A host that can supply one says so with
        //  deps.ensureEngine(); the frame is held, the engine is loaded ONCE, and the frame is replayed. A host that
        //  cannot supply one is REFUSED honestly — never a throw, never a silent lobby.
        if (typeof E.newGame !== "function") {
          if (deps.ensureEngine && !enginePending) {
            enginePending = true;
            deps.ensureEngine().then(function () { enginePending = false; handle(m); },
              function (err) { enginePending = false; log("engine unavailable: " + (err && err.message ? err.message : err));
                lastReject = "this table needs the game engine, which could not be loaded - reload and try again"; push(); });
            return;
          }
          log("no engine for the mirror road — refusing the match frame");
          lastReject = "this table needs the game engine, which is not loaded here"; push(); return;
        }
        match = { matchId: m.matchId, seat: m.seat, opponent: m.opponent, seed: m.seed, winTarget: m.winTarget };
        // build the MIRROR — identical newGame args on both clients + the server → identical deterministic deal
        g = E.newGame({ p0: m.p0, p1: m.p1, p0Faction: m.p0Faction, p1Faction: m.p1Faction, rng: seeded(m.seed) });
        phase = "mulligan"; turn = g.turn; lastSeq = 0; outcome = null; lastReject = null; clock = null; vanish = null; reconnecting = false; redacted = false; serverView = null;
        absenceExpired = null; seatMoved = null; if (!selfReturn || selfReturn.matchId !== m.matchId) selfReturn = null;
        settlement = null;         // S-HALL-SLIP-SCOPE-1 — a new match starts with an empty strip by law, not by luck.
        log("match " + m.matchId + " — you are seat " + m.seat + " (" + (m.seat === 0 ? m.p0Faction : m.p1Faction) + ")");
        // the deal, for a host that draws the battle itself: exactly the fields the frame is ruled to receive
        // (BW §2) — never the names (wallet short forms) and never the opponent's address.
        relay({ kind: "match", matchId: m.matchId, seat: m.seat, seed: m.seed, p0Faction: m.p0Faction, p1Faction: m.p1Faction });
        push();
        // S-HALL-WIRE-1 — an {apply}/{resync} that arrived while the engine was loading was held, not lost (the
        // mirror would have thrown on a null g and silently skipped a move); replay it now, in arrival order.
        var held = heldMirror; heldMirror = []; held.forEach(function (hm) { handle(hm); });
        return;
      }
      if (m.type === "match-redacted") {
        // M-A3 STAKED road — NO seed, NO mirror. The client is a pure view renderer; state arrives as {view}s.
        match = { matchId: m.matchId, seat: m.seat, opponent: m.opponent, winTarget: m.winTarget };
        redacted = true; g = null; serverView = null; outcome = null; lastReject = null; clock = null; vanish = null; reconnecting = false;
        absenceExpired = null; seatMoved = null; if (!selfReturn || selfReturn.matchId !== m.matchId) selfReturn = null;
        settlement = null;         // S-HALL-SLIP-SCOPE-1 — same law on the staked road.
        log("staked match " + m.matchId + " (redacted) — you are seat " + m.seat + " (" + (m.seat === 0 ? m.p0Faction : m.p1Faction) + ")");
        relay({ kind: "match-redacted", matchId: m.matchId, seat: m.seat, p0Faction: m.p0Faction, p1Faction: m.p1Faction });   // S-HALL-STAKED-1 (R1) — the deal; NO seed on this road
        push(); return;
      }
      if (m.type === "view") { serverView = m; redacted = true; reconnecting = false; if (m.over && !outcome) { /* {result} carries the canonical outcome */ }
        relay({ kind: "view", matchId: m.matchId, view: m });   // S-HALL-STAKED-1 (R1) — the server message UNTOUCHED; the Hall strips the seat names before it leaves
        push(); return; }
      if (m.type === "phase") { phase = m.phase; push(); return; }
      if (m.type === "turn") { turn = m.seat; phase = m.phase || phase; push(); return; }
      // S-HALL-STRIPS-1 — the match-state frames too: the server sends {match} then {clock}; with {match} held for the
      //   engine, a {clock} (or {turn}/{phase}/vanish word) handled first was WIPED when the replayed {match} reset the
      //   state — the FREE road lost its mulligan clock until the next broadcast. Hold them all; replay in arrival order.
      if (enginePending && HELD_WHILE_ENGINE[m.type]) { heldMirror.push(m); return; }
      if (m.type === "resync") {
        // M-P6 reconnect: the fresh {match} already rebuilt the mirror; replay the authoritative move log to catch up.
        lastSeq = 0; (m.moves || []).forEach(function (mv) { try { applyRelayed(mv); lastSeq++; } catch (e) { log("resync apply error: " + e.message); } });
        phase = m.phase; turn = (m.turn != null ? m.turn : g.turn); vanish = null; reconnecting = false;
        log("resynced " + (m.moves ? m.moves.length : 0) + " moves — back in the match");
        relay({ kind: "resync", matchId: match && match.matchId, moves: (m.moves || []).slice() }); push(); return;
      }
      if (m.type === "clock") { clock = { kind: m.kind, seat: m.seat, deadline: m.deadline, thinkMs: m.thinkMs, warnMs: m.warnMs }; push(); return; }
      if (m.type === "opponent-vanished") {
        // HALL-WALKOVER-1 (S4) — a server that sends remainingMs is the walkover server: the countdown is drawn from the
        //   moment THIS frame arrived plus the server's remainingMs (no cross-clock compare). An older server sends only
        //   its absolute deadline; that is kept as it was. Either way the number is a picture — the server decides.
        vanish = { deadline: m.deadline, graceMs: m.graceMs, walkover: !!m.walkover, localDeadline: m.remainingMs != null ? Date.now() + Number(m.remainingMs) : m.deadline };
        clock = null; log("opponent disconnected — " + Math.round((m.remainingMs != null ? m.remainingMs : (m.graceMs || 90000)) / 1000) + "s on the clock"); push(); return;
      }
      if (m.type === "you-returned") { selfReturn = { matchId: m.matchId, absences: m.absences, absenceMax: m.absenceMax, awayMs: m.awayMs, awayTotalMs: m.awayTotalMs, at: Date.now() }; log("back in the match — absence " + m.absences + " of " + m.absenceMax); push(); return; }
      if (m.type === "absence-expired") { absenceExpired = { matchId: m.matchId, at: Date.now() }; log("my own clock ran out — the result comes from the server"); push(); return; }
      if (m.type === "seat-moved") {
        // HALL-WALKOVER-1 (R9) — my seat went to my other window. This window is a lobby again; it must not reconnect
        //   into the match on its own (the other window holds it).
        seatMoved = { matchId: m.matchId, at: Date.now() }; match = null; g = null; redacted = false; serverView = null; phase = null; clock = null; vanish = null; outcome = null;
        log("the match moved to another window"); push(); return;
      }
      if (m.type === "opponent-returned") { vanish = null; log("opponent reconnected — play resumes"); push(); return; }
      if (m.type === "apply") {
        // the server VALIDATED this move; replay it on the mirror in seq order (lockstep). INDEX-BASED — the mirror
        // re-resolves each index to ITS OWN uid (engine uids are a per-instance global counter — never relayed).
        if (m.seq !== lastSeq + 1) log("⚠ seq gap: got " + m.seq + " expected " + (lastSeq + 1));
        lastSeq = m.seq;
        try { applyRelayed(m.move); } catch (e) { log("mirror apply error: " + e.message); }
        turn = g.turn;
        relay({ kind: "apply", matchId: m.matchId != null ? m.matchId : (match && match.matchId), seq: m.seq, move: m.move });
        push(); return;
      }
      if (m.type === "reject") { lastReject = m.reason; log("REJECTED: " + m.reason); if (match) relay({ kind: "reject", matchId: match.matchId, reason: m.reason }); push(); return; }
      if (m.type === "result") { outcome = { kind: "result", matchId: m.matchId != null ? String(m.matchId) : null, winner: m.winner, roundWins: m.roundWins, forfeit: !!m.forfeit, reason: m.reason, walkover: !!m.walkover, why: m.why || null, draw: !!m.draw, seat: m.seat != null ? m.seat : (match ? match.seat : null) }; phase = "over"; clock = null; vanish = null; log("RESULT winner=" + m.winner + " " + m.roundWins.join("-") + (m.forfeit ? " (forfeit)" : "")); relay({ kind: "result", matchId: m.matchId != null ? m.matchId : (match && match.matchId), winner: m.winner, roundWins: m.roundWins, forfeit: !!m.forfeit }); push(); return; }
      if (m.type === "abandoned") { outcome = { kind: "abandoned", reason: m.reason }; phase = "over"; clock = null; vanish = null; log("ABANDONED: " + m.reason); relay({ kind: "abandoned", matchId: m.matchId != null ? m.matchId : (match && match.matchId), reason: m.reason, roundWins: g ? [g.players[0].roundWins, g.players[1].roundWins] : null }); push(); return; }
      if (m.type === "settlement") {
        // the referee-signed slip. The WINNER casts settle from their own wallet (Q3); the loser gets it for
        // transparency; a draw lets either cast. Persist immediately (resume) BEFORE any wait.
        // S-HALL-SLIP-SCOPE-1 — matchId is KEPT. The server has named the match on this frame since the beginning
        //   (wshub {settlement} carries it on both roads); the client used to drop it, which is what let an old slip
        //   render as a live match's outcome. Persisted with the record, so a resumed slip knows its own match.
        var rec = { matchId: m.matchId != null ? String(m.matchId) : null, escrowMatchId: m.escrowMatchId, stake: m.stake, result: m.result, resultName: m.resultName, youWon: !!m.youWon, winnerSeat: m.winnerSeat, slip: m.slip, refereeAddress: m.refereeAddress, forfeit: !!m.forfeit, settled: false, at: Date.now(),
          walkover: !!m.walkover, why: m.why || null, keeperPays: !!m.keeperPays };   // HALL-WALKOVER-1 — the keeper casts it (the player has nothing to press)
        // HALL-WALKOVER-1 (S2) — the server may hand a slip again (at a sign-in, after a restart): a record already marked
        //   settled in this browser stays settled — a delivery never re-opens a paid pot.
        // HALL-WALKOVER-1 (round 3, fix a) — the FIRST time this browser saw this pot is kept: a re-delivery (a reload, a
        //   new sign-in, a re-auth) never restarts the keeper's 10-minute fallback. Settled or not, a stored record keeps its `at`.
        try { var had = typeof localStorage !== "undefined" ? JSON.parse(localStorage.getItem(slipKey(m.escrowMatchId)) || "null") : null; if (had) { if (had.at) rec.at = had.at; if (had.settled) { rec.settled = true; rec.terminalState = had.terminalState; } } } catch (e) {}
        clock = null; vanish = null;
        persistSlip(rec);
        fileSlip(rec);
        log("settlement slip: " + m.resultName + (m.youWon ? " — you WON, cast settle to collect" : (m.result === 2 ? " — draw, cast to refund both" : " — opponent settles")));
        push(); return;
      }
      if (m.type === "settlement-error") { fileSlip({ matchId: m.matchId != null ? String(m.matchId) : null, error: m.error, at: Date.now() }); clock = null; vanish = null; log("settlement error: " + m.error); push(); return; }
      if (m.type === "loss-limit") { lossLimit = { cap: m.cap, netLossToday: m.netLossToday, remaining: m.remaining }; log("loss limit: " + (m.cap == null ? "none" : (BigInt(m.cap) / 1000000000000000000n) + " DYC/day, " + (BigInt(m.remaining) / 1000000000000000000n) + " left")); push(); return; }
    }

    // M-P6 — a STABLE session wallet (reused across auto-reconnects, so the server re-seats the SAME address). Replays
    // the stored auth on a fresh challenge.
    var sessionWallet = null, connectUrl = null;
    function doAuth() {
      if (authMode === "dev") { send({ type: "auth-dev", address: authAddr }); }
      else if (authMode === "wallet" && sessionWallet && nonce) { sessionWallet.signMessage(LOGIN + nonce).then(function (sig) { send({ type: "auth", signature: sig }); }); }
      // S-HALL-L3 (B1) — sign in as the CONNECTED browser wallet (personal_sign): the server recovers this address, so the
      //   session identity equals the escrow player. Re-signs on every (re)auth (reconnect re-seats the same address).
      else if (authMode === "connected" && nonce) {
        try {
          new ethers.BrowserProvider(window.ethereum).getSigner()
            .then(function (sg) { return sg.signMessage(LOGIN + nonce); })
            .then(function (sig) { send({ type: "auth", signature: sig }); })
            .catch(function (e) { log("connected sign-in failed: " + (e && e.message ? e.message : e)); });
        } catch (e) { log("connected sign-in failed: " + (e && e.message ? e.message : e)); }
      }
    }
    function openSocket() {
      ws = new WebSocket(connectUrl);
      ws.onopen = function () { log(reconnecting ? "ws reopened (resuming)" : ("ws open " + connectUrl)); push(); };
      ws.onclose = function () {
        settleLookup({ unreachable: true });   // a lookup can never outlive its socket
        settleDeck({ type: "deck-unchecked", code: "unchecked", closed: true });   // HALL-CARDS-1 — nor can a deck check
        // M-P6 — if a live match dropped, auto-reconnect once to land inside the vanish grace and resync.
        if (match && phase !== "over" && authMode && !reconnecting) { reconnecting = true; log("ws dropped — reconnecting to resume…"); push(); setTimeout(openSocket, 800); }
        else { log("ws closed"); push(); }
      };
      ws.onerror = function () { log("ws error"); };
      //  S-HALL-FREE-1 (R4) — THE HANDLER GUARD, the server's own law mirrored. A frame that throws inside handle()
      //  used to escape into the event loop: in node it kills the process, in a browser it is swallowed and the
      //  FRAME IS SIMPLY LOST — the tab sits in the lobby while its match runs. Now it is logged and refused, the
      //  session lives, and the next frame is handled.
      ws.onmessage = function (ev) {
        var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
        try { handle(m); } catch (e) {
          log("frame refused (" + (m && m.type) + "): " + (e && e.message ? e.message : e));
          lastReject = "a message from the table could not be read - the session is still open"; push();
        }
      };
    }

    return {
      connect: function (url) { connectUrl = url; reconnecting = false; openSocket(); },
      authWallet: function () {
        if (!nonce) return; if (!sessionWallet) sessionWallet = ethers.Wallet.createRandom(); authMode = "wallet"; doAuth();
      },
      // S-HALL-L3 (B1) — sign in as the connected browser wallet. Additive; the rig's authWallet (random) road is untouched.
      // S-HALL-L3-FIX-1 (B3) — set the MODE first. The old order returned before assigning authMode when the
      // challenge had not landed yet, so the challenge handler's `if (authMode) doAuth()` found null and the session
      // NEVER authenticated (with no retry — the Hall had already cleared its bootstrap poll). Setting the mode first
      // makes the challenge handler's documented "robust to either ordering" actually true.
      authConnected: function () { authMode = "connected"; if (!nonce) return; doAuth(); },
      authDev: function (addr) { authMode = "dev"; authAddr = addr; send({ type: "auth-dev", address: addr }); },
      // M-P6 loss limits + slip re-request over the wire
      setLossLimit: function (amountWei) { send({ type: "set-loss-limit", amount: String(amountWei) }); },
      clearLossLimit: function () { send({ type: "clear-loss-limit" }); },
      getLossLimit: function () { send({ type: "get-loss-limit" }); },
      // COMMUNITY-1 stage 1b — the player's name for the leaderboard ({type:"name", name}); the server's name-ok / name-refused reply is ignored.
      setName: function (name) { return send({ type: "name", name: String(name) }); },
      isDevMode: function () { return devMode; },
      open: function (tier, faction) { lastReject = null; return send({ type: "open", tier: tier, faction: faction }); }, // FREE (B1: reports delivery)
      close: function (tableId) { return send({ type: "close", tableId: tableId }); }, // B1: reports delivery
      // S-HALL-CODE-LOOKUP-1 (C1) — ask the SERVER for a table by code. Resolves to exactly one of:
      //   { found: table }  the code names a table (friend or not, withheld from the broadcast or not)
      //   { found: null }   the server answered: no such code
      //   { unreachable }   no answer — a dead socket (fail-fast on B1's send report), the ~5s bound, a superseding
      //                     lookup, or a closed socket. NEVER null-as-answer: "we could not ask" is not "no".
      lookup: function (code) {
        settleLookup({ unreachable: true, superseded: true });          // R3 — one at a time
        if (!send({ type: "lookup", code: String(code == null ? "" : code).trim() })) return Promise.resolve({ unreachable: true, notSent: true });
        return new Promise(function (res) {
          pendingLookup = { resolve: res, timer: setTimeout(function () { settleLookup({ unreachable: true, timedOut: true }); }, LOOKUP_MS) };
        });
      },
      // HALL-CARDS-1 stage 2 — deckCheck(faction, ids) → Promise of the server's answer frame {type, code?, card?, deckCheck?, expiresAt?}
      deckCheck: function (faction, deck) {
        settleDeck({ type: "deck-unchecked", code: "unchecked", superseded: true });
        if (!send({ type: "deck-check", faction: faction, deck: deck })) return Promise.resolve({ type: "deck-unchecked", code: "unchecked", notSent: true });
        return new Promise(function (res) { pendingDeck = { resolve: res, timer: setTimeout(function () { settleDeck({ type: "deck-unchecked", code: "unchecked", timedOut: true }); }, DECK_MS) }; });
      },
      openRefused: function () { return openRefused; },       // the opener's {open-refused}, latest (the Hall de-dupes by `at`)
      deckDropped: function () { return deckDropped; },       // this seat's {deck-dropped}, latest (keyed by matchId)
      join: function (tableId, faction, d) { lastReject = null; var m = { type: "join", tableId: tableId, faction: faction }; if (d && d.deck) { m.deck = d.deck; m.deckCheck = d.deckCheck; } return send(m); }, // HALL-CARDS-1: d = { deck, deckCheck } on a staked seat with a checked Forge deck; absent → today's message // FREE (and STAKED — the server looks up the table's escrow itself and gates on verifyLocked). B1: reports delivery
      // S-HALL-L2 — SEND-ONLY staked open. The Hall casts approve+openMatch from the player's BROWSER wallet (its own
      //   persistPending road, not the private-key chain below), then hands the minted escrow matchId to the server here.
      //   Mirrors openStaked's server message exactly; the private-key openStaked stays the rig's road, untouched.
      stakedOpen: function (o) { lastReject = null; var m = { type: "open", tier: o.friend ? 0 : o.tier, faction: o.faction, escrowMatchId: String(o.escrowMatchId), friend: !!o.friend, stake: o.friend ? String(o.stake) : undefined }; if (o.deck) { m.deck = o.deck; m.deckCheck = o.deckCheck; } return send(m); }, // HALL-CARDS-1: deck + deckCheck ride only when the Hall checked a Forge deck // B1: returns FALSE when the socket did not carry it — the strand's silent drop
      // ---- M-P4 STAKED: users cast approve/open/join from THEIR OWN wallet (chain-first), then open/join the lobby
      //      table carrying the escrow matchId. The store buy flow is the precedent. LIQUID source only this rung. ----
      setChain: function (o) {
        var provider = new deps.ethers.JsonRpcProvider(o.rpcUrl);
        var wallet = new deps.ethers.Wallet(o.privateKey, provider);
        var ERC20 = ["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)"];
        var ESC = ["function openMatch(uint256,address,uint8) returns (uint256)", "function joinMatch(uint256,uint8)", "function settle(uint256,uint8,bytes)", "function matches(uint256) view returns (address playerA, address playerB, uint256 stake, uint8 srcA, uint8 srcB, address expectedOpponent, uint64 matchedAt, uint8 state)", "event MatchOpened(uint256 indexed id, address indexed opener, uint256 stake, address expectedOpponent, uint8 source)"];
        chain = { wallet: wallet, escrowAddr: o.escrowAddr, dycAddr: o.dycAddr, dyc: new deps.ethers.Contract(o.dycAddr, ERC20, wallet), escrow: new deps.ethers.Contract(o.escrowAddr, ESC, wallet), ZERO: deps.ethers.ZeroAddress };
        return wallet.address;
      },
      // openStaked(tier, faction, stakeWei[, friendAddr]) — approve → openMatch → open the lobby table with the escrow id
      openStaked: function (tier, faction, stakeWei, friendAddr) {
        lastReject = null; if (!chain) return Promise.reject(new Error("setChain first"));
        var stake = BigInt(stakeWei);
        // M-P6 client-side pre-cast loss gate (the real UX guard; the server backstops after the cast).
        if (lossLimit && lossLimit.cap != null && BigInt(lossLimit.remaining) < stake) return Promise.reject(new Error("daily loss limit — this stake exceeds your remaining headroom (" + (BigInt(lossLimit.remaining) / 1000000000000000000n) + " DYC). Raise or clear the limit first."));
        return chain.dyc.approve(chain.escrowAddr, stake).then(function (t) { return t.wait(); }).then(function () {
          return chain.escrow.openMatch(stake, friendAddr || chain.ZERO, 0).then(function (t) { return t.wait(); });
        }).then(function (rc) {
          var id = null; rc.logs.forEach(function (l) { try { var p = chain.escrow.interface.parseLog(l); if (p && p.name === "MatchOpened") id = p.args.id; } catch (e) {} });
          send({ type: "open", tier: friendAddr ? 0 : tier, faction: faction, escrowMatchId: id.toString(), friend: !!friendAddr, stake: friendAddr ? stake.toString() : undefined });
          return id.toString();
        });
      },
      // joinStaked(tableId, faction, escrowMatchId, stakeWei) — approve → joinMatch → join the lobby table
      joinStaked: function (tableId, faction, escrowMatchId, stakeWei) {
        lastReject = null; if (!chain) return Promise.reject(new Error("setChain first"));
        var stake = BigInt(stakeWei);
        if (lossLimit && lossLimit.cap != null && BigInt(lossLimit.remaining) < stake) return Promise.reject(new Error("daily loss limit — this stake exceeds your remaining headroom (" + (BigInt(lossLimit.remaining) / 1000000000000000000n) + " DYC)."));
        return chain.dyc.approve(chain.escrowAddr, stake).then(function (t) { return t.wait(); }).then(function () {
          return chain.escrow.joinMatch(BigInt(escrowMatchId), 0).then(function (t) { return t.wait(); });
        }).then(function () { send({ type: "join", tableId: tableId, faction: faction }); });
      },
      // ---- M-P5 SETTLEMENT: the winner casts settle() from their OWN wallet with the referee-signed slip. The server
      //      never casts. Reads the escrow terminal state after, so the UI can show the money line. Persist-before-wait.
      settle: function () {
        if (!chain) return Promise.reject(new Error("setChain first"));
        if (!settlement || !settlement.slip) return Promise.reject(new Error("no settlement slip"));
        var sl = settlement.slip;
        settlement.casting = true; push();
        return chain.escrow.settle(BigInt(sl.escrowMatchId), sl.result, sl.signature).then(function (t) { return t.wait(); }).then(function (rc) {
          return chain.escrow.matches(BigInt(sl.escrowMatchId)).then(function (mm) {
            settlement.casting = false; settlement.settled = true; settlement.terminalState = Number(mm.state); settlement.txHash = rc && rc.hash;
            persistSlip(settlement);
            log("settle cast — escrow match " + sl.escrowMatchId + " state=" + settlement.terminalState + " (3=SETTLED)");
            push();
            return settlement;
          });
        }).catch(function (e) { settlement.casting = false; settlement.castError = e.message; push(); throw e; });
      },
      // HALL-WALKOVER-1 (R9) — "Return to your match": the server moves this address's live seat to THIS session.
      returnToMatch: function () { seatMoved = null; return send({ type: "return" }); },
      requestSlip: function (escrowMatchId) { send({ type: "get-slip", escrowMatchId: escrowMatchId || (settlement && settlement.escrowMatchId) }); },
      // S-HALL-SLIP-SCOPE-1 — a resumed slip is by definition not the live match's business: it goes to pendingSlip,
      //   which the Hall gives the lobby home. It NEVER reaches the match slot.
      resumeSettlement: function () { var s = loadLatestUnsettledSlip(); if (s) { pendingSlip = s; push(); } return s; },
      // S-HALL-SLIP-LIST-1 — a LIVE getter, not a snapshot on the view. A cast marks its own record settled, and the
      //   home must see that on the very next render — not on the next socket frame. Read the truth, never remember it.
      unsettledSlips: function () { return loadUnsettledSlips(); },
      mulligan: function (indices) { send({ type: "move", matchId: match && match.matchId, action: { type: "mulligan", indices: indices || [] } }); },
      play: function (handIndex, targetIndex) { send({ type: "move", matchId: match && match.matchId, action: { type: "play", handIndex: handIndex, targetIndex: targetIndex != null ? targetIndex : null } }); },
      pass: function () { send({ type: "move", matchId: match && match.matchId, action: { type: "pass" } }); },
      concede: function () { send({ type: "move", matchId: match && match.matchId, action: { type: "concede" } }); },
      // S-HALL-WIRE-1 (R7) — the battle frame's act, sent UNCHANGED as the move's action (the server's own shape, F4:
      //   play with position/movePosition, shield, leap — everything the thin client's helpers cannot express). The
      //   server's four guards judge it; a refusal comes back as {reject}. Returns whether the socket carried it.
      act: function (action) { return send({ type: "move", matchId: match && match.matchId, action: action }); },
      targetSpecFor: targetSpecFor,
      view: view,
      raw: {
        disconnect: function () { try { ws.close(); } catch (e) {} },
        // S-HALL-ACCOUNT-1 (R5) — a teardown that actually tears down. `disconnect` closes the socket, but the
        // M-P6 auto-reconnect (matchclient's own, kept by S-HALL-CHROME-1 R3 so a dropped battle is not a forfeit)
        // sees `match && phase !== "over" && authMode` on close and reopens — re-signing with whatever wallet is
        // now current. During an account switch that is a signature nobody asked for. Clearing the two conditions
        // first makes the close final. Additive: the rig never calls this and its road is unchanged.
        shutdown: function () { match = null; authMode = null; reconnecting = false; try { ws.close(); } catch (e) {} },
      },
    };
  }

  return { createClient: createClient, seeded: seeded };
});
