/* =========================================================================
   js/mintstatus.js — SITE-AUDIT-1: the Mint's sale status, READ FROM CHAIN.
   The Mint page used to say "announced at sale-open" while the presale was
   open. Nothing about the round or the price is hard-coded here: one raw
   eth_call each (no wallet, no ethers) to DYCoinSale — currentRound(),
   presalePriceE18(), publicPriceE18() — over the site's public read list.
   A read that fails leaves the honest static fallback ("see your dashboard").
   Fills: #mint-status, #mint-price, #mint-dates, #mint-foot-title, #mint-foot-copy.
   ========================================================================= */
window.DYMintStatus = (function () {
  var SEL = { round: "0x8a19c8bc", presale: "0xa624c6dc", pub: "0x43331cb4" };

  function cfg() { return window.DY_CONFIG || {}; }
  function mf() { return window.DY_MF_CONFIG || {}; }
  function saleAddr() { return (mf().contracts && mf().contracts.dycoinSale) || null; }
  function rpcList() {
    var out = [];
    try { var o = window.localStorage.getItem("dy::readRpcUrl"); if (o) out.push(o); } catch (e) {}
    (((cfg().chain || {}).readRpcUrls) || []).forEach(function (u) { if (out.indexOf(u) < 0) out.push(u); });
    return out;
  }
  function call(url, to, data) {
    var ctl = typeof AbortController === "function" ? new AbortController() : null;
    var t = ctl ? setTimeout(function () { ctl.abort(); }, 6000) : null;
    return fetch(url, { method: "POST", headers: { "content-type": "application/json" }, signal: ctl ? ctl.signal : undefined,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: to, data: data }, "latest"] }) })
      .then(function (r) { return r.json(); })
      .then(function (j) { if (t) clearTimeout(t); if (!j || typeof j.result !== "string" || j.result.length < 3) throw new Error("no result"); return BigInt(j.result); });
  }
  // walk the read list until one endpoint answers all three
  function readSale() {
    var to = saleAddr(), urls = rpcList();
    if (!to || !urls.length) return Promise.reject(new Error("no sale configured"));
    var i = 0;
    function next() {
      if (i >= urls.length) return Promise.reject(new Error("no endpoint answered"));
      var u = urls[i++];
      return Promise.all([call(u, to, SEL.round), call(u, to, SEL.presale), call(u, to, SEL.pub)])
        .then(function (r) { return { round: Number(r[0]), presale: r[1], pub: r[2] }; }, next);
    }
    return next();
  }
  // $0.008 from 8e15 (USD with 18 decimals): trailing zeros trimmed, but never below three decimals — the site
  // writes the public price as $0.010 everywhere, so the Mint does too
  function usd(e18) {
    var s = (Number(e18) / 1e18).toFixed(6).replace(/0+$/, "");
    var dec = (s.split(".")[1] || "");
    while (dec.length < 3) dec += "0";
    return "$" + s.split(".")[0] + "." + dec;
  }
  function set(id, html) { var e = document.getElementById(id); if (e) e.innerHTML = html; }

  function paint(s) {
    var pre = usd(s.presale), pub = usd(s.pub);
    if (s.round === 1) {
      set("mint-status", "sale status: <b>presale open</b> · " + pre + " per DYC (public round " + pub + ") · open worldwide · sold by DY&nbsp;Animation");
      set("mint-price", "Presale <b>" + pre + "</b> per DYC · public round <b>" + pub + "</b> per DYC");
      set("mint-dates", "The presale round is open now. Buy DYC in your dashboard.");
      set("mint-foot-title", "The Mint Is Open");
      set("mint-foot-copy", "The presale is open at " + pre + " per DYC — buy DYC in your dashboard. The Store already trades in the coin.");
    } else if (s.round === 2) {
      set("mint-status", "sale status: <b>public sale open</b> · " + pub + " per DYC · open worldwide · sold by DY&nbsp;Animation");
      set("mint-price", "Public round <b>" + pub + "</b> per DYC (the presale round was " + pre + ")");
      set("mint-dates", "The public round is open now. Buy DYC in your dashboard.");
      set("mint-foot-title", "The Mint Is Open");
      set("mint-foot-copy", "The public sale is open at " + pub + " per DYC — buy DYC in your dashboard. The Store already trades in the coin.");
    } else {
      set("mint-status", "sale status: <b>not open right now</b> · the sale opens in rounds · open worldwide · sold by DY&nbsp;Animation");
      set("mint-price", "Presale <b>" + pre + "</b> per DYC · public round <b>" + pub + "</b> per DYC");
      set("mint-dates", "No sale round is open right now. This page shows the next round when it opens.");
      set("mint-foot-title", "The Mint Awaits Its Hour");
      set("mint-foot-copy", "No sale round is open right now. The Store already trades in the coin — the world it moves is live.");
    }
  }

  // VEST-100-1 (owner ruling 5a, 2026-11-30) — the Mint's ONE locker sentence, added to the Vesting term ONLY while
  // mf-config.js's lockers switch is on: `on` true AND `factory` set (the same lockersOn() as the dashboard and the report).
  // Off, nothing is added and nothing is read — the page is exactly as before. The words are ruled: docs/DASHBOARD_DESIGN_v1.md
  // §16 → this block, pinned by mp/copyproof.js (LKM1).
  var LOCKER_MINT_COPY = {
    vesting: "Coins delivered for payments made outside the portal are locked in full and released in 24 months from exchange listing.",
  };
  function lockersOn() { var L = mf().lockers; return !!(L && L.on === true && L.factory); }
  function lockerNote() {
    if (!lockersOn()) return;
    var rows = document.querySelectorAll(".terms .trow");
    for (var i = 0; i < rows.length; i++) {
      var k = rows[i].querySelector(".k"), v = rows[i].querySelector(".v");
      if (!k || !v || k.textContent.trim() !== "Vesting" || v.querySelector(".mint-locker-note")) continue;
      var note = document.createElement("span");
      note.className = "mint-locker-note";
      note.textContent = " " + LOCKER_MINT_COPY.vesting;
      v.insertBefore(note, v.querySelector("small"));
    }
  }

  // VEST-100-1 PHASE 2 (owner rulings 2026-11-30) — portal purchases into lockers: its own switch inside the lockers block
  // (phase 1 on AND `buy` true AND the new Torana claim AND the go-live date set). On, the Mint says what a NEW purchase is:
  //   • the Vesting term's 15% / 85% sentence is REPLACED by the ruled sentence ([date] = mf-config.js lockers.buyFrom);
  //   • every line that says vested coin earns staking rewards once activated is REMOVED (owner's ruling — not reworded):
  //     the "It Earns, Once Woken" card, Station IV ("Wake It"), and the Vesting term's activation note;
  //   • two sentences that would be false for a new purchase are REMOVED, no word added: Station III's "vested to your
  //     address" sentence, and the ladder's "four stations" count (three remain).
  //   • Station III gains the ruled sentence in place of the removed one; the two remaining coin cards fill their row.
  // Off (or phase 1 alone), nothing here runs. The ruled words: docs/DASHBOARD_DESIGN_v1.md §16 → this block (copyproof LKP3, LKP6).
  var PHASE2_MINT_COPY = {
    // owner ruling 2026-11-30: Station III's sentence with phase 2 on, in place of the removed "vested to your address" one
    stationIII: "Connect, confirm, and the coin is yours — held for you in your own locker on Polygon.",
    vesting: "Every purchase made on this site is held in full in the buyer's own locker and released in 24 months from exchange listing. Purchases made before [date] keep their original terms: 15% at purchase and 85% vesting across the two years after listing.",
  };
  var MINT_RETIRED = {   // the exact pieces phase 2 removes (pinned so a rewording of the page cannot slip one past)
    earnsCard: "It Earns, Once Woken",
    stationIV: "Wake It",
    vestingNote: "Vested coin earns only after activation",
    stationIII: "Connect, confirm, and the coin is yours — vested to your address on Polygon. ",
    stations: "four stations · ",
  };
  function phase2On() { var L = mf().lockers; return lockersOn() && L.buy === true && !!L.claim && typeof L.buyFrom === "string" && L.buyFrom.trim() !== ""; }
  function phase2() {
    if (!phase2On()) return;
    var date = mf().lockers.buyFrom.trim();
    var rows = document.querySelectorAll(".terms .trow");
    for (var i = 0; i < rows.length; i++) {
      var k = rows[i].querySelector(".k"), v = rows[i].querySelector(".v");
      if (!k || !v || k.textContent.trim() !== "Vesting") continue;
      var first = v.firstChild;
      if (first && first.nodeType === 3 && /15% of each purchase arrives liquid/.test(first.nodeValue)) first.nodeValue = PHASE2_MINT_COPY.vesting.split("[date]").join(date);
      var small = v.querySelector("small");
      if (small && small.textContent.indexOf(MINT_RETIRED.vestingNote) === 0) small.parentNode.removeChild(small);
    }
    Array.prototype.forEach.call(document.querySelectorAll(".uses .use"), function (u) {
      var h = u.querySelector("h3"); if (h && h.textContent.trim() === MINT_RETIRED.earnsCard) u.parentNode.removeChild(u);
    });
    Array.prototype.forEach.call(document.querySelectorAll("#rite .rung"), function (r) {
      var h = r.querySelector("h3");
      if (h && h.firstChild && String(h.firstChild.nodeValue || "").trim() === MINT_RETIRED.stationIV) { r.parentNode.removeChild(r); return; }
      Array.prototype.forEach.call(r.querySelectorAll("p"), function (p) {
        var t = p.firstChild; if (t && t.nodeType === 3 && t.nodeValue.indexOf(MINT_RETIRED.stationIII) === 0) t.nodeValue = PHASE2_MINT_COPY.stationIII + " " + t.nodeValue.slice(MINT_RETIRED.stationIII.length);
      });
    });
    // the two remaining coin cards fill their row evenly on desktop (the page's own rule keeps one column under 821 px)
    var uses = document.querySelector(".mint-body .uses") || document.querySelector(".uses");
    if (uses && !document.getElementById("mint-uses-two")) {
      var st = document.createElement("style"); st.id = "mint-uses-two";
      st.textContent = "@media (min-width:821px){.mint-body .uses.uses-two,.uses.uses-two{grid-template-columns:repeat(2,1fr)}}";
      document.head.appendChild(st);
      uses.className += " uses-two";
    }
    var kick = document.querySelector("#rite .kicker");
    if (kick && kick.textContent.indexOf(MINT_RETIRED.stations) === 0) kick.textContent = kick.textContent.slice(MINT_RETIRED.stations.length);
  }

  function mount() {
    try { lockerNote(); } catch (e) { /* the page stands as it is */ }
    try { phase2(); } catch (e) { /* the page stands as it is */ }
    return readSale().then(paint, function () { /* the static fallback stands */ });
  }
  return { mount: mount, _paint: paint, _usd: usd, SEL: SEL };
})();
