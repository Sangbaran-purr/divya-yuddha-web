// THE PROCEEDS REPORT — public, wallet-free, chain-truth aggregates (M-F3).
// Reads DYCoinSale / VestingVault / HolderStaking / RoiRedemption. Every headline figure is a direct
// contract view; a few counts (buyers, total claimed, total redeemed) are tallied from event logs via the
// S5a chunked-getLogs pattern and are LABELLED as such. No wallet is ever required to view this page.
window.DYReport = (function () {
  var W = window.DYWallet;
  var FILE = window.DY_MF_CONFIG || { contracts: {}, readRpcUrl: null, deployBlock: 0 };
  var PLAYER = window.DY_CONFIG;
  var LS_KEY = "dymf::config"; // shared with the dashboard, so one override configures both
  var ethersRef = null;

  // ---- config (mirrors dashboard.js cfg(); report reads the same four contracts) ----
  function ov() { try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch (e) { return {}; } }
  function cfg() {
    var o = ov(), fc = FILE.contracts || {}, oc = o.contracts || {};
    return {
      dycoin: oc.dycoin || fc.dycoin || (PLAYER.contracts && PLAYER.contracts.dycoin) || null,
      vestingVault: oc.vestingVault || fc.vestingVault || null,
      holderStaking: oc.holderStaking || fc.holderStaking || null,
      roiRedemption: oc.roiRedemption || fc.roiRedemption || null,
      dycoinSale: oc.dycoinSale || fc.dycoinSale || null,
      readRpcUrl: o.readRpcUrl || FILE.readRpcUrl || null,
      readRpcUrlFallbacks: (o.readRpcUrlFallbacks || FILE.readRpcUrlFallbacks || []),
      logChunk: o.logChunk || FILE.logChunk || 3000,
      // S-LEDGER-FIX-4: a stored 0 / "" / null / undefined / non-numeric deployBlock counts as UNSET → file default rules; only a genuine positive integer wins (a stored 0 used to win and force a genesis full-chain scan).
      deployBlock: (function (v) { v = Number(v); return (Number.isFinite(v) && v > 0) ? v : (FILE.deployBlock || 0); })(o.deployBlock),
    };
  }

  var SALE_ABI = [
    "function currentRound() view returns (uint8)",
    "function presalePriceE18() view returns (uint256)",
    "function publicPriceE18() view returns (uint256)",
    "function presaleSold() view returns (uint256)",
    "function publicSold() view returns (uint256)",
    "function presaleCap() view returns (uint256)",
    "function publicCap() view returns (uint256)",
    "function usdtReceived() view returns (uint256)",
    "function usdcReceived() view returns (uint256)",
    "function polReceived() view returns (uint256)",
    "event Purchased(address indexed buyer, uint8 round, address asset, uint256 paid, uint256 usdE18, uint256 dycOut, uint256 liquid)",
  ];
  var VAULT_ABI = [
    "function totalVested() view returns (uint256)",
    "event Claimed(address indexed buyer, uint256 amount)",
  ];
  var POOL_ABI = [
    "function poolRemaining() view returns (uint256)",
    "function totalPoolIn() view returns (uint256)",
    "function totalAccrualOut() view returns (uint256)",
    "function totalCapacity() view returns (uint256)",
    "function POOL_AMOUNT() view returns (uint256)",
  ];
  // VEST-100-1 (phase 1, owner rulings 2026-11-27) — the locker figures. Read ONLY while mf-config.js `lockers.on` is true
  // AND the factory address is set; with the switch off nothing below runs and the page is byte-identical. Two figures,
  // both tallied from event logs and listed SEPARATELY from the sale: never added to buyers, USD received or DYC sold.
  //   • delivered outside the portal — the factory's Dropped events: the people (distinct `person`) and the DYC total.
  //   • held in lockers — per locker, DYC dropped in minus DYC paid out of it (DYC Transfer logs FROM the locker),
  //     never below 0 (a final release also pays DYC sent to the locker from outside).
  // LockerCreated is never read: a Locker is created by a drop or by its owner's openLocker, never by a purchase here.
  var LOCKER_DROP_ABI = ["event Dropped(address indexed person, address indexed locker, uint256 amount, bytes32 ref)"];
  var LOCKER_REPORT_COPY = {   // docs/DASHBOARD_DESIGN_v1.md §16 (the report); pinned by mp/copyproof.js
    note: "Coins delivered for payments made outside the portal are listed separately. They come from the treasury allocation and are locked, released in 24 months from exchange listing.",
    // the three labels: approved by the owner (VEST-100-1 part 3, 2026-11-28), pinned in §16 and by mp/copyproof.js
    people: "Delivered outside the portal — people",
    dyc: "Delivered outside the portal — DYC",
    held: "Held in lockers",
  };
  function lockersOn() { var L = FILE.lockers; return !!(L && L.on === true && L.factory); }
  // VEST-100-1 PHASE 2 — portal purchases into Lockers: its own switch inside the lockers block (phase 1 on AND `buy` true AND
  // the new Torana claim AND the go-live date set). On: buyers are counted as PEOPLE (a Locker maps to its person, read from
  // the factory's LockerCreated), "Held in lockers" includes what Locker purchases delivered, and the vault's sentence is the
  // ruled one below. The sale's own totals are never touched.
  function phase2On() { var L = FILE.lockers; return lockersOn() && L.buy === true && !!L.claim && typeof L.buyFrom === "string" && L.buyFrom.trim() !== ""; }
  var LOCKER_CREATED_TOPIC = null;   // keccak("LockerCreated(address,address)"), set once ethers is loaded
  var PHASE2_REPORT_COPY = {   // docs/DASHBOARD_DESIGN_v1.md §16; pinned by mp/copyproof.js ([date] = mf-config.js lockers.buyFrom)
    vault: "Since [date], every purchase made on this site is held in full in the buyer's own locker. Purchases made before [date] keep their original terms: 15% at purchase and 85% vesting across the two years after listing.",
  };
  // the factory's LockerCreated: locker (lowercase) -> its person (lowercase). null when the logs could not be read.
  function lockerOwners(provider) {
    var L = FILE.lockers, from = Number(L.deployBlock) > 0 ? Number(L.deployBlock) : 0;
    LOCKER_CREATED_TOPIC = LOCKER_CREATED_TOPIC || ethersRef.id("LockerCreated(address,address)");
    return provider.getBlockNumber().then(function (latest) {
      return scanLogs(provider, L.factory, [LOCKER_CREATED_TOPIC], from, latest).then(function (logs) {
        if (!logs) return null;
        var m = {};
        logs.forEach(function (l) { m[("0x" + l.topics[2].slice(26)).toLowerCase()] = ("0x" + l.topics[1].slice(26)).toLowerCase(); });
        return m;
      });
    }).catch(function () { return null; });
  }
  var DESK_ABI = [
    "function reserve() view returns (uint256)",
    "event Redeemed(address indexed user, uint256 dycAmount, uint256 usdtOut)",
  ];

  // ---- formatting ----
  function $(id) { return document.getElementById(id); }
  function esc(t) { return String(t).replace(/[&<>"']/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]; }); }
  function fmtUnits(v, dec, maxfrac) {
    if (v == null) return "—";
    try {
      var s = ethersRef.formatUnits(v, dec == null ? 18 : dec);
      var n = Number(s);
      return n.toLocaleString(undefined, { maximumFractionDigits: maxfrac == null ? 2 : maxfrac });
    } catch (e) { return "—"; }
  }
  function fmtDyc(v) { return fmtUnits(v, 18, 0); }
  function fmtUsd(v) { return fmtUnits(v, 6, 2); } // USDT/USDC 6-dec
  function fmtPol(v) { return fmtUnits(v, 18, 4); }
  function pctOf(part, whole) { return whole > 0n ? Number((part * 10000n) / whole) / 100 : 0; }
  function explorer() { return (PLAYER.chain.blockExplorerUrls && PLAYER.chain.blockExplorerUrls[0]) || ""; }
  function verify(addr, label) {
    if (!addr) return "";
    return "<a class='rep-verify' target='_blank' rel='noopener' href='" + explorer() + "/address/" + addr + "'>" +
      (label || "verify on-chain") + " ↗</a>";
  }
  // RPC-CLEANUP-1 (owner ruling 2026-10-30, docs/READ_ROAD_v1.md §2) — the ruled failure line for every section + its Try
  // again button (one delegated handler, wired in mount(), re-runs the whole report's reads).
  var RR_REPORT = "We couldn't load these figures right now — try again.";
  var TRY_AGAIN = "Try again";
  function repFail() {
    return "<div class='notlive'>" + RR_REPORT + " <button type='button' class='rep-retry try-again' style='background:none;border:1px solid currentColor;color:var(--gold-burnished, #d9a84e);border-radius:6px;padding:2px 10px;margin-left:6px;font:inherit;font-size:.9em;cursor:pointer'>" + TRY_AGAIN + "</button></div>";
  }
  function notLive(label) {
    return "<div class='notlive'><b>Not yet live</b>" + label +
      " will appear here the moment the contract is deployed. Nothing is wrong — the raise simply hasn't opened yet.</div>";
  }

  // Wallet-free reads (M-F4/b/c) — NEVER a wallet (public page). batchMaxCount:1 (M-F4b).
  // RPC-CLEANUP-1 (owner rulings 2026-10-30): ONE road for both — our own read proxy (mf-config readRpcUrl). The eth_call
  // aggregates and the getLogs scans (buyer count / claimed / redeemed) both ride it; no free public RPC remains.
  var PROXY_URL = "https://rpc.divyayuddha.games";
  var _provCache = {};
  function resetReadProvider() { _provCache = {}; }
  function buildProvider(tag, urls) {
    urls = (urls || []).filter(Boolean);
    if (!urls.length) urls = [PROXY_URL];   // RPC-CLEANUP-1: never MetaMask's suggested RPC (rpcUrls) as a read
    if (_provCache[tag]) return _provCache[tag];
    var net = { chainId: PLAYER.chain.id, name: "amoy" };
    var opts = { staticNetwork: true, batchMaxCount: 1 };
    var prov;
    if (urls.length === 1) prov = new ethersRef.JsonRpcProvider(urls[0], net, opts);
    else {
      var configs = urls.map(function (u, i) { return { provider: new ethersRef.JsonRpcProvider(u, net, opts), priority: i + 1, stallTimeout: 2500, weight: 1 }; });
      try { prov = new ethersRef.FallbackProvider(configs, net, { quorum: 1 }); } catch (e) { prov = configs[0].provider; }
    }
    _provCache[tag] = prov;
    return prov;
  }
  function readProvider() { var c = cfg(); return buildProvider("read", [c.readRpcUrl].concat(c.readRpcUrlFallbacks || [])); }
  // RPC-CLEANUP-1: the getLogs scans ride the SAME proxy (it serves a 10,000,000-block addressed scan) — one call per figure.
  function logProvider() { var c = cfg(); return buildProvider("log", [c.readRpcUrl]); }

  // ---- getLogs (S5a pattern): returns null on failure so a figure degrades to "—", never throws ----
  // RPC-CLEANUP-1: the chunk is the whole range on our proxy (logChunk 10,000,000). The safety net: a RANGE refusal
  // halves the chunk (down to SCAN_SPLIT_FLOOR) and re-reads; an "address not served" refusal shares -32602 but is not
  // a width problem, so it is never narrowed.
  var SCAN_SPLIT_FLOOR = 2000;
  function isRangeRefusal(e) {
    var s = (((e && e.shortMessage) || "") + " " + ((e && e.message) || "") + " " + ((e && e.error && e.error.message) || "") + " " + ((e && e.info && e.info.error && e.info.error.message) || "")).toLowerCase();
    if (s.indexOf("address not served") >= 0) return false;
    return /block range|range too wide|range is too|too many blocks|blocks? range|limited to|query returned more than|response size|too many results/.test(s);
  }
  function scanLogs(provider, address, topics, fromBlock, toBlock) {
    var chunk = cfg().logChunk || 10000000, out = [], from = fromBlock;
    function step() {
      if (from > toBlock) return Promise.resolve(out);
      var to = Math.min(from + chunk - 1, toBlock);
      return provider.getLogs({ address: address, topics: topics, fromBlock: from, toBlock: to })
        .then(function (logs) { out = out.concat(logs); from = to + 1; return step(); })
        .catch(function (e) {
          var span = to - from + 1;
          if (isRangeRefusal(e) && span > SCAN_SPLIT_FLOOR) { chunk = Math.max(SCAN_SPLIT_FLOOR, Math.floor(span / 2)); return step(); }
          return null; // the proxy refused or is down → this figure shows "—" (the page's plain unavailable state)
        });
    }
    return step();
  }

  // ============================ SECTIONS ============================
  function renderSale(provider) {
    var c = cfg(), b = $("sale-body"), chip = $("sale-chip");
    if (!c.dycoinSale) { b.innerHTML = notLive(" The token sale — round, price, DYC sold and total raised"); chip.textContent = ""; return Promise.resolve(); }
    var sale = new ethersRef.Contract(c.dycoinSale, SALE_ABI, provider);
    return Promise.all([
      sale.currentRound(), sale.presalePriceE18(), sale.publicPriceE18(),
      sale.presaleSold(), sale.publicSold(), sale.presaleCap(), sale.publicCap(),
      sale.usdtReceived(), sale.usdcReceived(), sale.polReceived(),
    ]).then(function (r) {
      var round = Number(r[0]), pPrice = r[1], qPrice = r[2];
      var pSold = r[3], qSold = r[4], pCap = r[5], qCap = r[6];
      var usdt = r[7], usdc = r[8], pol = r[9];
      var roundTxt = round === 1 ? "PRESALE OPEN" : round === 2 ? "PUBLIC OPEN" : "BETWEEN ROUNDS";
      chip.innerHTML = "<span class='buy-round " + (round === 2 ? "public" : "presale") + "'>" + roundTxt + "</span>";
      var totalSold = pSold + qSold;
      var p2 = phase2On(), owners = p2 ? lockerOwners(logProvider()) : null;   // VEST-100-1 PHASE 2 only
      var lk = lockersOn() ? (p2 ? owners.then(function (o) { return lockerFigures(logProvider(), c, o); }) : lockerFigures(logProvider(), c)) : null;   // VEST-100-1: only with the switch on
      var nb = p2 ? owners.then(function (o) { return o ? countBuyers(logProvider(), c, o) : null; }) : countBuyers(logProvider(), c);
      return (lk ? Promise.all([nb, lk]) : nb.then(function (n) { return [n, null]; })).then(function (rr) {
        var buyers = rr[0];
        b.innerHTML =
          "<div class='rep-figrow'><span>Current round</span><b>" + roundTxt + "</b></div>" +
          roundBlock("Presale", "$" + fmtUnits(pPrice, 18, 3), pSold, pCap) +
          roundBlock("Public", "$" + fmtUnits(qPrice, 18, 3), qSold, qCap) +
          "<div class='rep-big'><span class='rep-biglabel'>Total DYC sold</span><span class='rep-bigval'>" + fmtDyc(totalSold) + " <em>DYC</em></span></div>" +
          "<div class='rep-raised'>" +
            "<div class='rep-figrow'><span>Raised — USDT</span><b>" + fmtUsd(usdt) + "</b></div>" +
            "<div class='rep-figrow'><span>Raised — USDC</span><b>" + fmtUsd(usdc) + "</b></div>" +
            "<div class='rep-figrow'><span>Raised — POL</span><b>" + fmtPol(pol) + "</b></div>" +
          "</div>" +
          "<div class='rep-figrow'><span>Buyers <span class='rep-src'>from event logs</span></span><b>" + (buyers == null ? "—" : buyers) + "</b></div>" +
          "<div class='rep-verifyrow'>" + verify(c.dycoinSale, "Verify the sale contract") + "</div>" +
          (lk ? lockerBlock(rr[1]) : "");
      });
    }).catch(function () { b.innerHTML = repFail(); });
  }
  // VEST-100-1 — the separate block under the sale (switch on only). A figure that could not be read shows "—".
  function lockerBlock(f) {
    f = f || {};
    var src = " <span class='rep-src'>from event logs</span>";
    // part 3 fixes: the sentence is the page's explanatory text (the parchment of the page's own promise, not the dim
    // label gold), and a figure never breaks before its "DYC" on a phone (the label wraps instead)
    var fig = "<b style='white-space:nowrap'>";
    return "<div class='rep-lockers' style='margin-top:14px;padding-top:12px;border-top:1px solid rgba(217,168,78,.22)'>" +
      "<div class='rep-note' style='color:var(--parchment)'>" + LOCKER_REPORT_COPY.note + "</div>" +
      "<div class='rep-figrow'><span>" + LOCKER_REPORT_COPY.people + src + "</span>" + fig + (f.people == null ? "—" : f.people) + "</b></div>" +
      "<div class='rep-figrow'><span>" + LOCKER_REPORT_COPY.dyc + src + "</span>" + fig + (f.dropped == null ? "—" : fmtDyc(f.dropped) + " DYC") + "</b></div>" +
      "<div class='rep-figrow'><span>" + LOCKER_REPORT_COPY.held + src + "</span>" + fig + (f.held == null ? "—" : fmtDyc(f.held) + " DYC") + "</b></div>" +
      "</div>";
  }
  // VEST-100-1 — the two figures from the logs: the factory's Dropped, then DYC Transfers out of the lockers dropped into.
  var LOCKER_TOPIC_CHUNK = 50;   // locker addresses per Transfer scan (one OR'ed `from` topic list)
  function lockerFigures(provider, c, owners) {
    var L = FILE.lockers, from = Number(L.deployBlock) > 0 ? Number(L.deployBlock) : (c.deployBlock || 0);
    if (owners === null) return Promise.resolve({ people: null, dropped: null, held: null });   // PHASE 2: the lockers unread → "—"
    return provider.getBlockNumber().then(function (latest) {
      var iface = new ethersRef.Interface(LOCKER_DROP_ABI);
      // PHASE 2: what each Locker's own purchases delivered (the sale's Purchased with a Locker as its buyer), read once
      var bought = owners ? purchasesIntoLockers(provider, c, owners, from, latest) : Promise.resolve({});
      return Promise.all([scanLogs(provider, L.factory, [iface.getEvent("Dropped").topicHash], from, latest), bought]).then(function (both) {
        var logs = both[0], intoBuy = both[1];
        if (!logs || intoBuy === null) return { people: null, dropped: null, held: null };
        var people = {}, into = {}, dropped = 0n;
        logs.forEach(function (l) {
          var a; try { a = iface.parseLog(l).args; } catch (e) { return; }
          people[a.person.toLowerCase()] = 1;
          var k = a.locker.toLowerCase();
          into[k] = (into[k] || 0n) + a.amount;
          dropped += a.amount;
        });
        var res = { people: Object.keys(people).length, dropped: dropped, held: null };
        Object.keys(intoBuy).forEach(function (k) { into[k] = (into[k] || 0n) + intoBuy[k]; });   // PHASE 2: purchases are held too
        var lockers = Object.keys(into);
        if (!lockers.length) { res.held = 0n; return res; }
        if (!c.dycoin) return res;
        var tTopic = ethersRef.id("Transfer(address,address,uint256)"), out = {}, i = 0;
        function next() {
          if (i >= lockers.length) {
            var held = 0n;
            lockers.forEach(function (k) { var v = into[k] - (out[k] || 0n); if (v > 0n) held += v; });
            res.held = held;
            return res;
          }
          var part = lockers.slice(i, i + LOCKER_TOPIC_CHUNK); i += LOCKER_TOPIC_CHUNK;
          var fromTopics = part.map(function (a) { return ethersRef.zeroPadValue(a, 32); });
          return scanLogs(provider, c.dycoin, [tTopic, fromTopics], from, latest).then(function (tl) {
            if (!tl) return res;   // held stays "—"; the delivered figures still show
            tl.forEach(function (t) {
              var k = ("0x" + t.topics[1].slice(26)).toLowerCase();
              var v; try { v = BigInt(t.data); } catch (e) { return; }
              out[k] = (out[k] || 0n) + v;
            });
            return next();
          });
        }
        return next();
      });
    }).catch(function () { return { people: null, dropped: null, held: null }; });
  }
  // PHASE 2 — the DYC each Locker's purchases delivered: Purchased logs whose buyer is a Locker (topic1 ∈ the Lockers)
  function purchasesIntoLockers(provider, c, owners, from, latest) {
    var lockers = Object.keys(owners), out = {}, i = 0;
    if (!lockers.length || !c.dycoinSale) return Promise.resolve(out);
    var topic = ethersRef.id("Purchased(address,uint8,address,uint256,uint256,uint256,uint256)");
    var iface = new ethersRef.Interface(SALE_ABI);
    function next() {
      if (i >= lockers.length) return out;
      var part = lockers.slice(i, i + LOCKER_TOPIC_CHUNK); i += LOCKER_TOPIC_CHUNK;
      return scanLogs(provider, c.dycoinSale, [topic, part.map(function (a) { return ethersRef.zeroPadValue(a, 32); })], from, latest).then(function (logs) {
        if (!logs) return null;
        logs.forEach(function (l) { var a; try { a = iface.parseLog(l).args; } catch (e) { return; } var k = a.buyer.toLowerCase(); out[k] = (out[k] || 0n) + a.dycOut; });
        return next();
      });
    }
    return Promise.resolve(next());
  }
  function roundBlock(name, price, sold, cap) {
    var pct = pctOf(sold, cap);
    return "<div class='rep-round'>" +
      "<div class='rep-figrow'><span>" + name + " @ " + price + "</span><b>" + fmtDyc(sold) + " / " + fmtDyc(cap) + " DYC</b></div>" +
      "<div class='rep-bar'><span style='width:" + Math.min(100, pct).toFixed(2) + "%'></span></div>" +
      "<div class='rep-barpct'>" + pct.toFixed(2) + "% of cap sold</div>" +
      "</div>";
  }

  function countBuyers(provider, c, owners) {
    return provider.getBlockNumber().then(function (latest) {
      var topic = ethersRef.id("Purchased(address,uint8,address,uint256,uint256,uint256,uint256)");
      return scanLogs(provider, c.dycoinSale, [topic], c.deployBlock || 0, latest).then(function (logs) {
        if (!logs) return null;
        var set = {};
        if (owners) logs.forEach(function (l) { var b = ("0x" + l.topics[1].slice(26)).toLowerCase(); set[owners[b] || b] = 1; });   // PHASE 2: a Locker is its person
        else logs.forEach(function (l) { set[l.topics[1]] = 1; }); // topic1 = indexed buyer
        return Object.keys(set).length;
      });
    }).catch(function () { return null; });
  }

  function renderVault(provider) {
    var c = cfg(), b = $("vault-body");
    if (!c.vestingVault) { b.innerHTML = notLive(" The vesting vault — DYC locked over the two years after listing"); return Promise.resolve(); }
    var vault = new ethersRef.Contract(c.vestingVault, VAULT_ABI, provider);
    return Promise.all([vault.totalVested(), sumClaimed(logProvider(), c)]).then(function (r) {
      var vesting = r[0], claimed = r[1];
      b.innerHTML =
        "<div class='rep-big'><span class='rep-biglabel'>Currently vesting</span><span class='rep-bigval'>" + fmtDyc(vesting) + " <em>DYC</em></span></div>" +
        "<div class='rep-figrow'><span>Released &amp; claimed <span class='rep-src'>from event logs</span></span><b>" + (claimed == null ? "—" : fmtDyc(claimed) + " DYC") + "</b></div>" +
        (phase2On()
          ? "<div class='rep-note'>" + PHASE2_REPORT_COPY.vault.split("[date]").join(esc(FILE.lockers.buyFrom.trim())) + " Before listing, nothing has matured — released stays at zero.</div>"
          : "<div class='rep-note'>85% of every purchase vests linearly across the two years after exchange listing. Before listing, nothing has matured — released stays at zero.</div>") +
        "<div class='rep-verifyrow'>" + verify(c.vestingVault, "Verify the vault contract") + "</div>";
    }).catch(function () { b.innerHTML = repFail(); });
  }
  function sumClaimed(provider, c) {
    return provider.getBlockNumber().then(function (latest) {
      var topic = ethersRef.id("Claimed(address,uint256)");
      return scanLogs(provider, c.vestingVault, [topic], c.deployBlock || 0, latest).then(function (logs) {
        if (!logs) return null;
        var iface = new ethersRef.Interface(VAULT_ABI), tot = 0n;
        logs.forEach(function (l) { try { tot += iface.parseLog(l).args[1]; } catch (e) {} });
        return tot;
      });
    }).catch(function () { return null; });
  }

  function renderPool(provider) {
    var c = cfg(), b = $("pool-body");
    if (!c.holderStaking) { b.innerHTML = notLive(" The 150M reward pool — what remains and what it has paid"); return Promise.resolve(); }
    var pool = new ethersRef.Contract(c.holderStaking, POOL_ABI, provider);
    return Promise.all([pool.poolRemaining(), pool.totalAccrualOut(), pool.totalCapacity(), pool.POOL_AMOUNT()])
      .then(function (r) {
        var remaining = r[0], paid = r[1], capacity = r[2], size = r[3];
        var earning = capacity / 2n; // Σ live position principal (direct stakes + vested-registered ROI positions)
        var dailyOut = (earning * 4n) / 1000n; // 0.4%/day on every ROI-earning position — the M-F1 estimate basis
        var runway = dailyOut > 0n ? (remaining / dailyOut) : null;
        b.innerHTML =
          "<div class='rep-big'><span class='rep-biglabel'>Reward pool remaining</span><span class='rep-bigval'>" + fmtDyc(remaining) + " <em>DYC</em></span></div>" +
          "<div class='rep-bar'><span style='width:" + pctOf(remaining, size).toFixed(2) + "%'></span></div>" +
          "<div class='rep-barpct'>" + pctOf(remaining, size).toFixed(2) + "% of the 150,000,000 DYC pool</div>" +
          "<div class='rep-figrow'><span>Paid out as ROI so far</span><b>" + fmtDyc(paid) + " DYC</b></div>" +
          "<div class='rep-figrow'><span>Principal earning ROI</span><b>" + fmtDyc(earning) + " DYC</b></div>" +
          "<div class='rep-figrow'><span>Runway at the current pace</span><b>" + (runway == null ? "— (nothing earning yet)" : (runway.toString() + " days")) + "</b></div>" +
          "<div class='rep-note'>Runway is an estimate: pool remaining ÷ (0.4%/day on every ROI-earning position — direct stakes and vested-registered positions alike). It lengthens as ROI is redeemed back into the pool and shortens as more DYC starts earning.</div>" +
          "<div class='rep-verifyrow'>" + verify(c.holderStaking, "Verify the staking contract") + "</div>";
      }).catch(function () { b.innerHTML = repFail(); });
  }

  function renderDesk(provider) {
    var c = cfg(), b = $("desk-body");
    if (!c.roiRedemption) { b.innerHTML = notLive(" The redemption desk — the USDT reserve that cashes ROI out"); return Promise.resolve(); }
    var desk = new ethersRef.Contract(c.roiRedemption, DESK_ABI, provider);
    return Promise.all([desk.reserve(), sumRedeemed(logProvider(), c)]).then(function (r) {
      var reserve = r[0], red = r[1];
      b.innerHTML =
        "<div class='rep-big'><span class='rep-biglabel'>USDT reserve backing redemptions</span><span class='rep-bigval'>" + fmtUsd(reserve) + " <em>USDT</em></span></div>" +
        "<div class='rep-figrow'><span>Total redeemed — USDT paid <span class='rep-src'>from event logs</span></span><b>" + (red == null ? "—" : fmtUsd(red.usdt) + " USDT") + "</b></div>" +
        "<div class='rep-figrow'><span>Total redeemed — DYC returned to the pool <span class='rep-src'>from event logs</span></span><b>" + (red == null ? "—" : fmtDyc(red.dyc) + " DYC") + "</b></div>" +
        "<div class='rep-note'>The desk holds only USDT and moves no DYC. Redeeming ROI returns that DYC to the reward pool, so redemptions extend the pool's runway rather than draining it.</div>" +
        "<div class='rep-verifyrow'>" + verify(c.roiRedemption, "Verify the desk contract") + "</div>";
    }).catch(function () { b.innerHTML = repFail(); });
  }
  function sumRedeemed(provider, c) {
    return provider.getBlockNumber().then(function (latest) {
      var topic = ethersRef.id("Redeemed(address,uint256,uint256)");
      return scanLogs(provider, c.roiRedemption, [topic], c.deployBlock || 0, latest).then(function (logs) {
        if (!logs) return null;
        var iface = new ethersRef.Interface(DESK_ABI), dyc = 0n, usdt = 0n;
        logs.forEach(function (l) { try { var a = iface.parseLog(l).args; dyc += a[1]; usdt += a[2]; } catch (e) {} });
        return { dyc: dyc, usdt: usdt };
      });
    }).catch(function () { return null; });
  }

  // ============================ ORCHESTRATION ============================
  // M-F4b: auto-retry (rotating endpoints) on a network read failure; honest message, never "check the address".
  var reportRetry = 0, reportRetryTimer = null, MAX_REPORT_RETRY = 5;
  function scheduleReportRetry() {
    if (reportRetryTimer || reportRetry >= MAX_REPORT_RETRY) return;
    reportRetry++;
    reportRetryTimer = setTimeout(function () { reportRetryTimer = null; resetReadProvider(); refresh(); }, Math.min(1200 * reportRetry, 5000));
  }
  function refresh() {
    return W.loadEthers().then(function (e) {
      ethersRef = e;
      var provider = readProvider();
      var net = $("rep-net");
      return provider.getNetwork().then(function (n) {
        net.className = "net-chip ok";
        net.innerHTML = "◈ " + PLAYER.chain.name.replace(" Testnet", "") + " · block reads live";
        reportRetry = 0; // a live network read succeeded
      }).catch(function () {
        net.className = "net-chip";
        net.innerHTML = reportRetry < MAX_REPORT_RETRY ? "◈ network trouble — retrying…" : "◈ network unreachable";
        scheduleReportRetry();
      }).then(function () {
        return Promise.all([renderSale(provider), renderVault(provider), renderPool(provider), renderDesk(provider)]);
      }).then(function () {
        $("rep-updated").textContent = "read just now";
      });
    }).catch(function () {
      scheduleReportRetry();
      ["sale-body", "vault-body", "pool-body", "desk-body"].forEach(function (id) {
        $(id).innerHTML = repFail();
      });
    });
  }

  function mount() {
    document.addEventListener("click", function (e) {
      var t = e.target && e.target.closest ? e.target.closest(".rep-retry") : null;
      if (!t) return;
      e.preventDefault(); reportRetry = 0; resetReadProvider(); refresh();
    });
    refresh();
  }
  return { mount: mount, _refresh: refresh, _cfg: cfg };
})();
