/* ============================================================================
   DYAdmin — the Admin Drops dashboard (S5a). Owner-only minting instrument.
   Reuses DYWallet (connect/chain/ethers) + the treasury read idiom. Targets
   come from DY_ADMIN_CONFIG (NOT the player config.js). Runbook-law UI: every
   send carries an explicit gasLimit; every send is behind a confirm that states
   the count + destinations; a reverting row is surfaced human-readable and never
   halts a batch. The CHAIN enforces owner-only — this UI only reflects it.
   ========================================================================= */
window.DYAdmin = (function () {
  var PLAYER = window.DY_CONFIG; // chain + ethers CDN (shared infra)
  var FILE = window.DY_ADMIN_CONFIG || {};
  var LS_KEY = "dyadmin::config"; // distinct namespace; never collides with the game copy's dyw:: door-wipe (S5a follow-up)

  var ACCESS_ABI = [
    "function owner() view returns (address)",
    "function mint(address to) returns (uint256)",
    "function balanceOf(address) view returns (uint256)",
    "function authorizedMinters(address) view returns (bool)", // S-TORANA-1: the minter gate (owner-managed via setMinter)
    "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
    "error AlreadyHolds(address holder)",
    "error NotAuthorizedMinter(address caller)",
  ];
  var WAVE_ABI = [
    "function owner() view returns (address)",
    "function mint(address to, uint256 cardId) returns (uint256)",
    "event CardMinted(uint256 indexed tokenId, uint256 indexed cardId, address indexed to)",
    "error NotAuthorizedMinter(address caller)",
  ];
  // S9 — plain ERC-20 surface for the COIN DROPS panel (DYC sends from the connected admin wallet).
  var COIN_ABI = [
    "function transfer(address to, uint256 amount) returns (bool)",
    "function balanceOf(address) view returns (uint256)",
    "function decimals() view returns (uint8)",
    "function symbol() view returns (string)",
  ];

  // Explicit gas floors (runbook law). Amoy mints measure ~90k–130k; ~2x floor.
  var ACCESS_MINT_GAS = 300000;
  var WAVE_MINT_GAS = 300000;
  var COIN_XFER_GAS = 120000; // ERC-20 transfer ~51k–66k (fresh recipient); ~2x floor
  // GATE-FIX-1 — the getLogs block window is NO LONGER A CONSTANT. On 2026-09-23 drpc's free plan was measured
  // serving a maximum span of 101 blocks while its rejection text still SAYS "ranges over 10000 blocks are not
  // supported on free plan" — the text is stale, the cap is real, and a hardcoded 9999 makes every deep scan
  // unreachable (see docs/ARCHIVE_ROAD_2026-09-23.md). So the width is now a STARTING GUESS that the road
  // self-tunes DOWNWARD on a range-class rejection and remembers per endpoint for the session:
  //   • the start comes from the Configuration panel (`logChunk`), default LOG_CHUNK_START;
  //   • a range-class rejection halves it (never below LOG_CHUNK_FLOOR) and the SAME range is re-read in halves,
  //     so a caller always gets the events for the span it asked for, whatever it cost underneath;
  //   • the discovered width is remembered in `archiveSpans` (session memory, keyed by endpoint URL), so the
  //     owner's keyed endpoint keeps the wide start while drpc free settles at 78 after seven halvings.
  var LOG_CHUNK_START = 9999; // sane wide start — an archive endpoint with a real key accepts thousands
  var LOG_CHUNK_FLOOR = 50;   // never narrower than this; below it the scan is not worth issuing
  var archiveSpans = {};      // endpoint url -> discovered width (session only; a reload re-discovers)
  // RPC-CLEANUP-1 (owner rulings 2026-10-30) — THE CONSOLE'S DEFAULT HISTORY ROAD IS OUR OWN PROXY (dy-rpc → a keyed
  // provider, server-side), so every history panel works in ANY browser with no Read RPC URL set. The proxy serves an
  // addressed getLogs up to 10,000,000 blocks (MAX_LOG_SPAN, ruling E), so on it a panel starts at that width — the
  // whole history in one call — with no width discovery, no depth probe and no 120 ms pause between pieces. The owner's
  // Read RPC URL stays an override and keeps the adaptive road (configured start, discovery, pacing) it always had.
  var PROXY_URL = (PLAYER && PLAYER.chain && PLAYER.chain.readRpcUrls && PLAYER.chain.readRpcUrls[0]) || "https://rpc.divyayuddha.games";
  var PROXY_SPAN = 10000000;
  function isProxy(x) { return spanKeyOf(x) === PROXY_URL; }
  function startFor(k) { return k === PROXY_URL ? PROXY_SPAN : chunkStart(); }
  function pace(x) { return isProxy(x) ? Promise.resolve() : sleep(120); }   // the 120 ms courtesy is for keyed/free roads only
  function chunkStart() {
    var v = Number(cfg().logChunk);
    return Number.isFinite(v) && v >= LOG_CHUNK_FLOOR ? Math.floor(v) : LOG_CHUNK_START;
  }
  // Accepts a url string, a provider, or an ethers Contract (whose .runner is the provider) — see tamedProvider.
  function spanKeyOf(x) {
    if (!x) return "_";
    if (typeof x === "string") return x;
    if (x.__dyUrl) return x.__dyUrl;
    if (x.runner && x.runner.__dyUrl) return x.runner.__dyUrl;
    if (x.provider && x.provider.__dyUrl) return x.provider.__dyUrl;
    return "_";
  }
  function archiveSpan(x) { var k = spanKeyOf(x); return archiveSpans[k] || startFor(k); }
  // Halve the remembered width for this endpoint. Returns false when already at the floor (cannot shrink).
  // Narrow the remembered width after a refusal. `failedSpan` is the width that was actually REFUSED — the new
  // memory is half of THAT, never half of whatever the memory happens to hold. Measured the hard way: halving the
  // CURRENT memory on every refusal makes the width race to the floor, because one wide read fails at many levels
  // of the split below it and each level halved again (live drpc landed on 50 when its real cap is 101).
  function archiveSpanShrink(x, failedSpan) {
    var k = spanKeyOf(x), cur = archiveSpan(k);
    var next = Math.floor((failedSpan || cur) / 2);
    if (next < LOG_CHUNK_FLOOR) next = LOG_CHUNK_FLOOR;
    if (next > cur) next = cur;        // a refusal may never WIDEN the memory
    if (next >= cur) return false;
    archiveSpans[k] = next;
    return true;
  }
  // Learn upward from a success: a width that the endpoint actually served is known-good. Only ever raises a
  // memory that a refusal had already lowered, and never past the configured start.
  function archiveSpanConfirm(x, okSpan) {
    var k = spanKeyOf(x);
    if (archiveSpans[k] && archiveSpans[k] < okSpan && okSpan <= startFor(k)) archiveSpans[k] = okSpan;
  }
  function archiveSpanReset() { archiveSpans = {}; archiveIncapable = {}; } // Configuration save re-opens the question

  // GATE-FIX-1b — endpoints that cannot serve a USABLE width, remembered for the session so they are probed once
  // and then skipped. Field truth 2026-09-23: an Alchemy FREE url in READ RPC URL passes the depth probe (one
  // block is one block) and then refuses every width down to the floor, because the free tier caps eth_getLogs at
  // a TEN block range. GATE-FIX-1's old 128-block probe used to reject it by accident; when the probe became
  // depth-only that accidental protection was lost and the scan sat on "chunk 1/42239, retrying" forever.
  // Serving depth is not the same as being usable. An endpoint that cannot answer the floor is not an archive
  // road, it is a wall — so we name it, remember it, and take the next candidate.
  var archiveIncapable = {}; // url -> { capBlocks: number|null, detail: string }
  function isWidthIncapable(x) { return !!archiveIncapable[spanKeyOf(x)]; }
  function markWidthIncapable(x, capBlocks, detail) {
    archiveIncapable[spanKeyOf(x)] = { capBlocks: capBlocks, detail: detail || "" };
  }
  // Pull the cap the endpoint ITSELF states, so the panel can tell the owner a number instead of a shrug. Reads
  // the two wordings measured in the field; returns null when an endpoint refuses without saying how much it
  // allows (then the panel says "only very small reads" rather than inventing a figure).
  //   Alchemy free : "…eth_getLogs requests with up to a 10 block range…"        -> 10
  //   1rpc         : "eth_getLogs is limited to 0 - 50 blocks range"             -> 50
  // drpc's "ranges over 10000 blocks" is deliberately NOT read: that number is stale and false (its real cap is
  // 101, measured), and drpc is width-CAPABLE anyway, so this never runs for it.
  // KEY-SAFETY — the owner's READ RPC URL carries his paid credential in its path or query. It must never be
  // rendered, and that includes the console: devtools screenshots are the most-shared artefact in any debugging
  // session. Scheme + host only; everything that could be the key becomes "/…".
  function redactUrl(u) {
    try { var x = new URL(String(u)); return x.protocol + "//" + x.host + (x.pathname !== "/" || x.search ? "/…" : ""); }
    catch (e) { return "(configured endpoint)"; }
  }
  // The plain-words note the panel shows when the owner's own endpoint had to be skipped. No URL, no jargon, and
  // a NUMBER when the endpoint stated one — "only 10-block reads" tells the owner exactly what to fix.
  function ownerSkippedNote(url) {
    var rec = archiveIncapable[spanKeyOf(url)] || {};
    return { host: redactUrl(url), capBlocks: rec.capBlocks || null };
  }
  // GATE-FIX-1b — the sentence the owner reads when his own endpoint had to be skipped. It names the LIMIT and the
  // consequence, never the busy message (nothing is busy — his endpoint answered, it just answers too little) and
  // never the URL. `chunks` is the real cost on the road actually taken, so "slow" carries a number behind it.
  function ownerSkippedHtml(note, chunks) {
    var limit = note && note.capBlocks
      ? "allows only " + note.capBlocks + "-block reads"
      : "allows only very small reads";
    // RPC-CLEANUP-1: the road the console falls back to is now the site's own read proxy (one wide call), not a slow
    // free archive — so the sentence names it and no longer warns of thousands of chunks.
    return "<span class='bad'>Your READ RPC endpoint " + limit + "</span> — using the site's read proxy instead" +
      (chunks > 1 ? " (~" + chunks.toLocaleString() + " chunks)" : "") +
      ". A paid tier on your provider lifts this.";
  }
  function logWidthIncapable(url, cap, err) {
    console.error("[DY admin] READ RPC endpoint refuses usable getLogs widths — skipped for this session:", {
      endpoint: redactUrl(url), capBlocks: cap, floor: LOG_CHUNK_FLOOR,
      shortMessage: err && err.shortMessage, message: err && err.message,
    });
  }
  function rangeCapHint(e) {
    var s = errText(e);
    if (s.indexOf("ranges over") >= 0) return null; // the known-lying wording — never quote it at the owner
    var m = s.match(/limited to\s*\d+\s*-\s*(\d+)\s*blocks?/) || s.match(/up to (?:a\s*)?(\d+)\s*blocks?\s*range/) || s.match(/(\d+)\s*blocks?\s*range/);
    if (!m) return null;
    var n = Number(m[1]);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  var WAIT_CONFIRMS = 1;
  var WAIT_TIMEOUT_MS = 75000; // bound tx.wait — a never-mined/dropped tx must NEVER sit PENDING (S5a-FIX-2)
  var FEE_HEADROOM = 2n; // 2x headroom over the live base+priority fee signal (S5a-FIX-2); wallet override stays possible
  var RECENT_WINDOW = 500; // recent-only history fallback span (no readRpcUrl) — last N blocks, dodges archive gating (S5a-FIX-3)
  // S-LEDGER-FIX → RPC-CLEANUP-1 — the shared history endpoint: our own proxy (config.js readRpcUrls[0]). The free drpc
  // and publicnode roads are GONE (drpc's free getLogs span is ~100 blocks → the whole history was ~56,000 chunks; publicnode
  // prunes). The wallet node still serves the console's quick reads; it never serves history.
  var HISTORY_RPCS = [PROXY_URL];

  var owners = { access: null, wave: null }; // last-read on-chain owners
  var histLoaded = false;
  var coinMeta = null; // { decimals, symbol, balance } for the configured DYC token; null until read

  // ---------- config resolution: localStorage override > file ----------
  function override() {
    try {
      return JSON.parse(localStorage.getItem(LS_KEY)) || {};
    } catch (e) {
      return {};
    }
  }
  // S-WAVE-REGISTRY: the committed DY_WAVE_REGISTRY is the SOLE catalog base. A dyadmin::
  // localStorage `waveCards` entry is a TESTNET-ONLY override, layered per-cardId (stored wins);
  // when active it is announced LOUDLY (no-silent-defaults law). admin-config.js waveCards is
  // superseded and no longer read here.
  function mergeWaveCatalog(stored) {
    var base = (window.DY_WAVE_REGISTRY && DY_WAVE_REGISTRY.list) ? DY_WAVE_REGISTRY.list() : [];
    if (!stored || !stored.length) return base;
    var byId = {};
    base.forEach(function (w) { byId[Number(w.cardId)] = w; });
    stored.forEach(function (w) { if (w && w.cardId != null) byId[Number(w.cardId)] = w; }); // per-cardId override
    console.log("[DY admin] wave catalog: localStorage override ACTIVE — " + stored.length +
      " stored entr" + (stored.length === 1 ? "y" : "ies") + " layered over " + base.length +
      " registry card" + (base.length === 1 ? "" : "s") + " (testnet only).");
    var out = [];
    for (var k in byId) { if (Object.prototype.hasOwnProperty.call(byId, k)) out.push(byId[k]); }
    return out;
  }
  function cfg() {
    var o = override();
    var fc = FILE.contracts || {};
    return {
      accessNFT: o.accessNFT || fc.accessNFT || null,
      waveCardNFT: o.waveCardNFT || fc.waveCardNFT || null,
      dycoin: o.dycoin || fc.dycoin || null, // S9 — the DYC token for COIN DROPS (admin config, never config.js's frozen proxy)
      dycoinSale: o.dycoinSale || fc.dycoinSale || null, // M-F2 — the DYCoinSale (Approve Buyers EIP-712 domain + signer gate)
      dropDesk: o.dropDesk || fc.dropDesk || null, // M-F6 — the Drop Desk (coupon signing + cancel + figures)
      waveCardSale: o.waveCardSale || fc.waveCardSale || null, // LEG2 — WaveCardSale (Price Desk)
      waveCardMarket: o.waveCardMarket || fc.waveCardMarket || null, // LEG4 — WaveCardMarket (marketsOpen switch)
      vestingVault: o.vestingVault || fc.vestingVault || null, // M-F3 — Purchase Registry VESTED column
      // STORE-TRACK-1 — the PlayStore (the BUNDLE's contract, not the token sale). Its Bundled logs are the chain
      // side of the campaign answer; the player config owns the address and the birth block, so the console reads
      // the same two values the store itself speaks to.
      playStore: o.playStore || fc.playStore || (PLAYER.contracts && PLAYER.contracts.playStore) || null,
      playStoreDeployBlock: (function (v) { v = Number(v); return (Number.isFinite(v) && v > 0) ? v : (Number(PLAYER.playStoreDeployBlock) || 0); })(o.playStoreDeployBlock),
      holderStaking: o.holderStaking || fc.holderStaking || null, // M-F3 — Purchase Registry STAKED + REWARDS
      // S-LEDGER-FIX-4: a stored 0 / "" / null / undefined / non-numeric deployBlock counts as UNSET → file default rules; only a genuine positive integer wins (a stored 0 used to win and force a genesis full-chain scan).
      deployBlock: (function (v) { v = Number(v); return (Number.isFinite(v) && v > 0) ? v : (FILE.deployBlock || 0); })(o.deployBlock),
      readRpcUrl: o.readRpcUrl || FILE.readRpcUrl || null, // archive-capable RPC for HISTORY READS only (S5a-FIX-3)
      // GATE-FIX-1 — the STARTING getLogs width for the archive road. Sits beside the Read RPC URL because the two
      // are one decision: a keyed endpoint takes thousands, drpc free takes 101. Only the START is configured —
      // the scan self-tunes downward from here and remembers what the endpoint actually served.
      logChunk: (function (v) { v = Number(v); return Number.isFinite(v) && v >= LOG_CHUNK_FLOOR ? Math.floor(v) : (FILE.logChunk || LOG_CHUNK_START); })(o.logChunk),
      // S-ROBOT-COUPON-1: robot base URL + admin bearer for "Publish via robot" (coupon publishing). Token is
      // localStorage-only (this browser), NEVER admin-config.js / never committed. Full registry wiring stays its own task.
      robotUrl: o.robotUrl || FILE.robotUrl || null,
      robotToken: o.robotToken || null,
      // TORANA-AUTO-1 — ToranaIcoClaim (the Torana claims panel). The S-TORANA-1 USD bands are RETIRED: the rule now lives
      // in the contract (USD 100, presale + public), not in a console setting.
      toranaClaim: o.toranaClaim || fc.toranaClaim || (PLAYER.contracts && PLAYER.contracts.toranaClaim) || null,
      waveCards: mergeWaveCatalog(o.waveCards), // S-WAVE-REGISTRY: registry base + per-cardId localStorage testnet override
      source: o.accessNFT || o.waveCardNFT || o.dycoin ? "localStorage (this browser)" : "admin-config.js",
    };
  }
  function isConfigured(c) {
    return !!(c.accessNFT && c.waveCardNFT);
  }

  // ---------- helpers ----------
  function $(id) {
    return document.getElementById(id);
  }
  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }
  function sleep(ms) {
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  }
  // S-LEDGER-FIX-2 — a rate-limit / server-class error (distinct from isArchiveError's pruned/range class). drpc throttles
  // browser-origin traffic: a single labeled request can 429, and under the deep scan's burst it returns HTTP 5xx, which
  // ethers v6 surfaces as code "SERVER_ERROR" / shortMessage "server response 500". This class RETRIES the SAME endpoint
  // (the endpoint is fine, just busy) — it must NOT demote drpc to a pruned node.
  // Shared error-text flattener — isRateLimited / isRangeError / isArchiveError all judge the same string.
  function errText(e) {
    var s = "";
    try { s = JSON.stringify(e && (e.info || e.error || {})) + " " + ((e && e.message) || "") + " " + ((e && e.shortMessage) || ""); }
    catch (x) { s = (e && e.message) || ""; }
    return s.toLowerCase();
  }
  // GATE-FIX-1 — a WIDTH rejection: the endpoint refuses THIS SPAN, and would serve a narrower one. Distinct from
  // isArchiveError's DEPTH class (pruned history), which narrowing can never fix — so a pruned/-32701 answer is
  // explicitly excluded here. Measured shapes this must catch (2026-09-23):
  //   drpc  code 35   "ranges over 10000 blocks are not supported on free plan"   (stale text; real cap 101)
  //   1rpc  code -32602 "eth_getLogs is limited to 0 - 50 blocks range"
  function isRangeError(e) {
    if (!e) return false;
    var s = errText(e);
    if (s.indexOf("-32701") >= 0 || s.indexOf("pruned") >= 0) return false; // DEPTH, not width — never narrow for this
    if (s.indexOf("address not served") >= 0) return false;                 // RPC-CLEANUP-1: the proxy's -32602 for a stranger's address
    return (
      s.indexOf("block range") >= 0 ||
      s.indexOf("blocks range") >= 0 ||
      s.indexOf("ranges over") >= 0 ||
      s.indexOf("range is too") >= 0 ||
      s.indexOf("limited to") >= 0 ||
      s.indexOf("-32602") >= 0 ||
      s.indexOf("query returned more than") >= 0 ||
      s.indexOf("too many results") >= 0 ||
      (s.indexOf("range") >= 0 && s.indexOf("limit") >= 0)
    );
  }
  function isRateLimited(e) {
    if (!e) return false;
    if (e.code === "SERVER_ERROR") return true; // ethers v6 wraps an HTTP 5xx as SERVER_ERROR
    var s = ((e.shortMessage || "") + " " + (e.message || "")).toLowerCase();
    return (
      s.indexOf("server response 5") >= 0 || // HTTP 5xx (the observed "server response 500 Internal Server Error")
      s.indexOf("429") >= 0 || // Too Many Requests
      s.indexOf("too many requests") >= 0 || // worded rate-limit (note: isArchiveError also matches bare "too many" → catch isRateLimited FIRST)
      s.indexOf("upstream unavailable") >= 0 // RPC-CLEANUP-1: our proxy could not reach its provider — busy, retry, then the plain busy line
    );
  }
  // S-LEDGER-FIX-2 — retry a history read against the SAME endpoint on a rate-limit-class error, with exponential backoff
  // + jitter (~500ms, ~1200ms, ~2500ms → 4 attempts total). A NON-rate-limit error (archive/range/pruned) is thrown
  // immediately (no retry) so the caller can fail over or surface the archive message. Exhausted retries throw the last
  // rate-limit error → the caller's plain-words "busy" message (never the raw "server response 500").
  function withRetry(fn, onRetry) {
    // S-LEDGER-FIX-3: TRIMMED to 2 attempts (1 short retry). ethers' now-capped internal throttle (tamedProvider →
    // maxAttempts 2) handles the fast 429 retries; a fat outer budget compounds past the 75s scan deadline (S-LEDGER-FIX-3).
    var delays = [400];
    var i = 0;
    function go() {
      return fn().catch(function (e) {
        if (i < delays.length && isRateLimited(e)) {
          var base = delays[i++];
          if (onRetry) { try { onRetry(); } catch (x) {} } // progress voice: "chunk N/M, retrying"
          return sleep(base + Math.floor(Math.random() * base * 0.3)).then(go); // + up to 30% jitter
        }
        throw e;
      });
    }
    return go();
  }
  // GATE-FIX-1 — read ONE range, whatever it costs underneath. `read(a, b)` is the caller's own filter read; on a
  // range-class rejection this halves [a,b], remembers the narrower width for the endpoint, and re-reads BOTH
  // halves, combining the results. The caller therefore always receives the events for the exact span it asked
  // for and needs no restructuring — which is why all four archive panels adopt it in one line. Per-filter retry
  // is preserved (each piece rides withRetry). `combine` defaults to array concat; a caller whose read resolves
  // to something else (the Mint-History loop resolves to a PAIR of event arrays) passes its own combiner.
  // Sub-pieces are paced by the same 120ms courtesy the loops use.
  function readRangeAdaptive(url, read, a, b, onRetry, combine, deadlineAt) {
    var join = combine || function (l, r) { return l.concat(r); };
    if (deadlineAt && Date.now() > deadlineAt) { var d0 = new Error("scan deadline"); d0.__deadline = true; return Promise.reject(d0); }
    var askedSpan = b - a + 1;
    // If a refusal has already TAUGHT us this endpoint's width, do not ask for more and be refused again — walk
    // the range in known-good pieces. Without this every recursive call re-attempted its own full span first, so
    // the right-hand remainder of each split paid another doomed request at each level (measured: 295 reads for
    // one 9999-block chunk instead of ~135). An endpoint that has never refused has no learned width, so a
    // capable keyed endpoint still gets asked for the whole wide chunk exactly once.
    var learned = archiveSpans[spanKeyOf(url)];
    if (learned && askedSpan > learned) {
      var midK = a + learned - 1;
      return readRangeAdaptive(url, read, a, midK, onRetry, combine, deadlineAt).then(function (left) {
        return pace(url).then(function () {
          return readRangeAdaptive(url, read, midK + 1, b, onRetry, combine, deadlineAt).then(function (right) {
            return join(left, right);
          });
        });
      });
    }
    return withRetry(function () { return read(a, b); }, onRetry).then(function (evs) {
      archiveSpanConfirm(url, askedSpan);         // this width is known-good on this endpoint
      return evs;
    }, function (e) {
      if (!isRangeError(e)) throw e;              // not a width problem — the caller's funnel owns it
      if (askedSpan <= LOG_CHUNK_FLOOR) throw e;  // already as narrow as we tune — nothing left to try
      archiveSpanShrink(url, askedSpan);          // remember, relative to the width that was actually refused
      // Cut at the DISCOVERED width, not at a blind half. Once the first descent has learned what the endpoint
      // serves, the rest of a wide range is walked in known-good pieces instead of re-deriving the same answer by
      // binary descent on every branch — measured live, blind halving spent 255 requests on one 9999-block chunk.
      // Halving alone also steps straight over a cap of exactly 50 (1rpc), hence the floor clamp.
      var half = Math.floor(askedSpan / 2);
      var cut = Math.min(half, archiveSpan(url));
      if (cut < LOG_CHUNK_FLOOR) cut = LOG_CHUNK_FLOOR;
      if (cut >= askedSpan) cut = half;           // never fail to make progress
      var mid = a + cut - 1;
      return readRangeAdaptive(url, read, a, mid, onRetry, combine, deadlineAt).then(function (left) {
        return pace(url).then(function () {
          return readRangeAdaptive(url, read, mid + 1, b, onRetry, combine, deadlineAt).then(function (right) {
            return join(left, right);
          });
        });
      });
    });
  }

  // GATE-FIX-1 — learn the endpoint's width BEFORE the scan issues its first chunk. Without this the first chunk
  // is the configured wide start (9999), readRangeAdaptive walks it in ~128 narrow pieces, and — because a chunk
  // is the unit that gets CHECKPOINTED — nothing is banked until all 128 land. Measured live: 60 seconds spent
  // inside "chunk 1/225" with an empty checkpoint. The descent costs ~7 refusals (each one fast, they are refused
  // on sight, not computed) and leaves every later chunk right-sized and individually resumable.
  // An endpoint that accepts the wide start pays exactly ONE extra read and learns nothing it did not know.
  function discoverSpan(x, read, at) {
    if (isProxy(x)) return Promise.resolve(PROXY_SPAN);                      // RPC-CLEANUP-1: no discovery on our proxy
    if (archiveSpans[spanKeyOf(x)]) return Promise.resolve(archiveSpan(x)); // already learned this session
    function tryWidth(w) {
      return withRetry(function () { return read(at, at + w - 1); }).then(
        function () { archiveSpans[spanKeyOf(x)] = w; return w; },
        function (e) {
          if (!isRangeError(e)) throw e;            // depth / rate — not our question; the caller's funnel owns it
          var next = Math.floor(w / 2);
          if (next < LOG_CHUNK_FLOOR) next = LOG_CHUNK_FLOOR;
          if (next >= w) throw e;
          return sleep(120).then(function () { return tryWidth(next); });
        }
      );
    }
    return tryWidth(startFor(spanKeyOf(x)));
  }

  // GATE-FIX-1 — grow-only scan checkpoints, ported from the proven wallet.js treasury mechanism
  // (js/wallet.js ckptGet/ckptSet/HEAD_BUFFER) into the ADMIN namespace. Laws carried over verbatim:
  //   • resume at scannedTo + 1 (deployBlock on first run);
  //   • persist after EACH chunk, so an interrupted scan still advances the high-water mark;
  //   • HEAD_BUFFER — never bookmark the freshest window, because replica lag on a load-balanced public RPC can
  //     answer an empty getLogs for a block whose logs land moments later, and a bookmark past it is permanent;
  //   • GROW-ONLY BOTH WAYS — scannedTo never moves backwards and the accumulated totals are never dropped.
  // The stored value is wallets + USD only (zero-PII law): { scannedTo, totals: { "0x…": "<usdE18 string>" } }.
  var HEAD_BUFFER = 128;
  var CKPT_NS = "dyadmin::scan::"; // dyadmin:: — the admin surface's namespace; no public page reads it
  function ckptKey(kind, address) { return CKPT_NS + kind + "::" + String(address || "").toLowerCase(); }
  function ckptGet(key) {
    try { var v = window.localStorage.getItem(key); return v ? JSON.parse(v) : null; } catch (e) { return null; }
  }
  function ckptSet(key, obj) {
    try { window.localStorage.setItem(key, JSON.stringify(obj)); } catch (e) { /* private mode / quota — the scan still works, just not O(delta) */ }
  }
  // GROW-ONLY writer: refuses to move scannedTo backwards and merges (never replaces) the totals.
  function ckptAdvance(key, scannedTo, totals) {
    var prev = ckptGet(key) || {};
    var prevTo = Number(prev.scannedTo) || 0;
    if (!(scannedTo > prevTo)) return prevTo;     // never re-narrow
    var merged = prev.totals || {};
    for (var k in totals) { if (Object.prototype.hasOwnProperty.call(totals, k)) merged[k] = totals[k]; }
    ckptSet(key, { scannedTo: scannedTo, totals: merged });
    return scannedTo;
  }

  var SCAN_DEADLINE_FLOOR_MS = 75000; // the standing floor — nothing on the road runs unbounded
  var SCAN_DEADLINE_CEIL_MS = 600000; // and nothing runs forever either; a checkpointed scan resumes on re-run
  var SCAN_MS_PER_CHUNK = 400;        // measured 2026-09-23: ~242ms latency + the 120ms inter-chunk courtesy
  // GATE-FIX-1 — the deadline now SCALES with the work actually planned. A fixed 75s was sized when the scan was
  // 225 chunks wide; at the measured drpc width the same history is 22,195 chunks, so a constant is a guaranteed
  // false "busy". Floors at the historic 75s (never shorter than before) and ceils so the tab is never hostage.
  function scanDeadlineMs(fromBlock, latest, span) {
    var chunks = Math.max(1, Math.ceil((latest - fromBlock + 1) / Math.max(1, span || LOG_CHUNK_START)));
    var want = chunks * SCAN_MS_PER_CHUNK;
    return Math.max(SCAN_DEADLINE_FLOOR_MS, Math.min(SCAN_DEADLINE_CEIL_MS, want));
  }
  var SCAN_DEADLINE_MS = SCAN_DEADLINE_FLOOR_MS; // retained name: the floor, used where no span is known yet
  // S-LEDGER-FIX-3 — a JsonRpcProvider whose transport is TAMED: 12s per-request timeout (ethers' default is 300s) and the
  // internal 429 throttle capped at 2 attempts (ethers' default is 12, exponential-backoff to the 300s cap — the root cause
  // of the >5-min freeze, S-LEDGER-FIX-3 STEP-0). So a single history request can never grind past ~12s or silently retry 12×.
  function tamedProvider(url) {
    var req = new ethersRef.FetchRequest(url);
    req.timeout = 22000;   // RPC-CLEANUP-1: past dy-rpc's 20 s scan budget, so a slow scan meets the proxy's plain refusal, not ours
    req.setThrottleParams({ maxAttempts: 2 });
    var prov = new ethersRef.JsonRpcProvider(req, 137, { staticNetwork: true });
    prov.__dyUrl = url; // GATE-FIX-1: the adaptive-span memory is keyed by endpoint; stamping it here means a caller
                        // can hand readRangeAdaptive whatever it already holds (url, provider, or contract) — no
                        // signature threading through four different scan loops.
    return prov;
  }
  // S-LEDGER-FIX-3 — race a scan promise against a wall-clock deadline. On expiry, reject with a __deadline error (routed to
  // the busy message). The scan's own per-chunk `Date.now() > deadlineAt` guard stops issuing further chunks, so no orphaned
  // requests keep firing after expiry — at most the one in-flight request finishes (bounded by the 12s tamed timeout). A late
  // scan rejection after the deadline won is swallowed (no unhandled rejection).
  function raceDeadline(promise, deadlineAt) {
    var timer;
    var dl = new Promise(function (_res, rej) {
      timer = setTimeout(function () { var e = new Error("scan deadline"); e.__deadline = true; rej(e); }, Math.max(0, deadlineAt - Date.now()));
    });
    promise.catch(function () {});
    return Promise.race([promise.then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; }), dl]);
  }
  function txUrl(hash) {
    return PLAYER.chain.blockExplorerUrls[0] + "/tx/" + hash;
  }
  function shortAddr(a) {
    return window.DYWallet.shortAddr(a);
  }
  function eq(a, b) {
    return a && b && a.toLowerCase() === b.toLowerCase();
  }
  // RUNG4-FIX-1C — canonical-address guard. ethers.getAddress accepts a valid EIP-55 (or all-lower/all-upper)
  // address and RETURNS the checksummed form; it THROWS on a bad mixed-case checksum. A malformed address is a
  // CONFIG error, not a chain-busy or a wrong-wallet — never launder it into either. Returns the usable checksummed
  // address, or null (caller renders "address is malformed"). Requires ethersRef (call inside withEthers()).
  function validAddr(a) {
    if (!a) return null;
    try { return ethersRef.getAddress(a); } catch (e) { return null; }
  }

  function decodeErr(e) {
    if (e && e.code === "ACTION_REJECTED") return "signature rejected";
    if (e && e.revert && e.revert.name) {
      var n = e.revert.name;
      var args = e.revert.args || [];
      if (n === "AlreadyHolds") return "already holds an Access NFT (one per wallet)";
      if (n === "NotAuthorizedMinter") return "caller is not an authorized minter";
      // S-CLAIM-2B — creditRoi grant path
      if (n === "NotDebitor") return "this wallet isn't a registered debitor yet — the owner must call setDebitor(adminWallet) via the timelock before grants work (go-live step)";
      if (n === "ERC20InsufficientAllowance") return "approve DYC to the staking contract first (the approve step below)";
      if (n === "ERC20InsufficientBalance") return "this admin wallet doesn't hold enough DYC to fund this grant";
      if (n === "ZeroAmount") return "enter an amount above zero";
      return n + (args.length ? "(" + args.join(", ") + ")" : "");
    }
    if (e && e.reason) return e.reason;
    if (e && e.shortMessage) return e.shortMessage;
    return e && e.message ? String(e.message).slice(0, 90) : "reverted";
  }

  var ethersRef = null;
  function withEthers() {
    return window.DYWallet.loadEthers().then(function (ethers) {
      ethersRef = ethers;
      return ethers;
    });
  }
  function readProvider() {
    return new ethersRef.BrowserProvider(window.ethereum);
  }

  // S-LEDGER-FIX — pick an ARCHIVE-CAPABLE getLogs provider for deep-history reads (ledger + drop-history both ride
  // this). Candidate order: an owner-set Read RPC URL FIRST (honored ONLY if a deep-history probe at the deploy block
  // succeeds), then HISTORY_RPCS (drpc archive-capable, publicnode next). Each candidate is probed with a small
  // getLogs AT the deploy block whose span (128 blocks) exceeds the Alchemy 10-block cap and lands on possibly-pruned
  // history — so a range-capped or pruned endpoint is REJECTED here, before the real scan, and we fail over. Exhausting
  // every candidate rejects with an archive-class error so the caller surfaces isArchiveError's plain-words message,
  // never the raw ethers "could not coalesce error". Returns Promise<{ provider, url, fellBack }>. probeAddress bounds
  // the probe's result size (each surface passes its own contract).
  function historyProvider(probeAddress) {
    var c = cfg();
    var probeFrom = c.deployBlock || 0;
    var probeTo = probeFrom; // GATE-FIX-1: depth-only probe (1 block). Width is discovered by the scan, not gated here.
    var cands = [];
    if (c.readRpcUrl) cands.push(c.readRpcUrl);
    HISTORY_RPCS.forEach(function (u) { if (u !== c.readRpcUrl) cands.push(u); });
    var i = 0, fellBack = false, fellBackReason = null, ownerSkipped = null;
    function attempt() {
      if (i >= cands.length) {
        var e = new Error("archive: no getLogs endpoint served the deploy-block range probe");
        e.__archive = true; // marks the exhaustion so callers/ isArchiveError surface the plain-words message
        e.__ownerSkipped = ownerSkipped; // the panel still explains WHY the owner's endpoint was not used
        return Promise.reject(e);
      }
      var url = cands[i++];
      // GATE-FIX-1b — an endpoint already judged width-incapable this session is skipped WITHOUT a probe. This is
      // what stops the spin: without the memory, every panel (and every chunk) would re-discover the same wall.
      if (isWidthIncapable(url)) {
        if (c.readRpcUrl && url === c.readRpcUrl) { fellBack = true; fellBackReason = "width"; ownerSkipped = ownerSkippedNote(url); }
        return attempt();
      }
      // S-LEDGER-FIX-3: TAMED transport (12s timeout, throttle maxAttempts 2) + static network (Polygon 137, skips ethers'
      // chainId-detection round-trip that can flake into "could not coalesce error"). Covers the probe AND every chunk (the
      // scan rides this same provider), on both panels.
      var p = tamedProvider(url);
      // GATE-FIX-1 — the probe now asks ONE question: does this endpoint still HOLD the deep history? A single
      // block at the deploy block is the true archive test — a 1-block range cannot be "too wide", so a pruned
      // node answers -32701 and a real archive answers with logs (measured 2026-09-23: drpc passes, publicnode
      // prunes). The old probe asked TWO questions at once with a hardcoded 128-block span, and when drpc's free
      // width fell to 101 that probe started reading "not an archive" for an endpoint that serves the archive
      // perfectly — the whole GATE-FIX-1 fault. Width is no longer a gate here; the scan discovers it.
      var probe = { fromBlock: probeFrom, toBlock: probeFrom };
      if (probeAddress) probe.address = probeAddress;
      // S-LEDGER-FIX-2: a rate-limited probe RETRIES this same endpoint (withRetry) — drpc is busy, not incapable. If it is
      // STILL rate-limited after the retries, THROW (surface the plain-words "busy" message) — do NOT demote drpc to a
      // pruned node. Only a NON-rate-limit (archive/range/pruned) probe error means "can't serve deep history" → fail over.
      function accepted() { return { provider: p, url: url, fellBack: fellBack, fellBackReason: fellBackReason, ownerSkipped: ownerSkipped }; }
      // RPC-CLEANUP-1 — our proxy is an archive on a keyed provider and serves the full width (MAX_LOG_SPAN): no depth
      // probe, no width discovery — every panel's scan starts at once, in one wide call.
      if (url === PROXY_URL) return Promise.resolve(accepted());
      // GATE-FIX-1b — WIDTH is proven here too, right after depth, because a candidate is only usable if it can
      // answer BOTH questions. Discovery is one short descent and its answer is remembered per endpoint, so the
      // scan that follows pays nothing and every other panel inherits it. An endpoint that refuses even the floor
      // is marked incapable and we move on — the scan is never handed a wall to walk into.
      function proveWidth() {
        return discoverSpan(url, function (a, b) {
          var q = { fromBlock: a, toBlock: b };
          if (probeAddress) q.address = probeAddress;
          return p.getLogs(q);
        }, probeFrom).then(
          function (w) {
            if (w >= LOG_CHUNK_FLOOR) return accepted();
            return refuseWidth(new Error("discovered width " + w + " is under the floor"));
          },
          function (werr) {
            if (isRateLimited(werr)) throw werr; // busy, not incapable — same rule as the depth probe
            if (!isRangeError(werr)) return accepted(); // not a width verdict; let the scan's own funnel judge it
            return refuseWidth(werr);
          }
        );
      }
      function refuseWidth(werr) {
        var cap = rangeCapHint(werr);
        markWidthIncapable(url, cap, (werr && (werr.shortMessage || werr.message)) || "");
        logWidthIncapable(url, cap, werr);
        if (c.readRpcUrl && url === c.readRpcUrl) { fellBack = true; fellBackReason = "width"; ownerSkipped = ownerSkippedNote(url); }
        return attempt();
      }
      return withRetry(function () { return p.getLogs(probe); }).then(
        proveWidth,
        function (err) {
          if (isRateLimited(err)) throw err; // busy after retries → don't fail over to a pruned node; caller shows the busy message
          // GATE-FIX-1 — a WIDTH complaint is not a verdict on DEPTH. A 1-block probe cannot be too wide, so an
          // endpoint that still answers range-class here is describing its own caps, not its history. Keep it as a
          // DEPTH pass and let proveWidth decide whether it is usable (GATE-FIX-1b).
          if (isRangeError(err)) return proveWidth();
          if (c.readRpcUrl && url === c.readRpcUrl) { fellBack = true; fellBackReason = "depth"; } // owner URL can't serve deep history
          return attempt();
        }
      );
    }
    return attempt();
  }

  // (scope 2) size EIP-1559 fees from the live fee signal with FEE_HEADROOM. maxFeePerGas is a refundable ceiling;
  // the wallet still shows + can override these. The fee signal is read through the reliable publicnode provider
  // (a wallet RPC may serve weak/absent priority-fee data), and both fees are FLOORED so a send is never dropped
  // under a node minimum. This is a SHARED helper → it shapes every admin send.
  // ⚠ W3-MAINNET-1 GAS FLAG (admin-only; owner-review, not a launch blocker): these floors were tuned for Amoy
  //   (~25 gwei). On Polygon mainnet base fee runs far higher (~250+ gwei), so: (a) the primary path pays the full
  //   basis*HEADROOM as the tip — it SENDS but over-tips; (b) the fee-read-FAIL fallback (45/30) is below mainnet
  //   base and would be rejected. publicnode getFeeData is reliable so (b) is rare. Tune the mainnet gas strategy
  //   (separate tip vs ceiling) as an owner-reviewed follow-on; the wallet UI still shows + can override every send.
  var FEE_FLOOR_MAX = 45_000_000_000n; // 45 gwei — maxFeePerGas floor (see the mainnet gas flag above)
  var FEE_FLOOR_TIP = 30_000_000_000n; // 30 gwei — maxPriorityFeePerGas floor
  function feeFloor(ceil, prio) {
    if (ceil < FEE_FLOOR_MAX) ceil = FEE_FLOOR_MAX;
    if (prio < FEE_FLOOR_TIP) prio = FEE_FLOOR_TIP;
    if (ceil < prio) ceil = prio; // maxFee must be ≥ priority
    return { maxFeePerGas: ceil, maxPriorityFeePerGas: prio };
  }
  function feeOverrides(provider) {
    // signal from our read proxy (the wallet RPC lacks reliable priority-fee data); the `provider` arg is kept for
    // call-site compatibility but the fee READ no longer rides it — the FLOOR guarantees a valid tip regardless.
    return tamedProvider(PD_RPC)
      .getFeeData()
      .then(function (fd) {
        var gp = fd.gasPrice || 0n;
        var mf = fd.maxFeePerGas || 0n;
        var basis = gp > mf ? gp : mf; // whichever price signal is higher
        return feeFloor(basis * FEE_HEADROOM, basis * FEE_HEADROOM); // basis 0n → the explicit floor applies
      })
      .catch(function () {
        return feeFloor(0n, 0n); // fee read failed → the explicit 45/30 floor, NEVER {} (Amoy rejects sub-floor tips)
      });
  }

  // parse a checksummed address; returns normalized or null (invalid)
  function parseAddr(raw) {
    try {
      return ethersRef.getAddress(raw.trim());
    } catch (e) {
      return null;
    }
  }

  // ---------- GATE ----------
  function refreshGate() {
    var s = window.DYWallet.state;
    var banner = $("gate-banner");
    var c = cfg();
    setPanelsEnabled(false); // default locked; re-enabled only when proven owner
    // TORANA-AUTO-1: run the Torana claims gate FIRST so its dark/connect/switch state shows in ALL wallet states (an unset
    // claim contract is a config fact independent of connection). refreshToranaPanel handles each of those.
    refreshToranaPanel();
    refreshPriceDeskGate(); // LEG2 — like TORANA: runs in ALL wallet states (dark on null address, connect prompt, owner check)
    if (VD_ON) refreshVestedGate(); // VEST-100-1 part 3 — the Vested Drop panel (runs only while admin-config names the factory)

    if (!s.hasProvider) {
      banner.className = "banner warn";
      banner.innerHTML = "No wallet detected. This instrument needs a browser wallet (the owner key) to sign drops.";
      return;
    }
    if (!s.connected) {
      banner.className = "banner info";
      banner.innerHTML = 'Viewing is free; minting is owner-only, enforced by the chain. ' +
        '<button class="btn tiny" id="gate-connect">Connect wallet</button>';
      $("gate-connect").onclick = doConnect;
      return;
    }
    if (!s.chainOk) {
      banner.className = "banner warn";
      banner.innerHTML = "Wrong network. Cross to " + PLAYER.chain.name + " to drop. " +
        '<button class="btn tiny" id="gate-chain">Switch network</button>';
      $("gate-chain").onclick = function () {
        window.DYWallet.ensureChain().then(refreshGate).catch(function () {});
      };
      return;
    }
    // M-F2 Approve Buyers — INDEPENDENT gate (connected == sale.allowlistSigner), evaluated even if the NFT
    // collections are NOT CONFIGURED (the owner may approve buyers without touching the drop panels).
    refreshApprovePanel();

    // S-ADMIN-FIX1 — the money-stack panels (Coin Drops, Drop Desk, Grant Rewards) are governed by the connected
    // OWNER wallet on the right chain, NOT by the G12 NFT-address config (which only governs the Access/Wave drop
    // panels). Before this fix, drop/grant had NO enable path at all (only ever set false at line ~279) and coin was
    // reachable only inside the isConfigured() success branch — so the NOT-CONFIGURED short-circuit below left every
    // money button dead under a green "connected as owner" strip. The contract still enforces real authority on send.
    // RE-FREEZE Leg 2 (TORANA standard): the money-stack panels gate on ON-CHAIN authority read live from chain, NOT
    // the OWNER_WALLET constant (which now serves display/labels only — never a gate anywhere). Each panel is an
    // independent read; a failed/absent read leaves it DISABLED (never enable on a silent failure — busy-sentinel
    // principle). Coin Drops → connected holds the money-stack DYC; Drop Desk → DropDesk.dropSigner()==connected;
    // Grant → HolderStaking.isDebitor(connected). The contract still enforces real authority on every send.
    setPanelEnabled("drop", false);
    setPanelEnabled("grant", false);
    setPanelEnabled("coin", false);
    coinMeta = null;
    gateMoneyPanels(cfg(), s.address);

    if (!isConfigured(c)) {
      // Only the Access/Wave NFT drop panels need the G12 addresses; the money-stack panels above are already gated.
      banner.className = "banner info";
      banner.innerHTML = "<strong>Access/Wave drops:</strong> set the G12 AccessNFT + WaveCardNFT addresses in " +
        "Configuration to enable those two panels. Your money-stack panels (Approve, Registry, Coin, Drop Desk, " +
        "Grant) are governed by the connected wallet shown in the status strip above.";
      return;
    }

    // configured + connected + right chain → read owners, enable per-panel
    banner.className = "banner info";
    banner.innerHTML = "Reading ownership from chain…";
    withEthers()
      .then(function (ethers) {
        var provider = readProvider();
        var acc = new ethers.Contract(c.accessNFT, ACCESS_ABI, provider);
        var wav = new ethers.Contract(c.waveCardNFT, WAVE_ABI, provider);
        return Promise.all([
          acc.owner().catch(function () {
            return null;
          }),
          wav.owner().catch(function () {
            return null;
          }),
        ]);
      })
      .then(function (res) {
        owners.access = res[0];
        owners.wave = res[1];
        var me = s.address;
        var accMine = eq(owners.access, me);
        var wavMine = eq(owners.wave, me);
        renderGateTruth(me, accMine, wavMine);
        setPanelEnabled("access", accMine);
        setPanelEnabled("wave", wavMine);
        // Coin Drops is gated by the owner-wallet check above (S-ADMIN-FIX1), not NFT ownership — leave it as set.
        if ((accMine || wavMine) && !histLoaded) loadHistory();
      })
      .catch(function () {
        banner.className = "banner warn";
        banner.innerHTML = "Could not read owner() from the configured contracts. " +
          "Check the addresses in Configuration (are they on " + PLAYER.chain.name + "?).";
      });
  }

  function renderGateTruth(me, accMine, wavMine) {
    var banner = $("gate-banner");
    if (accMine && wavMine) {
      banner.className = "banner ok";
      banner.innerHTML = "You are the owner of both collections. Drops are enabled. " +
        '<span class="mono">' + shortAddr(me) + "</span>";
      return;
    }
    if (accMine || wavMine) {
      banner.className = "banner ok";
      banner.innerHTML = "You own " + (accMine ? "the Access collection" : "the Wave collection") +
        "; that panel is enabled. The other is owner-only.";
      return;
    }
    banner.className = "banner info";
    banner.innerHTML = "Connected as <span class='mono'>" + shortAddr(me) + "</span>, but not the owner of either " +
      "collection. Viewing is free; minting is owner-only, and the chain enforces it. " +
      "Owner (Access): <span class='mono'>" + (owners.access ? shortAddr(owners.access) : "—") + "</span>, " +
      "Owner (Wave): <span class='mono'>" + (owners.wave ? shortAddr(owners.wave) : "—") + "</span>.";
  }

  function setPanelsEnabled(on) {
    setPanelEnabled("access", on);
    setPanelEnabled("wave", on);
    setPanelEnabled("coin", on);
    setPanelEnabled("approve", on);
    setPanelEnabled("registry", on);
    setPanelEnabled("drop", on);
    setPanelEnabled("grant", on); // S-CLAIM-2B — grant panel gated like siblings (owner-connect)
  }
  function setPanelEnabled(kind, on) {
    var p = $("panel-" + kind);
    if (!p) return;
    p.querySelectorAll("input,textarea,select,button").forEach(function (n) {
      if (n.dataset.always === "1") return; // e.g. history refresh
      n.disabled = !on;
    });
    p.style.opacity = on ? "1" : "0.55";
  }

  function doConnect() {
    window.DYWallet
      .connect()
      .then(function (st) {
        if (!st.chainOk) return window.DYWallet.ensureChain();
      })
      .then(function () { renderStatusStrip(); refreshGate(); })
      .catch(function () { renderStatusStrip(); });
  }

  // S-ADMIN-CONNECT — pinned, always-visible status strip (independent of the per-collection gate banner). It is the
  // one control that is NEVER hidden: it always shows the connection state in plain words + a Connect button when
  // not connected, so the owner never faces dark panels with no explanation and no button.
  var OWNER_WALLET = "0xbab57f595b80318A79006Cd1f6Fde11464AaF86e"; // PROD_OWNER admin wallet (public)
  function renderStatusStrip() {
    var el = $("admin-status");
    if (!el) return;
    var s = window.DYWallet.state;
    if (!s.hasProvider) {
      el.className = "admin-status st-warn";
      el.textContent = "MetaMask not detected in this browser.";
      return;
    }
    if (!s.connected) {
      el.className = "admin-status st-info";
      el.innerHTML = "<span>Not connected.</span> <button id='status-connect'>Connect</button>";
      var b = $("status-connect");
      if (b) b.onclick = doConnect;
      return;
    }
    var me = s.address || "";
    if (me.toLowerCase() !== OWNER_WALLET.toLowerCase()) {
      el.className = "admin-status st-warn";
      el.innerHTML = "Connected as <span class='mono'>" + shortAddr(me) + "</span> — this is not the owner wallet. Panels stay locked.";
      return;
    }
    // owner connected — surface the network; wrong network is called out in red with the expected name.
    if (!s.chainOk) {
      el.className = "admin-status st-err";
      el.innerHTML = "Connected as owner <span class='mono'>" + shortAddr(me) + "</span> — <span class='st-red'>wrong network. Switch to "
        + PLAYER.chain.name + " (137).</span>";
      return;
    }
    el.className = "admin-status st-ok";
    el.innerHTML = "Connected as owner <span class='mono'>" + shortAddr(me) + "</span>. Network: " + PLAYER.chain.name + ".";
  }

  // ---------- the DROP engine (shared by single + batch, both panels) ----------
  // collect addresses from a single field + a textarea; validate; return {valid:[], invalid:[]}
  function collectAddrs(singleVal, batchVal) {
    var lines = [];
    if (singleVal && singleVal.trim()) lines.push(singleVal);
    if (batchVal) {
      batchVal.split(/\r?\n/).forEach(function (l) {
        if (l.trim()) lines.push(l);
      });
    }
    var valid = [];
    var invalid = [];
    var seen = {};
    lines.forEach(function (l) {
      var a = parseAddr(l);
      if (!a) {
        invalid.push(l.trim());
      } else if (seen[a.toLowerCase()]) {
        /* dedupe silently */
      } else {
        seen[a.toLowerCase()] = true;
        valid.push(a);
      }
    });
    return { valid: valid, invalid: invalid };
  }

  // build the confirm box; on confirm run sequential drops
  function prepareDrop(kind, opts) {
    // opts: { confirmEl, resultsEl, singleEl, batchEl, cardId, cardLabel }
    return withEthers().then(function () {
      var set = collectAddrs(opts.singleEl.value, opts.batchEl.value);
      var confirm = opts.confirmEl;
      confirm.innerHTML = "";
      if (!set.valid.length) {
        confirm.appendChild(el("div", "q", "No valid addresses to drop to." +
          (set.invalid.length ? " (" + set.invalid.length + " invalid line(s).)" : "")));
        return;
      }
      if (P2_ON && kind === "access") {
        // VEST-100-1 PHASE 2: a deployed locker cannot hold a Torana — refused with a plain reason, before anything is signed
        return Promise.all(set.valid.map(function (a) { return p2Factory().isLocker(a).catch(function () { return false; }); })).then(function (isL) {
          var lockers = set.valid.filter(function (a, i) { return isL[i]; });
          if (!lockers.length) return showDrop(kind, opts, set, confirm);
          set.valid = set.valid.filter(function (a, i) { return !isL[i]; });
          var ref = el("div", "q acc-locker-refused", "<span class='bad'>Refused</span> — " + lockers.map(function (a) { return "<span class='mono'>" + a + "</span>"; }).join(", ") + ": " + P2_COPY.accessLocker + ".");
          confirm.appendChild(ref);
          if (!set.valid.length) return;
          return showDrop(kind, opts, set, confirm);
        });
      }
      return showDrop(kind, opts, set, confirm);
    });
  }
  function showDrop(kind, opts, set, confirm) {
    {
      var dest = kind === "wave" ? "wave card " + opts.cardLabel : "an Access NFT";
      var q = el("div", "q", "Drop " + dest + " to <b>" + set.valid.length + "</b> address" +
        (set.valid.length === 1 ? "" : "es") +
        (set.invalid.length ? " — <b>" + set.invalid.length + "</b> invalid line(s) will be skipped" : "") + ":");
      confirm.appendChild(q);
      var list = el("div", "mono");
      list.style.margin = "0.4rem 0 0.2rem";
      list.innerHTML = set.valid
        .map(function (a) {
          return a;
        })
        .join("<br>");
      confirm.appendChild(list);
      if (set.invalid.length) {
        var inv = el("div", null, "Skipped (invalid): " + set.invalid.map(function (x) {
          return "<span class='pill invalid'>" + (x.length > 18 ? x.slice(0, 18) + "…" : x) + "</span>";
        }).join(" "));
        inv.style.margin = "0.4rem 0";
        inv.style.fontSize = "0.78rem";
        confirm.appendChild(inv);
      }
      var actions = el("div", "row-actions");
      var go = el("button", "btn primary", "Sign &amp; send " + set.valid.length);
      var cancel = el("button", "btn", "Cancel");
      actions.appendChild(go);
      actions.appendChild(cancel);
      confirm.appendChild(actions);
      cancel.onclick = function () {
        confirm.innerHTML = "";
      };
      go.onclick = function () {
        go.disabled = true;
        cancel.disabled = true;
        runDrop(kind, opts.cardId, set.valid, opts.resultsEl).then(function () {
          confirm.innerHTML = "";
          histLoaded = false;
          loadHistory();
        });
      };
    }
  }

  function runDrop(kind, cardId, addrs, resultsEl) {
    var c = cfg();
    var provider = readProvider();
    return provider.getSigner().then(function (signer) {
      var addr = kind === "access" ? c.accessNFT : c.waveCardNFT;
      var abi = kind === "access" ? ACCESS_ABI : WAVE_ABI;
      var contract = new ethersRef.Contract(addr, abi, signer);

      // build the live results table
      resultsEl.innerHTML = "";
      var table = el("table", "grid");
      table.innerHTML = "<thead><tr><th>#</th><th>To</th><th>Status</th><th>Detail / Tx</th></tr></thead>";
      var tb = el("tbody");
      table.appendChild(tb);
      resultsEl.appendChild(table);
      var summary = el("div", "summary");
      resultsEl.appendChild(summary);

      var rows = addrs.map(function (a, i) {
        var tr = el("tr");
        tr.innerHTML = "<td>" + (i + 1) + "</td><td class='addr'>" + shortAddr(a) + "</td>" +
          "<td><span class='pill pending'>pending</span></td><td class='detail'>—</td>";
        tb.appendChild(tr);
        return tr;
      });

      // size fees once from live gas (scope 2) — a stale-priced send is what got dropped before
      return feeOverrides(provider).then(function (feeOv) {
        var ok = 0;
        var bad = 0;
        // sequential — a failed row never halts the batch
        var chain = Promise.resolve();
        addrs.forEach(function (a, i) {
          chain = chain.then(function () {
            return dropOne(contract, kind, a, cardId, feeOv).then(function (r) {
              var stCell = rows[i].querySelector(".pill").parentNode;
              var dCell = rows[i].querySelector(".detail");
              if (r.status === "success") {
                ok++;
                stCell.innerHTML = "<span class='pill success'>success</span>";
                dCell.innerHTML = "<a class='txlink' target='_blank' rel='noopener' href='" + txUrl(r.hash) + "'>" +
                  r.hash.slice(0, 10) + "… ↗</a>";
              } else {
                bad++;
                // r.status ∈ revert | dropped | fail — each has its own pill (no more silent PENDING)
                stCell.innerHTML = "<span class='pill " + r.status + "'>" + r.status + "</span>";
                dCell.innerHTML = r.detail +
                  (r.hash ? " · <a class='txlink' target='_blank' rel='noopener' href='" + txUrl(r.hash) +
                    "'>tx ↗</a>" : "");
              }
              summary.innerHTML = "Progress: <b class='good'>" + ok + "</b> success · <b class='bad'>" + bad +
                "</b> unresolved · " + (addrs.length - ok - bad) + " remaining.";
            });
          });
        });
        return chain.then(function () {
          summary.innerHTML = "Done: <b class='good'>" + ok + "</b> success · <b class='bad'>" + bad +
            "</b> failed/unconfirmed, of " + addrs.length + ".";
        });
      });
    });
  }

  // one mint: pre-simulate (surface revert reason without spending), then send with explicit gas.
  function dropOne(contract, kind, to, cardId, feeOv) {
    var sim = kind === "access" ? contract.mint.staticCall(to) : contract.mint.staticCall(to, cardId);
    return sim
      .then(function () {
        var ov = { gasLimit: kind === "access" ? ACCESS_MINT_GAS : WAVE_MINT_GAS };
        if (feeOv && feeOv.maxFeePerGas != null) {
          ov.maxFeePerGas = feeOv.maxFeePerGas;
          ov.maxPriorityFeePerGas = feeOv.maxPriorityFeePerGas;
        }
        var send = kind === "access" ? contract.mint(to, ov) : contract.mint(to, cardId, ov);
        // `send` resolves once the WALLET submits the tx; then wait for it to mine — BOUNDED (no PENDING-forever).
        return send.then(function (tx) {
          return tx
            .wait(WAIT_CONFIRMS, WAIT_TIMEOUT_MS)
            .then(function (rc) {
              if (rc && rc.status === 1) return { status: "success", hash: tx.hash };
              return { status: "revert", detail: "reverted on-chain", hash: tx.hash }; // mined, status 0
            })
            .catch(function (we) {
              // wait-phase: replaced/cancelled, or timed out (never mined). MUST resolve, never hang on PENDING.
              if (we && we.code === "TRANSACTION_REPLACED") {
                if (we.receipt && we.receipt.status === 1) {
                  return { status: "success", hash: (we.replacement && we.replacement.hash) || tx.hash };
                }
                if (we.reason === "cancelled") return { status: "dropped", detail: "cancelled in wallet", hash: tx.hash };
                return {
                  status: "dropped",
                  detail: "replaced (" + (we.reason || "repriced") + ") — check wallet",
                  hash: (we.replacement && we.replacement.hash) || tx.hash,
                };
              }
              return {
                status: "dropped",
                detail: "not mined in " + Math.round(WAIT_TIMEOUT_MS / 1000) +
                  "s (gas too low or dropped) — speed up / resubmit in your wallet",
                hash: tx.hash,
              };
            });
        });
      })
      .catch(function (e) {
        // pre-sim staticCall revert (AlreadyHolds etc.) or the wallet rejected the signature
        if (e && e.code === "ACTION_REJECTED") return { status: "fail", detail: "signature rejected in wallet" };
        return { status: "revert", detail: decodeErr(e), hash: e && e.transactionHash };
      });
  }

  // ---------- COIN DROPS (S9) — plain ERC-20 DYC sends from the connected admin wallet ----------
  function trimNum(s) {
    // trim trailing zeros from a formatUnits string for display (150.0 -> 150, 1.500 -> 1.5)
    if (s.indexOf(".") < 0) return s;
    return s.replace(/\.?0+$/, "");
  }

  // RE-FREEZE Leg 2 — gate the three money-stack panels on LIVE on-chain authority (replaces the OWNER_WALLET-constant
  // gate). Three independent reads; each defaults the panel OFF and only enables on a positive chain answer. A read
  // failure/absent-config leaves the panel disabled — we never enable on a silent failure (busy-sentinel principle).
  // DROP_DESK_ABI / STAKE_GRANT_ABI / COIN_ABI are module-level and assigned before this ever runs (call-time only).
  function gateMoneyPanels(c, me) {
    if (!me) return;
    // Coin Drops (3): the real precondition to a DYC transfer is HOLDING the money-stack DYC — a live balance read.
    // balance 0 or an unreadable token → off. On a positive balance, loadCoinMeta fills decimals/symbol/balance.
    if (c.dycoin) {
      withEthers().then(function () {
        return new ethersRef.Contract(c.dycoin, COIN_ABI, readProvider()).balanceOf(me);
      }).then(function (bal) {
        if (bal && bal > 0n) { setPanelEnabled("coin", true); withEthers().then(loadCoinMeta).catch(function () {}); }
        else { setPanelEnabled("coin", false); coinMeta = null; }
      }).catch(function () { setPanelEnabled("coin", false); coinMeta = null; });
    }
    // Drop Desk (8): DropDesk.dropSigner() == connected — the on-chain EIP-712 coupon-signing authority.
    if (c.dropDesk) {
      withEthers().then(function () {
        return new ethersRef.Contract(c.dropDesk, DROP_DESK_ABI, readProvider()).dropSigner();
      }).then(function (signer) {
        setPanelEnabled("drop", eq(signer, me));
      }).catch(function () { setPanelEnabled("drop", false); });
    }
    // Grant (9): HolderStaking.isDebitor(connected) — the on-chain grant authority (owner registers it via the timelock).
    if (c.holderStaking) {
      withEthers().then(function () {
        return new ethersRef.Contract(c.holderStaking, STAKE_GRANT_ABI, readProvider()).isDebitor(me);
      }).then(function (ok) {
        setPanelEnabled("grant", !!ok);
      }).catch(function () { setPanelEnabled("grant", false); });
    }
  }

  // read the DYC token's decimals/symbol/balance once the panel is enabled (never hardcode decimals blindly)
  function loadCoinMeta() {
    var c = cfg();
    var me = window.DYWallet.state.address;
    var bal = $("coin-balance");
    var token = new ethersRef.Contract(c.dycoin, COIN_ABI, readProvider());
    return Promise.all([
      token.decimals().catch(function () { return null; }),
      token.symbol().catch(function () { return "DYC"; }),
      token.balanceOf(me).catch(function () { return null; }),
    ]).then(function (r) {
      if (r[0] == null || r[2] == null) {
        // token unreadable at this address → keep the panel disabled rather than risk a wrong-decimals send
        coinMeta = null;
        setPanelEnabled("coin", false);
        if (bal) bal.innerHTML = "<span class='bad'>Could not read a DYC token at " + shortAddr(c.dycoin) +
          " — check the DYC address in Configuration.</span>";
        return;
      }
      coinMeta = { decimals: Number(r[0]), symbol: r[1] || "DYC", balance: r[2] };
      if (bal) bal.innerHTML = "Your balance: <b>" + trimNum(ethersRef.formatUnits(r[2], coinMeta.decimals)) +
        " " + coinMeta.symbol + "</b>";
    });
  }

  function refreshCoinBalance() {
    if (!coinMeta) return loadCoinMeta();
    var c = cfg();
    var me = window.DYWallet.state.address;
    var token = new ethersRef.Contract(c.dycoin, COIN_ABI, readProvider());
    return token.balanceOf(me).then(function (b) {
      coinMeta.balance = b;
      var bal = $("coin-balance");
      if (bal) bal.innerHTML = "Your balance: <b>" + trimNum(ethersRef.formatUnits(b, coinMeta.decimals)) +
        " " + coinMeta.symbol + "</b>";
    }).catch(function () {});
  }

  // parse a human amount ("150", "1.5") to wei via coinMeta.decimals; null if malformed or <= 0
  function parseAmt(raw) {
    var s = (raw == null ? "" : String(raw)).trim();
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    try {
      var wei = ethersRef.parseUnits(s, coinMeta.decimals);
      if (wei <= 0n) return null;
      return { wei: wei, human: trimNum(s) };
    } catch (e) {
      return null;
    }
  }

  // collect sends from the single fields + the CSV batch; validate every one, tag bad lines with numbers
  function collectSends(singleAddr, singleAmt, batchVal) {
    var rows = [];
    if ((singleAddr && singleAddr.trim()) || (singleAmt && singleAmt.trim())) {
      rows.push({ n: "single", rawAddr: singleAddr, rawAmt: singleAmt, raw: (singleAddr || "") + ", " + (singleAmt || "") });
    }
    if (batchVal) {
      batchVal.split(/\r?\n/).forEach(function (l, i) {
        if (!l.trim()) return;
        var parts = l.split(/[,\t]/);
        rows.push({ n: i + 1, rawAddr: parts[0], rawAmt: parts[1], raw: l.trim() });
      });
    }
    var valid = [];
    var invalid = [];
    rows.forEach(function (r) {
      var a = r.rawAddr != null ? parseAddr(r.rawAddr) : null;
      var amt = parseAmt(r.rawAmt);
      if (!a || !amt) {
        var why = !a && !amt ? "bad address & amount" : !a ? "bad address" : "bad amount";
        invalid.push({ n: r.n, text: r.raw, why: why });
      } else {
        valid.push({ to: a, wei: amt.wei, human: amt.human });
      }
    });
    return { valid: valid, invalid: invalid };
  }

  // build the coin confirm box: block on ANY bad line (money — stricter than the NFT skip); show total + balance
  function prepareCoinDrop() {
    return withEthers().then(function () {
      var confirm = $("coin-confirm");
      confirm.innerHTML = "";
      if (!coinMeta) {
        confirm.appendChild(el("div", "q", "DYC token not read yet — refresh balance or check the address in Configuration."));
        return;
      }
      var set = collectSends($("coin-addr").value, $("coin-amt").value, $("coin-batch").value);

      // BLOCK: every line must be clean before any send is offered
      if (set.invalid.length) {
        confirm.appendChild(el("div", "q", "<b>" + set.invalid.length + "</b> line(s) need fixing — the batch is blocked " +
          "until every line is clean (fix or remove them):"));
        var ul = el("div", "mono");
        ul.style.margin = "0.4rem 0";
        ul.innerHTML = set.invalid.map(function (x) {
          var t = x.text.length > 42 ? x.text.slice(0, 42) + "…" : x.text;
          return "line " + x.n + " — <span class='pill invalid'>" + x.why + "</span> " + t;
        }).join("<br>");
        confirm.appendChild(ul);
        return;
      }
      if (!set.valid.length) {
        confirm.appendChild(el("div", "q", "Nothing to send — enter a recipient + amount, or batch lines."));
        return;
      }

      var total = set.valid.reduce(function (s, r) { return s + r.wei; }, 0n);
      var totalHuman = trimNum(ethersRef.formatUnits(total, coinMeta.decimals));
      var balWei = coinMeta.balance != null ? coinMeta.balance : 0n;
      var balHuman = trimNum(ethersRef.formatUnits(balWei, coinMeta.decimals));

      confirm.appendChild(el("div", "q", "Send DYC to <b>" + set.valid.length + "</b> address" +
        (set.valid.length === 1 ? "" : "es") + " — total <b>" + totalHuman + " " + coinMeta.symbol + "</b>:"));
      var list = el("div", "mono");
      list.style.margin = "0.4rem 0";
      list.innerHTML = set.valid.map(function (r) {
        return "Send <b>" + r.human + " " + coinMeta.symbol + "</b> to " + r.to +
          "<br><span style='color:var(--gold-aged)'>&nbsp;&nbsp;raw: " + r.wei.toString() + " wei</span>";
      }).join("<br>");
      confirm.appendChild(list);

      var balLine = el("div", null, "Your balance: <b>" + balHuman + " " + coinMeta.symbol + "</b>");
      balLine.style.margin = "0.35rem 0";
      balLine.style.fontSize = "0.82rem";
      confirm.appendChild(balLine);

      // insufficient balance blocks BEFORE any pre-sim/send
      if (total > balWei) {
        confirm.appendChild(el("div", "q", "<span class='bad'>Insufficient balance</span> — need " + totalHuman +
          ", have " + balHuman + " " + coinMeta.symbol + ". Reduce the amount or top up the wallet."));
        return;
      }

      var actions = el("div", "row-actions");
      var go = el("button", "btn primary", "Sign &amp; send " + set.valid.length);
      var cancel = el("button", "btn", "Cancel");
      actions.appendChild(go);
      actions.appendChild(cancel);
      confirm.appendChild(actions);
      cancel.onclick = function () {
        confirm.innerHTML = "";
      };
      go.onclick = function () {
        go.disabled = true;
        cancel.disabled = true;
        runCoinDrop(set.valid, $("coin-results")).then(function () {
          confirm.innerHTML = "";
          refreshCoinBalance();
        });
      };
    });
  }

  function runCoinDrop(sends, resultsEl) {
    var c = cfg();
    var provider = readProvider();
    return provider.getSigner().then(function (signer) {
      var token = new ethersRef.Contract(c.dycoin, COIN_ABI, signer);

      resultsEl.innerHTML = "";
      var table = el("table", "grid");
      table.innerHTML = "<thead><tr><th>#</th><th>To</th><th>Amount</th><th>Status</th><th>Detail / Tx</th></tr></thead>";
      var tb = el("tbody");
      table.appendChild(tb);
      resultsEl.appendChild(table);
      var summary = el("div", "summary");
      resultsEl.appendChild(summary);

      var rows = sends.map(function (r, i) {
        var tr = el("tr");
        tr.innerHTML = "<td>" + (i + 1) + "</td><td class='addr'>" + shortAddr(r.to) + "</td>" +
          "<td>" + r.human + " " + coinMeta.symbol + "</td>" +
          "<td><span class='pill pending'>pending</span></td><td class='detail'>—</td>";
        tb.appendChild(tr);
        return tr;
      });

      return feeOverrides(provider).then(function (feeOv) {
        var ok = 0;
        var bad = 0;
        var chain = Promise.resolve();
        sends.forEach(function (r, i) {
          chain = chain.then(function () {
            return sendCoinOne(token, r.to, r.wei, feeOv).then(function (res) {
              var stCell = rows[i].querySelector(".pill").parentNode;
              var dCell = rows[i].querySelector(".detail");
              if (res.status === "success") {
                ok++;
                stCell.innerHTML = "<span class='pill success'>success</span>";
                dCell.innerHTML = "<a class='txlink' target='_blank' rel='noopener' href='" + txUrl(res.hash) + "'>" +
                  res.hash.slice(0, 10) + "… ↗</a>";
              } else {
                bad++;
                stCell.innerHTML = "<span class='pill " + res.status + "'>" + res.status + "</span>";
                dCell.innerHTML = res.detail +
                  (res.hash ? " · <a class='txlink' target='_blank' rel='noopener' href='" + txUrl(res.hash) +
                    "'>tx ↗</a>" : "");
              }
              summary.innerHTML = "Progress: <b class='good'>" + ok + "</b> success · <b class='bad'>" + bad +
                "</b> unresolved · " + (sends.length - ok - bad) + " remaining.";
            });
          });
        });
        return chain.then(function () {
          summary.innerHTML = "Done: <b class='good'>" + ok + "</b> success · <b class='bad'>" + bad +
            "</b> failed/unconfirmed, of " + sends.length + ".";
        });
      });
    });
  }

  // one send: pre-simulate the transfer (surfaces revert without spending), then send with explicit gas.
  function sendCoinOne(token, to, wei, feeOv) {
    return token.transfer.staticCall(to, wei)
      .then(function () {
        var ov = { gasLimit: COIN_XFER_GAS };
        if (feeOv && feeOv.maxFeePerGas != null) {
          ov.maxFeePerGas = feeOv.maxFeePerGas;
          ov.maxPriorityFeePerGas = feeOv.maxPriorityFeePerGas;
        }
        return token.transfer(to, wei, ov).then(function (tx) {
          return tx
            .wait(WAIT_CONFIRMS, WAIT_TIMEOUT_MS)
            .then(function (rc) {
              if (rc && rc.status === 1) return { status: "success", hash: tx.hash };
              return { status: "revert", detail: "reverted on-chain", hash: tx.hash };
            })
            .catch(function (we) {
              if (we && we.code === "TRANSACTION_REPLACED") {
                if (we.receipt && we.receipt.status === 1) {
                  return { status: "success", hash: (we.replacement && we.replacement.hash) || tx.hash };
                }
                if (we.reason === "cancelled") return { status: "dropped", detail: "cancelled in wallet", hash: tx.hash };
                return {
                  status: "dropped",
                  detail: "replaced (" + (we.reason || "repriced") + ") — check wallet",
                  hash: (we.replacement && we.replacement.hash) || tx.hash,
                };
              }
              return {
                status: "dropped",
                detail: "not mined in " + Math.round(WAIT_TIMEOUT_MS / 1000) +
                  "s (gas too low or dropped) — speed up / resubmit in your wallet",
                hash: tx.hash,
              };
            });
        });
      })
      .catch(function (e) {
        if (e && e.code === "ACTION_REJECTED") return { status: "fail", detail: "signature rejected in wallet" };
        return { status: "revert", detail: decodeErr(e), hash: e && e.transactionHash };
      });
  }

  // ---------- VESTED DROP (VEST-100-1 phase 1 part 3) — DYC from the master into each person's own Locker ----------
  // The panel exists ONLY while admin-config.js names the LockerFactory (`contracts.lockerFactory`, the file only: no
  // localStorage override, so one browser cannot switch it on). With it null nothing below runs — no markup is added, no
  // read is made, nothing is stored — and the admin page is byte-identical to the page before lockers. It works only
  // for the wallet `factory.master()` names (read on chain). It takes WALLETS only — a locker address is refused — at
  // most VD_MAX lines a batch, and signs approve(factory, exact total) then drop / dropBatch, each simulated first.
  var VD_FACTORY = (FILE.contracts && FILE.contracts.lockerFactory) || null;
  var VD_ON = !!VD_FACTORY;
  // ── VEST-100-1 PHASE 2, PART 3 — THE ADMIN PAGES FOR PORTAL PURCHASES INTO LOCKERS. Their own switch, file only
  //    (admin-config.js `lockersBuy`, false by default): on ONLY with the LockerFactory AND the ToranaLockerClaim named.
  //    Off (or phase 1 alone), the Purchase Registry, the Torana panel, Approve Buyers and the Access Drop are exactly as
  //    before. On: the Registry shows each wallet's locker; the Torana panel maps lockers to their people and reads the new
  //    claim; Approve Buyers signs for the wallet's locker; the Access Drop refuses a locker. ──
  var P2_CLAIM = (FILE.contracts && FILE.contracts.toranaLockerClaim) || null;
  var P2_ON = !!(VD_FACTORY && P2_CLAIM && FILE.lockersBuy === true);
  var P2_FACTORY_ABI = ["function lockerOf(address) view returns (address)", "function isLocker(address) view returns (bool)",
    "function statusOf(address) view returns (address locker, uint256 total, uint256 released, uint256 collectable, uint256 nextStepAt)",
    "event LockerCreated(address indexed buyer, address indexed locker)"];
  var TCLAIM2_ABI = ["function spentUsdE18(address) view returns (uint256)", "function claimed(address) view returns (bool)", "function claimFor(address) returns (uint256)",
    "error NotEligible(address buyer, uint256 spentUsdE18)", "error AlreadyClaimed(address buyer)", "error HoldsTorana(address buyer)", "error ClaimedFromOldClaim(address buyer)",
    "error NotAuthorizedMinter(address caller)", "error AlreadyHolds(address holder)", "error ERC721InvalidReceiver(address receiver)"];
  // ToranaLockerClaim.claimFor measured 135,105 gas on a Polygon fork (web3 test/fork/LockerFork.t.sol, block 98,209,000),
  // sized like the Vested Drop panel's sends: × 1.5 + the 300,000 envelope for the master's routed (DelegationManager) send
  var TORANA_LOCKER_CLAIM_GAS = Math.ceil(135105 * 1.5) + 300000;   // 502,658
  var P2_COPY = {   // the admin's own words with phase 2 on (owner-facing; listed in docs/DASHBOARD_DESIGN_v1.md §16 for review)
    accessLocker: "this is a locker, not a wallet — a Torana goes to the person's own wallet",
    approveRobot: "Presale passes are signed by the robot, for each buyer's own locker. Nothing is signed on this page.",   // owner ruling R1, 30 Nov 2026
    registryGate: "Gated on <span class=\"mono\">this wallet == the sale's allowlistSigner</span> or <span class=\"mono\">this wallet == the locker factory's master</span>.",   // owner ruling R2 ("signer or master")
    registryLocked: "<span class='bad'>Registry locked</span> — connect the master wallet, or the sale's allowlist signer wallet, to view purchases.",   // owner ruling 12, 1 Dec 2026
    registryMaster: "Registry unlocked — you are the master. Reads on-chain only; nothing is signed.",   // owner ruling R2, 30 Nov 2026
    registryLocker: "a locker — its purchases are shown on its person's row",
    toranaIntro: "The new claim (<span class=\"mono\">ToranaLockerClaim</span>) mints one Torana to every person whose ICO spend " +
      "(presale + public sale) is USD 100 or more — the person's wallet and the person's locker are counted together. One per " +
      "person for life: a person who already holds a Torana, or who claimed at the old claim, is refused. The Torana always " +
      "goes to the person's own wallet, never to a locker. The approval bot sends the claims on its own. This list is " +
      "read-only chain truth: every ICO buyer from the sale's <span class=\"mono\">Purchased</span> logs, a locker shown as its " +
      "person, each person's standing read from the new claim. <b>Claim for these</b> sends <span class=\"mono\">claimFor(person)</span> " +
      "to the new claim from the connected wallet — any wallet may; you pay only the network fee. The only off switch is the " +
      "master's <span class=\"mono\">AccessNFT.setMinter(new claim, false)</span>. Zero-PII: wallets + USD only.",
  };
  function p2Factory(provider) { return new ethersRef.Contract(VD_FACTORY, P2_FACTORY_ABI, provider || readProvider()); }
  // the factory's LockerCreated: locker (lowercase) -> its person (lowercase), grow-only and cached in this browser
  function lockerOwners(onProgress) {
    var key = ckptKey("lockercreated", VD_FACTORY);
    var ck = ckptGet(key) || {};
    var owners = Object.assign({}, ck.totals || {});
    var from = Number(FILE.lockerDeployBlock) > 0 ? Number(FILE.lockerDeployBlock) : (cfg().deployBlock || 0);
    return readProvider().getBlockNumber().then(function (latest) {
      return historyProvider(VD_FACTORY).then(function (h) {
        var f = new ethersRef.Contract(VD_FACTORY, P2_FACTORY_ABI, h.provider);
        var start = Number(ck.scannedTo) > 0 && Number(ck.scannedTo) >= from ? Number(ck.scannedTo) + 1 : from;
        var deadlineAt = Date.now() + scanDeadlineMs(start, latest, archiveSpan(f));
        function stepp() {
          if (start > latest) return Promise.resolve(owners);
          var end = Math.min(start + archiveSpan(f) - 1, latest);
          if (onProgress) onProgress("lockers to block " + end);
          return readRangeAdaptive(f, function (x, y) { return f.queryFilter(f.filters.LockerCreated(), x, y); }, start, end, null, null, deadlineAt).then(function (evs) {
            evs.forEach(function (ev) { owners[String(ev.args.locker).toLowerCase()] = String(ev.args.buyer).toLowerCase(); });
            var persistTo = Math.min(end, latest - HEAD_BUFFER);
            if (persistTo >= from) ckptAdvance(key, persistTo, owners);
            start = end + 1;
            return pace(f).then(stepp);
          });
        }
        return raceDeadline(stepp(), deadlineAt);
      });
    });
  }
  var VD_MAX = 20;
  // Gas (VEST-100-1 part 3 fork run, web3 test_fork_panelBatchOf20_gas, Polygon mainnet block 98,060,000): dropBatch of 20
  // drops to NEW Lockers measured 2,521,552 (the master's plain transaction) / 2,527,290 (its 7702 execute()) / 2,539,545
  // (the DelegationManager route); one drop to a new Locker 159,552; approve 50,857 / 56,193 / 68,184. BUT the fork's
  // DelegationManager route carries an EMPTY permission context, and MetaMask's live routing of the master's casts
  // (redeemDelegations 0xcef6d209, with its real delegation, caveats and 640–928-byte event) measured +99k to +170k of
  // execution and +7.5k–9.6k intrinsic per cast (W3-BUNDLE-3 finding, MAINNET_STACK_2026-08-15: a routed DYC.transfer
  // took 224,153 live). So every limit carries a fixed envelope allowance of 300,000 on top of the fork-derived figure:
  //   drop:    (40,000 + 127,000 × lines) × 1.5 + 300,000 — 4,170,000 for 20, 550,500 for one
  //   approve: 300,000 (the routed DYC.transfer's 224,153 live, plus a third)
  var VD_GAS_BASE = 40000n, VD_GAS_PER = 127000n, VD_ENVELOPE = 300000n;
  var VD_APPROVE_GAS = 300000;
  function vdDropGas(n) { return Number(((VD_GAS_BASE + VD_GAS_PER * BigInt(n)) * 3n) / 2n + VD_ENVELOPE); }
  var VD_REF_RX = /^[A-Za-z0-9._-]{1,31}$/;
  var VD_COPY = {   // docs/DASHBOARD_DESIGN_v1.md §16 (the admin Vested Drop panel); pinned by mp/copyproof.js
    contract: "This address is a contract. Confirm it is the person's own wallet.",
    nochecksum: "This address has no checksum, so a typo cannot be detected. Check it character by character.",
  };
  var VD_FACTORY_ABI = [
    "function master() view returns (address)",
    "function sale() view returns (address)",
    "function vault() view returns (address)",
    "function dyc() view returns (address)",
    "function usdt() view returns (address)",
    "function usdc() view returns (address)",
    "function lockerImplementation() view returns (address)",
    "function lockerOf(address buyer) view returns (address)",
    "function isLocker(address who) view returns (bool)",
    "function drop(address person, uint256 amount, bytes32 ref)",
    "function dropBatch(address[] people, uint256[] amounts, bytes32[] refs)",
    "event Dropped(address indexed person, address indexed locker, uint256 amount, bytes32 ref)",
    "error ZeroAddress()", "error ZeroAmount()", "error NotMaster()", "error LengthMismatch()",
    "error IsLocker(address person)", "error ProtectedRecipient(address person)",
    // the DYC token's own errors, bubbled up through the factory's transferFrom (so a failed simulation reads plainly)
    "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
    "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
  ];
  var VD_DYC_ABI = [
    "function approve(address spender, uint256 amount) returns (bool)",
    "function allowance(address owner, address spender) view returns (uint256)",
    "function balanceOf(address) view returns (uint256)",
    "function decimals() view returns (uint8)",
    "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
    "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
  ];
  var vd = { ready: false, seq: 0, me: null, master: null, dyc: null, decimals: 18, balance: null, prot: {}, sent: [], busy: false };

  function vdMount() {
    if (!VD_ON) return;
    var coin = $("panel-coin");
    if (!coin || $("panel-vested")) return;
    var p = el("section", "panel");
    p.id = "panel-vested";
    p.innerHTML =
      "<h2>Vested Drop — LockerFactory.drop / dropBatch</h2>" +
      "<p class='hint'>DYC from <b>your connected wallet</b> into each person's own <b>Locker</b>, where it is locked and " +
      "released in 24 months from exchange listing — for payments made outside the portal. Enter the person's own " +
      "<b>wallet</b>, never a locker address. At most " + VD_MAX + " lines per batch. Two signatures: first allow the " +
      "factory to take the exact total, then the drop; each is simulated before your wallet opens.</p>" +
      "<div id='vd-gate' class='mono' style='font-size:0.82rem;margin-bottom:0.6rem'>Checking the wallet…</div>" +
      "<div class='row-actions'><span id='vd-balance' class='mono' style='font-size:0.82rem;color:var(--gold-aged)'>Balance: —</span></div>" +
      "<label class='fld' for='vd-addr'>Single — the person's wallet address</label>" +
      "<input class='txt' id='vd-addr' type='text' placeholder='0x… (checksummed)' autocomplete='off' disabled />" +
      "<label class='fld' for='vd-amt'>Single — amount (DYC)</label>" +
      "<input class='txt' id='vd-amt' type='text' placeholder='1500' autocomplete='off' disabled />" +
      "<label class='fld' for='vd-ref'>Single — reference id</label>" +
      "<input class='txt' id='vd-ref' type='text' placeholder='VD-YYYYMMDD-NN' autocomplete='off' disabled />" +
      "<label class='fld' for='vd-batch'>Batch — one \"address, amount, reference id\" per line (CSV)</label>" +
      "<textarea class='txt' id='vd-batch' placeholder='0x…, 1500, VD-YYYYMMDD-01&#10;0x…, 250, VD-YYYYMMDD-02' disabled></textarea>" +
      "<div id='vd-next' class='hint' style='margin:0.4rem 0 0'></div>" +
      "<button class='btn' id='vd-review' disabled>Review drop</button>" +
      "<div id='vd-confirm'></div>" +
      "<div id='vd-results'></div>";
    coin.parentNode.insertBefore(p, coin.nextSibling);
    $("vd-review").onclick = function () { vdReview(); };
    vdShowNext();
  }
  function vdGateMsg(html, cls) {
    var g = $("vd-gate");
    if (g) { g.innerHTML = html; g.style.color = cls === "bad" ? "#ff9a86" : cls === "ok" ? "#9fd39f" : "var(--gold-aged)"; }
  }
  function vdToday() {
    var d = new Date();
    return d.getUTCFullYear() + String(d.getUTCMonth() + 1).padStart(2, "0") + String(d.getUTCDate()).padStart(2, "0");
  }
  // the next reference id of today's form VD-YYYYMMDD-NN, after every id of today's form already in `used`
  function vdNextRef(used, skip) {
    var day = vdToday(), pre = "VD-" + day + "-", max = 0;
    (used || []).forEach(function (r) {
      var m = new RegExp("^VD-" + day + "-(\\d+)$").exec(String(r || "").trim());
      if (m && Number(m[1]) > max) max = Number(m[1]);
    });
    return pre + String(max + 1 + (skip || 0)).padStart(2, "0");
  }
  function vdUsedRefs() {
    var used = vd.sent.slice();
    var b = $("vd-batch"), s = $("vd-ref");
    if (b) b.value.split(/\r?\n/).forEach(function (l) { var p = l.split(/[,\t]/); if (p.length >= 3) used.push(p[2]); });
    if (s && s.value) used.push(s.value);
    return used;
  }
  function vdShowNext() {
    var n = $("vd-next"), s = $("vd-ref");
    var next = vdNextRef(vd.sent);
    if (s) s.placeholder = next;
    if (n) n.innerHTML = "Next reference id: <span class='mono'>" + next + "</span> (the form is VD-YYYYMMDD-NN, today's date in UTC).";
  }

  // THE GATE — the panel works only when factory.master() equals the connected wallet, read on chain. Any failed read
  // keeps it off and says why. It also reads, on chain, every address the panel refuses to drop to.
  function refreshVestedGate() {
    if (!VD_ON || !$("panel-vested")) return;
    vd.ready = false;
    setPanelEnabled("vested", false);
    var s = window.DYWallet.state;
    if (!s.hasProvider) return vdGateMsg("No wallet in this browser, so this panel stays off.");
    if (!s.connected) return vdGateMsg("Connect the master wallet to use this panel.");
    if (!s.chainOk) return vdGateMsg("Switch the wallet to " + PLAYER.chain.name + " to use this panel.");
    var me = s.address, seq = ++vd.seq;
    vdGateMsg("Reading the locker factory from chain…");
    var fail = function () {
      if (seq !== vd.seq) return;
      vdGateMsg("Could not read the locker factory on chain, so this panel stays off. Check the connection and reload the page.", "bad");
    };
    withEthers().then(function () {
      var f = new ethersRef.Contract(VD_FACTORY, VD_FACTORY_ABI, readProvider());
      return Promise.all([f.master(), f.sale(), f.vault(), f.dyc(), f.usdt(), f.usdc(), f.lockerImplementation()]);
    }).then(function (r) {
      if (seq !== vd.seq) return;
      if (!eq(r[0], me)) {
        vdGateMsg("This wallet is not the factory's master (" + shortAddr(r[0]) + "), so this panel stays off.");
        return;
      }
      var known = cfg().dycoin;
      if (known && !eq(known, r[3])) {
        vdGateMsg("The factory's DYC (" + shortAddr(r[3]) + ") is not the DYC this console knows (" + shortAddr(known) + "), so this panel stays off.", "bad");
        return;
      }
      var prot = {};
      var add = function (a, name) { if (a && validAddr(a)) prot[a.toLowerCase()] = name; };
      add(VD_FACTORY, "the locker factory");
      add(r[6], "the locker template");
      add(r[1], "the sale contract");
      add(r[2], "the vesting vault");
      add(r[3], "the DYC token");
      add(r[4], "USDT");
      add(r[5], "USDC");
      add(FILE.contracts && FILE.contracts.timelock, "the timelock");
      add(r[0], "the master wallet");
      var t = new ethersRef.Contract(r[3], VD_DYC_ABI, readProvider());
      return Promise.all([t.decimals(), t.balanceOf(me)]).then(function (d) {
        if (seq !== vd.seq) return;
        vd.me = me; vd.master = r[0]; vd.dyc = r[3]; vd.decimals = Number(d[0]); vd.balance = d[1]; vd.prot = prot;
        vd.ready = true;
        setPanelEnabled("vested", true);
        vdGateMsg("Connected as the factory's master. The panel is on.", "ok");
        vdShowBalance();
        vdShowNext();
      });
    }).catch(fail);
  }
  function vdHuman(wei) {
    var s = trimNum(ethersRef.formatUnits(wei, vd.decimals)), p = s.split(".");
    return p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (p[1] ? "." + p[1] : "");
  }
  function vdShowBalance() {
    var b = $("vd-balance");
    if (b && vd.balance != null) b.innerHTML = "Your DYC balance: <b>" + vdHuman(vd.balance) + " DYC</b>";
  }

  // ── reading the input: the single fields OR the batch (never both), each line "address, amount, reference id" ──
  function vdRows() {
    var sa = $("vd-addr").value, sm = $("vd-amt").value, sr = $("vd-ref").value, bt = $("vd-batch").value;
    var single = !!(sa.trim() || sm.trim() || sr.trim());
    var lines = [];
    bt.split(/\r?\n/).forEach(function (l, i) { if (l.trim()) lines.push({ n: i + 1, raw: l.trim(), parts: l.split(/[,\t]/).map(function (x) { return x.trim(); }) }); });
    if (single && lines.length) return { both: true };
    if (single) return { rows: [{ n: "single", raw: [sa, sm, sr].map(function (x) { return x.trim(); }).join(", "), parts: [sa.trim(), sm.trim(), sr.trim()] }] };
    return { rows: lines };
  }
  // the checks that need no chain read; every reason a line fails is listed (a line may have several)
  function vdCheckLocal(rows) {
    var seen = {}, seenRef = {}, refSkip = 0, used = vd.sent.slice();
    rows.forEach(function (r) { if (r.parts.length >= 3) used.push(r.parts[2]); });
    return rows.map(function (r) {
      var why = [], out = { n: r.n, raw: r.raw, why: why, warns: [] };
      if (r.parts.length !== 3) { why.push("needs three parts: address, amount, reference id"); return out; }
      var a = r.parts[0], amt = r.parts[1], ref = r.parts[2];
      if (!/^0x[0-9a-fA-F]{40}$/.test(a)) why.push("not a wallet address");
      else {
        var ck = validAddr(a);
        if (!ck) why.push("bad checksum — copy the address again from the person's wallet");
        else if (ck === ethersRef.ZeroAddress) why.push("the zero address");
        else if (vd.prot[ck.toLowerCase()]) why.push("this is " + vd.prot[ck.toLowerCase()] + ", not a person's wallet");
        else if (seen[ck.toLowerCase()] != null) why.push("repeats the address on line " + seen[ck.toLowerCase()]);
        if (ck) { out.person = ck; if (seen[ck.toLowerCase()] == null) seen[ck.toLowerCase()] = r.n; }
        // all lowercase or all uppercase carries no checksum (EIP-55), so a typo cannot be caught: warned, a tick to send
        var hex = a.slice(2);
        if (ck && (hex === hex.toLowerCase() || hex === hex.toUpperCase())) out.warns.push({ kind: "nochecksum", text: VD_COPY.nochecksum });
      }
      if (!/^\d+(\.\d+)?$/.test(amt)) why.push("the amount is not a number of DYC (write it like 1500 or 12.5)");
      else {
        var wei = null;
        try { wei = ethersRef.parseUnits(amt, vd.decimals); } catch (e) { wei = null; }
        if (wei == null) why.push("the amount has more than " + vd.decimals + " decimal places");
        else if (wei === 0n) why.push("the amount is zero");
        else out.wei = wei;
      }
      if (!VD_REF_RX.test(ref)) {
        why.push("the reference id must be at most 31 letters, digits, dots, dashes or underscores — no @ and no spaces (next free: " + vdNextRef(used, refSkip++) + ")");
      } else if (seenRef[ref] != null) why.push("repeats the reference id on line " + seenRef[ref]);
      else { out.ref = ref; seenRef[ref] = r.n; }
      return out;
    });
  }
  // the chain checks (only for lines whose address passed): a deployed locker is refused; an address with contract
  // code is a warning that needs a tick; and each person's locker, and whether it is created by this drop
  function vdCheckChain(checked) {
    var p = readProvider();
    var f = new ethersRef.Contract(VD_FACTORY, VD_FACTORY_ABI, p);
    return Promise.all(checked.map(function (x) {
      if (!x.person || x.why.length && x.why.some(function (w) { return /zero address|not a person|repeats|checksum|not a wallet/.test(w); })) return Promise.resolve();
      return Promise.all([f.isLocker(x.person), p.getCode(x.person), f.lockerOf(x.person)]).then(function (r) {
        if (r[0]) { x.why.push("this is a locker, not a wallet — enter the person's own wallet"); return; }
        if (r[1] && r[1] !== "0x") x.warns.unshift({ kind: "contract", text: VD_COPY.contract });
        x.locker = r[2];
        return p.getCode(r[2]).then(function (lc) { x.creates = !lc || lc === "0x"; });
      });
    })).then(function () { return checked; });
  }

  function vdReview() {
    var box = $("vd-confirm");
    if (!vd.ready || vd.busy) return;
    box.innerHTML = "";
    $("vd-results").innerHTML = "";
    var got = vdRows();
    if (got.both) { box.appendChild(el("div", "q", "Use either the single fields or the batch, not both.")); return; }
    var rows = got.rows;
    if (!rows.length) { box.appendChild(el("div", "q", "Nothing to drop — enter a wallet, an amount and a reference id, or batch lines.")); return; }
    if (rows.length > VD_MAX) {
      box.appendChild(el("div", "q", "A batch takes at most " + VD_MAX + " lines; this one has " + rows.length + ". Split it into batches of " + VD_MAX + " or fewer."));
      return;
    }
    box.appendChild(el("div", "q", "Checking every line on chain…"));
    var checked = vdCheckLocal(rows);
    return vdCheckChain(checked).then(function (list) {
      box.innerHTML = "";
      var bad = list.filter(function (x) { return x.why.length; });
      if (bad.length) {
        box.appendChild(el("div", "q", "<b>" + bad.length + "</b> line" + (bad.length === 1 ? "" : "s") +
          " need fixing — the whole batch is blocked until every line is clean:"));
        var ul = el("div", "mono vd-bad");
        ul.style.margin = "0.4rem 0";
        ul.innerHTML = bad.map(function (x) {
          var t = x.raw.length > 60 ? x.raw.slice(0, 60) + "…" : x.raw;
          return "<div class='vd-badline' data-line='" + x.n + "'>line " + x.n + " — " + x.why.map(function (w) { return "<span class='pill invalid' style='white-space:normal;display:inline-block;max-width:100%;text-transform:none;letter-spacing:0;line-height:1.4'>" + w + "</span>"; }).join(" ") +
            "<br><span style='color:var(--gold-aged)'>&nbsp;&nbsp;" + escHtml(t) + "</span></div>";
        }).join("");
        box.appendChild(ul);
        return;
      }
      return vdConfirm(list);
    }).catch(function (e) {
      box.innerHTML = "";
      box.appendChild(el("div", "q", "<span class='bad'>Could not check the lines on chain</span> — nothing was signed. Try again in a moment. (" + escHtml(decodeErr(e)) + ")"));
    });
  }
  function escHtml(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  // THE CONFIRM SCREEN — each line in full, the total against a fresh balance, the ticks, then the two signatures
  function vdConfirm(list) {
    var box = $("vd-confirm");
    var t = new ethersRef.Contract(vd.dyc, VD_DYC_ABI, readProvider());
    return t.balanceOf(vd.me).then(function (bal) {
      vd.balance = bal;
      vdShowBalance();
      var total = list.reduce(function (s, x) { return s + x.wei; }, 0n);
      var wrap = el("div", "confirm vd-plan");
      wrap.appendChild(el("div", "q", "Drop DYC into <b>" + list.length + "</b> Locker" + (list.length === 1 ? "" : "s") +
        " — " + (list.length === 1 ? "one drop" : "one batch of " + list.length) + ":"));
      var tbl = el("table", "grid");
      tbl.innerHTML = "<thead><tr><th>#</th><th>Person (wallet)</th><th>Their Locker</th><th>Amount</th><th>Reference id</th></tr></thead>";
      var tb = el("tbody");
      list.forEach(function (x, i) {
        var tr = el("tr", "vd-line");
        tr.innerHTML = "<td>" + (i + 1) + (x.n !== "single" ? "<br><span style='color:var(--gold-aged)'>line " + x.n + "</span>" : "") + "</td>" +
          "<td class='mono vd-person'>" + x.person + "</td>" +
          "<td class='mono vd-locker'>" + x.locker + "<br><span style='color:var(--gold-aged)'>" + (x.creates ? "created now, by this drop" : "already exists") + "</span></td>" +
          "<td class='vd-amt'><b>" + vdHuman(x.wei) + " DYC</b><br><span class='mono' style='color:var(--gold-aged)'>" + x.wei.toString() + " wei</span></td>" +
          "<td class='mono vd-ref'>" + escHtml(x.ref) + "</td>";
        tb.appendChild(tr);
        x.warns.forEach(function (wn) {   // each warning on the line needs its own tick
          var wr = el("tr", "vd-warnrow vd-warn-" + wn.kind);
          var says = wn.kind === "contract" ? "I confirm " + shortAddr(x.person) + " is the person's own wallet."
            : "I have checked " + shortAddr(x.person) + " character by character.";
          wr.innerHTML = "<td></td><td colspan='4'><span class='pill dropped' style='white-space:normal;display:inline-block;max-width:100%;text-transform:none;letter-spacing:0;line-height:1.4'>" + wn.text + "</span> " +
            "<label style='font-size:0.8rem'><input type='checkbox' class='vd-warntick' data-i='" + i + "' data-kind='" + wn.kind + "' /> Line " + (i + 1) +
            ": " + says + "</label></td>";
          tb.appendChild(wr);
        });
      });
      tbl.appendChild(tb);
      wrap.appendChild(tbl);
      var sums = el("div", "vd-sums");
      sums.style.margin = "0.6rem 0";
      sums.style.fontSize = "0.85rem";
      sums.innerHTML = "Batch total: <b class='vd-total'>" + vdHuman(total) + " DYC</b> <span class='mono' style='color:var(--gold-aged)'>(" + total.toString() + " wei)</span><br>" +
        "Your DYC balance: <b class='vd-bal'>" + vdHuman(bal) + " DYC</b>";
      wrap.appendChild(sums);
      box.appendChild(wrap);
      if (total > bal) {
        wrap.appendChild(el("div", "q vd-short", "<span class='bad'>The total is more than your DYC balance</span> — need " + vdHuman(total) +
          ", have " + vdHuman(bal) + " DYC. Nothing can be sent; reduce the amounts or top up the wallet."));
        return;
      }
      var fin = el("label", "vd-final");
      fin.style.display = "block";
      fin.style.fontSize = "0.85rem";
      fin.style.marginTop = "0.5rem";
      fin.innerHTML = "<input type='checkbox' id='vd-final' /> I have checked every line: the wallets, the amounts and the reference ids.";
      wrap.appendChild(fin);
      wrap.appendChild(el("div", "hint", "Two signatures follow: first allow the factory to take exactly " + vdHuman(total) +
        " DYC, then the drop. Each is simulated before your wallet opens."));
      var actions = el("div", "row-actions");
      var go = el("button", "btn primary", "Sign and send");
      go.id = "vd-go";
      go.disabled = true;
      var cancel = el("button", "btn", "Cancel");
      cancel.id = "vd-cancel";
      actions.appendChild(go);
      actions.appendChild(cancel);
      wrap.appendChild(actions);
      var ticks = function () {
        var all = $("vd-final").checked;
        wrap.querySelectorAll(".vd-warntick").forEach(function (c) { if (!c.checked) all = false; });
        go.disabled = !all;
      };
      wrap.querySelectorAll("input[type=checkbox]").forEach(function (c) { c.onchange = ticks; c.onclick = ticks; });
      cancel.onclick = function () { box.innerHTML = ""; };
      go.onclick = function () {
        ticks();
        if (go.disabled) return;
        go.disabled = true;
        cancel.disabled = true;
        wrap.querySelectorAll("input").forEach(function (c) { c.disabled = true; });
        vdSend(list, total);
      };
    });
  }

  // THE SIGNING ORDER — simulate approve(factory, exact total) → sign it → simulate the drop → sign it. If anything fails
  // after the approval landed, the panel offers "Reset allowance to 0". The allowance is never set above the total.
  function vdSend(list, total) {
    var out = $("vd-results");
    out.innerHTML = "";
    vd.busy = true;
    var steps = el("div", "mono vd-steps");
    steps.style.margin = "0.6rem 0";
    out.appendChild(steps);
    var say = function (cls, html) { var d = el("div", "vd-step " + (cls || ""), html); steps.appendChild(d); return d; };
    var provider = readProvider();
    var batch = list.length > 1;
    var people = list.map(function (x) { return x.person; });
    var amounts = list.map(function (x) { return x.wei; });
    var refs = list.map(function (x) { return ethersRef.encodeBytes32String(x.ref); });
    var approved = false;
    var done = function () { vd.busy = false; };
    return Promise.all([provider.getSigner(), feeOverrides(provider)]).then(function (r) {
      var signer = r[0], fee = r[1];
      var ov = function (gas) { var o = { gasLimit: gas }; if (fee && fee.maxFeePerGas != null) { o.maxFeePerGas = fee.maxFeePerGas; o.maxPriorityFeePerGas = fee.maxPriorityFeePerGas; } return o; };
      var t = new ethersRef.Contract(vd.dyc, VD_DYC_ABI, signer);
      var f = new ethersRef.Contract(VD_FACTORY, VD_FACTORY_ABI, signer);
      say("", "1. Simulating the approval of exactly " + vdHuman(total) + " DYC to the factory…");
      return t.approve.staticCall(VD_FACTORY, total).then(function () {
        say("", "2. Approval simulated. Sign it in your wallet…");
        return t.approve(VD_FACTORY, total, ov(VD_APPROVE_GAS));
      }, function (e) { var x = new Error("sim-approve"); x.__vd = "simApprove"; x.cause = e; throw x; }).then(function (tx) {
        say("", "Approval sent: <a class='txlink' target='_blank' rel='noopener' href='" + txUrl(tx.hash) + "'>" + tx.hash.slice(0, 10) + "… ↗</a> — waiting for it to land…");
        return tx.wait(WAIT_CONFIRMS, WAIT_TIMEOUT_MS).then(function (rc) {
          if (!rc || rc.status !== 1) { var x = new Error("approve reverted"); x.__vd = "approveRevert"; x.hash = tx.hash; throw x; }
          approved = true;
          say("good", "Approval landed.");
          say("", "3. Simulating the " + (batch ? "batch of " + list.length : "drop") + "…");
          return (batch ? f.dropBatch.staticCall(people, amounts, refs) : f.drop.staticCall(people[0], amounts[0], refs[0])).catch(function (e) {
            var x = new Error("sim-drop"); x.__vd = "simDrop"; x.cause = e; throw x;
          });
        }, function (we) { if (we && we.__vd) throw we; var x = new Error("approve not mined"); x.__vd = "approveWait"; x.hash = tx.hash; throw x; });
      }).then(function () {
        say("", "4. Drop simulated. Sign it in your wallet…");
        return batch ? f.dropBatch(people, amounts, refs, ov(vdDropGas(list.length))) : f.drop(people[0], amounts[0], refs[0], ov(vdDropGas(1)));
      }).then(function (tx) {
        say("", "Drop sent: <a class='txlink' target='_blank' rel='noopener' href='" + txUrl(tx.hash) + "'>" + tx.hash.slice(0, 10) + "… ↗</a> — waiting for it to land…");
        return tx.wait(WAIT_CONFIRMS, WAIT_TIMEOUT_MS).then(function (rc) {
          if (!rc || rc.status !== 1) { var x = new Error("drop reverted"); x.__vd = "dropRevert"; x.hash = tx.hash; throw x; }
          return vdAfter(list, total, tx.hash, say);
        }, function (we) { if (we && we.__vd) throw we; var x = new Error("drop not mined"); x.__vd = "dropWait"; x.hash = tx.hash; throw x; });
      });
    }).then(done, function (e) {
      done();
      var why = e && e.__vd, inner = (e && e.cause) || e;
      var rejected = inner && (inner.code === "ACTION_REJECTED" || inner.code === 4001);
      var msg;
      if (why === "simApprove") msg = "The approval could not be simulated, so nothing was signed: " + escHtml(decodeVd(inner)) + ".";
      else if (why === "simDrop") msg = "The approval landed, but the drop could not be simulated, so it was not signed: " + escHtml(decodeVd(inner)) + ".";
      else if (why === "approveRevert") msg = "The approval reverted on chain.";
      else if (why === "approveWait") msg = "The approval was not confirmed in " + Math.round(WAIT_TIMEOUT_MS / 1000) + " s — check your wallet before trying again.";
      else if (why === "dropRevert") msg = "The drop reverted on chain; no DYC moved.";
      else if (why === "dropWait") msg = "The drop was not confirmed in " + Math.round(WAIT_TIMEOUT_MS / 1000) + " s — check your wallet and the explorer before trying again.";
      else if (rejected) msg = approved ? "The drop was rejected in your wallet; it was not sent." : "The approval was rejected in your wallet; nothing was sent.";
      else msg = (approved ? "The drop did not go through: " : "Nothing was sent: ") + escHtml(decodeVd(inner)) + ".";
      say("bad", "<span class='bad'>" + msg + "</span>");
      // the allowance may now be above zero (an approval landed, or a wait that later lands): offer to put it back
      var t = new ethersRef.Contract(vd.dyc, VD_DYC_ABI, readProvider());
      return t.allowance(vd.me, VD_FACTORY).then(function (a) {
        if (a > 0n) vdOfferReset(steps, a);
        else say("", "Allowance to the factory: 0 DYC.");
      }).catch(function () { if (approved) vdOfferReset(steps, null); });
    });
  }
  function decodeVd(e) {
    if (e && e.revert && e.revert.name) {
      var n = e.revert.name, a = e.revert.args || [];
      if (n === "IsLocker") return "that address is a locker, not a wallet";
      if (n === "ProtectedRecipient") return "that address is one of the contracts the factory refuses";
      if (n === "NotMaster") return "this wallet is not the factory's master";
      if (n === "ZeroAddress") return "an address is the zero address";
      if (n === "ZeroAmount") return "an amount is zero";
      if (n === "ERC20InsufficientBalance") return "the wallet holds less DYC than the total";
      if (n === "ERC20InsufficientAllowance") return "the factory's allowance is less than the total";
      return n + (a.length ? "(" + a.join(", ") + ")" : "");
    }
    return decodeErr(e);
  }
  function vdOfferReset(steps, allowance) {
    var d = el("div", "vd-reset");
    d.style.marginTop = "0.5rem";
    d.innerHTML = "The factory may still take " + (allowance != null ? "<b>" + vdHuman(allowance) + " DYC</b>" : "DYC") +
      " from your wallet. <button class='btn tiny' id='vd-reset'>Reset allowance to 0</button> <span id='vd-reset-msg'></span>";
    steps.appendChild(d);
    $("vd-reset").onclick = function () {
      var b = $("vd-reset"), m = $("vd-reset-msg");
      b.disabled = true;
      m.textContent = "Simulating…";
      var provider = readProvider();
      Promise.all([provider.getSigner(), feeOverrides(provider)]).then(function (r) {
        var t = new ethersRef.Contract(vd.dyc, VD_DYC_ABI, r[0]);
        var o = { gasLimit: VD_APPROVE_GAS };
        if (r[1] && r[1].maxFeePerGas != null) { o.maxFeePerGas = r[1].maxFeePerGas; o.maxPriorityFeePerGas = r[1].maxPriorityFeePerGas; }
        return t.approve.staticCall(VD_FACTORY, 0n).then(function () { m.textContent = "Sign it in your wallet…"; return t.approve(VD_FACTORY, 0n, o); })
          .then(function (tx) { m.textContent = "Sent — waiting…"; return tx.wait(WAIT_CONFIRMS, WAIT_TIMEOUT_MS); })
          .then(function () { return new ethersRef.Contract(vd.dyc, VD_DYC_ABI, readProvider()).allowance(vd.me, VD_FACTORY); })
          .then(function (a) { m.innerHTML = a === 0n ? "<span class='good'>Allowance to the factory is now 0 DYC.</span>" : "<span class='bad'>The allowance is still " + vdHuman(a) + " DYC.</span>"; if (a !== 0n) b.disabled = false; });
      }).catch(function (e) { m.innerHTML = "<span class='bad'>Not reset: " + escHtml(decodeVd(e)) + "</span>"; b.disabled = false; });
    };
  }

  // AFTER A SEND — the transaction, the Dropped events read back from the chain, the allowance (0), and a record the
  // owner downloads for his own files. Nothing personal is stored or sent anywhere.
  function vdAfter(list, total, hash, say) {
    var p = readProvider();
    var fi = new ethersRef.Interface(VD_FACTORY_ABI);
    var t = new ethersRef.Contract(vd.dyc, VD_DYC_ABI, p);
    return Promise.all([p.getTransactionReceipt(hash), t.allowance(vd.me, VD_FACTORY), t.balanceOf(vd.me)]).then(function (r) {
      var rc = r[0], evs = [];
      (rc && rc.logs || []).forEach(function (lg) {
        if (!eq(lg.address, VD_FACTORY)) return;
        var e = null;
        try { e = fi.parseLog(lg); } catch (x) { e = null; }
        if (e && e.name === "Dropped") evs.push({ person: e.args.person, locker: e.args.locker, amount: e.args.amount, ref: ethersRef.decodeBytes32String(e.args.ref) });
      });
      vd.balance = r[2];
      vdShowBalance();
      list.forEach(function (x) { vd.sent.push(x.ref); });
      vdShowNext();
      ["vd-addr", "vd-amt", "vd-ref", "vd-batch"].forEach(function (id) { $(id).value = ""; });
      $("vd-confirm").innerHTML = "";
      var match = evs.length === list.length && list.every(function (x, i) {
        var e = evs[i];
        return e && eq(e.person, x.person) && eq(e.locker, x.locker) && e.amount === x.wei && e.ref === x.ref;
      });
      say("good", "<span class='good'>Drop landed.</span> Transaction <a class='txlink vd-tx' target='_blank' rel='noopener' href='" + txUrl(hash) + "'>" + hash + " ↗</a>");
      say(match ? "good" : "bad", match
        ? "Read back from the chain: " + evs.length + " Dropped event" + (evs.length === 1 ? "" : "s") + ", matching every line."
        : "<span class='bad'>Read back from the chain: " + evs.length + " Dropped event" + (evs.length === 1 ? "" : "s") + " — they do not match the lines sent. Check the transaction on the explorer.</span>");
      say(r[1] === 0n ? "good" : "bad", "Allowance to the factory now: <b class='vd-allow'>" + vdHuman(r[1]) + " DYC</b>.");
      var tbl = el("table", "grid vd-readback");
      tbl.innerHTML = "<thead><tr><th>#</th><th>Person</th><th>Locker</th><th>Amount</th><th>Reference id</th></tr></thead>";
      var tb = el("tbody");
      evs.forEach(function (e, i) {
        var tr = el("tr");
        tr.innerHTML = "<td>" + (i + 1) + "</td><td class='mono'>" + e.person + "</td><td class='mono'>" + e.locker + "</td><td>" + vdHuman(e.amount) + " DYC</td><td class='mono'>" + escHtml(e.ref) + "</td>";
        tb.appendChild(tr);
      });
      tbl.appendChild(tb);
      $("vd-results").appendChild(tbl);
      var dl = el("button", "btn", "Download record");
      dl.id = "vd-download";
      dl.onclick = function () { vdDownload(evs, hash); };
      $("vd-results").appendChild(dl);
      $("vd-results").appendChild(el("div", "hint", "The record is a CSV for your own files — address, locker, amount, reference id and transaction. This page keeps no copy and sends it nowhere."));
    });
  }
  function vdRecordCsv(evs, hash) {
    var rows = ["address,locker,amount_dyc,reference_id,transaction_hash"];
    evs.forEach(function (e) { rows.push([e.person, e.locker, trimNum(ethersRef.formatUnits(e.amount, vd.decimals)), e.ref, hash].join(",")); });
    return rows.join("\n") + "\n";
  }
  function vdDownload(evs, hash) {
    var csv = vdRecordCsv(evs, hash);
    var url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    var a = document.createElement("a");
    a.href = url;
    a.download = "vested-drop-" + hash.slice(2, 10) + ".csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  // ---------- HISTORY (chunked getLogs, newest-first) ----------
  // detect an archive/range rejection so we tell the owner to set a Read RPC URL (vs a generic "could not read")
  function isArchiveError(e) {
    if (e && e.__archive) return true; // S-LEDGER-FIX: historyProvider exhausted every getLogs endpoint (all pruned/capped)
    var s = errText(e); // GATE-FIX-1: one flattener, shared with isRateLimited / isRangeError (same string, same verdict surface)
    return (
      s.indexOf("archive") >= 0 ||
      s.indexOf("personal token") >= 0 ||
      s.indexOf("block range") >= 0 ||
      s.indexOf("range is too") >= 0 ||
      s.indexOf("-32602") >= 0 ||
      s.indexOf("-32701") >= 0 || // S-LEDGER-FIX: "History has been pruned for this block" (non-archive node, deep history)
      s.indexOf("pruned") >= 0 || // S-LEDGER-FIX: same, message-worded
      s.indexOf("coalesce") >= 0 || // S-LEDGER-FIX: the ethers-v6 wrap of an undigestable getLogs error → route to the plain-words message, never surface it raw
      s.indexOf("too many") >= 0 ||
      (s.indexOf("range") >= 0 && s.indexOf("limit") >= 0)
    );
  }

  function loadHistory() {
    var c = cfg();
    var status = $("hist-status");
    var body = $("hist-body");
    if (!isConfigured(c)) {
      status.textContent = "Not configured.";
      return;
    }
    // S-LEDGER-FIX-3: bounded (75s deadline) + voiced (live chunk counter) + settled guard, matching the ledger panel.
    var settled = false;
    function progress(msg) { if (!settled) status.textContent = msg; }
    function finishHtml(html) { settled = true; status.innerHTML = html; }
    function finishText(msg) { settled = true; status.textContent = msg; }
    progress("Scanning full history (archive RPC)…");
    body.innerHTML = "";
    var deadlineAt = Date.now() + SCAN_DEADLINE_MS;
    // S-LEDGER-FIX: run a chunked mint scan over a READ-ONLY provider, then attach block times → resolve rows.
    function scanOn(ethers, provider, from, url) { // GATE-FIX-1: `url` keys the adaptive-span memory for this endpoint
      var access = new ethers.Contract(c.accessNFT, ACCESS_ABI, provider);
      var wave = new ethers.Contract(c.waveCardNFT, WAVE_ABI, provider);
      return provider.getBlockNumber().then(function (latest) {
        var f = from != null ? from : Math.max(0, latest - RECENT_WINDOW);
        return scanChunked(ethers, access, wave, f, latest, function (label) { progress("Scanning history… " + label); }, deadlineAt).then(function (evs) {
          return attachTimes(provider, evs);
        });
      });
    }
    var scan = withEthers()
      .then(function (ethers) {
        // S-LEDGER-FIX: deep history rides the shared ARCHIVE-capable provider (drpc-first, TAMED) — NOT the Alchemy readRpcUrl
        // (10-block getLogs cap) and NOT the wallet's pruned node.
        return historyProvider(c.accessNFT).then(function (h) {
          return scanOn(ethers, h.provider, c.deployBlock || 0, h.url).then(function (rows) {
            return { rows: rows, mode: "archive", fellBack: h.fellBack, fellBackReason: h.fellBackReason };
          });
        }).catch(function (e) {
          if (e && e.__deadline) throw e; // S-LEDGER-FIX-3: deadline → busy message, do NOT drop to the recent window
          if (!isArchiveError(e)) throw e; // a genuine (non-archive) error → surface it below
          // LAST RESORT — every history endpoint failed: recent window on the wallet node (dodges archive gating).
          return scanOn(ethers, readProvider(), null, "wallet").then(function (rows) {
            return { rows: rows, mode: "recent", fellBack: false };
          });
        });
      });
    raceDeadline(scan, deadlineAt)
      .then(function (res) {
        histLoaded = true;
        var rows = res.rows;
        rows.sort(function (a, b) {
          return b.block - a.block || b.logIndex - a.logIndex;
        });
        renderHistory(rows);
        if (res.mode === "archive") {
          finishHtml(
            (rows.length ? rows.length + " mint event(s) (full history)." : "No mints yet.") +
            (res.fellBack
              ? (res.fellBackReason === "width"
                  // GATE-FIX-1b: it DID serve deep history — one block at a time. Saying "couldn't serve deep
                  // history" would send the owner hunting the wrong fault.
                  ? " <span style='color:var(--ember)'>Configured Read RPC URL allows only tiny getLogs ranges — used drpc.</span>"
                  : " <span style='color:var(--ember)'>Configured Read RPC URL couldn't serve deep history — used drpc.</span>")
              : "")
          );
        } else {
          finishHtml(
            (rows.length ? rows.length + " recent mint(s). " : "No mints in the last " + RECENT_WINDOW + " blocks. ") +
            "<span style='color:var(--ember)'>Recent only — no archive RPC reachable; set Read RPC URL in Configuration for full history.</span>"
          );
        }
      })
      .catch(function (e) {
        histLoaded = false;
        // S-LEDGER-FIX-3: deadline + rate-limit FIRST (busy). Then archive (the "too many" overlap → order prevents shadowing). Else generic.
        if ((e && e.__deadline) || isRateLimited(e)) {
          finishHtml("<span style='color:var(--ember)'>The site's read proxy is busy or unreachable — retry in a minute, or set a dedicated Read RPC URL in Configuration.</span>");
        } else if (isArchiveError(e)) {
          finishHtml("<span style='color:var(--ember)'>The history couldn't be read right now — retry in a minute.</span>");
        } else {
          finishText("Could not read events (" + ((e && e.shortMessage) || "RPC error") + ").");
        }
      });
  }

  function scanChunked(ethers, access, wave, from, latest, onProgress, deadlineAt) {
    var out = [];
    var start = from;
    var total = Math.max(1, Math.ceil((latest - from + 1) / archiveSpan(url))), idx = 0; // S-LEDGER-FIX-3: for the progress voice
    function step() {
      if (start > latest) return Promise.resolve(out);
      if (deadlineAt && Date.now() > deadlineAt) { var de = new Error("scan deadline"); de.__deadline = true; return Promise.reject(de); } // S-LEDGER-FIX-3: stop issuing chunks past the deadline
      var end = Math.min(start + archiveSpan(url) - 1, latest); // GATE-FIX-1: current (possibly self-tuned) width
      idx++;
      var label = "chunk " + idx + "/" + total;
      if (onProgress) onProgress(label);
      // S-LEDGER-FIX-2: retry-with-backoff on drpc's browser-origin rate-limits (the 120ms throttle below already spaces chunks).
      // GATE-FIX-1: readRangeAdaptive splits the range in flight if the endpoint calls it too wide; this read resolves
      // to a PAIR of event arrays, so it passes its own combiner (the default concat would flatten the pair).
      return readRangeAdaptive(url, function (a, b) {
        return Promise.all([
          access.queryFilter(access.filters.Transfer(ethers.ZeroAddress, null), a, b),
          wave.queryFilter(wave.filters.CardMinted(), a, b),
        ]);
      }, start, end, function () { if (onProgress) onProgress(label + ", retrying"); },
         function (l, r) { return [l[0].concat(r[0]), l[1].concat(r[1])]; }).then(function (res) {
        res[0].forEach(function (ev) {
          out.push({ block: ev.blockNumber, logIndex: ev.index, type: "Access", to: ev.args.to, cardId: null, hash: ev.transactionHash });
        });
        res[1].forEach(function (ev) {
          out.push({ block: ev.blockNumber, logIndex: ev.index, type: "Wave", to: ev.args.to, cardId: Number(ev.args.cardId), hash: ev.transactionHash });
        });
        start = end + 1;
        return pace(access).then(step); // the 120 ms courtesy, skipped on our proxy (RPC-CLEANUP-1)
      });
    }
    return step();
  }

  function attachTimes(provider, rows) {
    var blocks = {};
    rows.forEach(function (r) {
      blocks[r.block] = true;
    });
    return Promise.all(
      Object.keys(blocks).map(function (b) {
        return provider
          .getBlock(Number(b))
          .then(function (blk) {
            blocks[b] = blk ? Number(blk.timestamp) : null;
          })
          .catch(function () {
            blocks[b] = null;
          });
      })
    ).then(function () {
      rows.forEach(function (r) {
        r.ts = blocks[r.block];
      });
      return rows;
    });
  }

  function fmtTime(ts) {
    if (!ts) return "—";
    var d = new Date(ts * 1000);
    return d.toISOString().replace("T", " ").slice(0, 16) + "Z";
  }

  function cardName(cardId) {
    var c = cfg();
    for (var i = 0; i < c.waveCards.length; i++) {
      if (Number(c.waveCards[i].cardId) === Number(cardId)) return c.waveCards[i].name;
    }
    return "#" + cardId;
  }

  function renderHistory(rows) {
    var body = $("hist-body");
    body.innerHTML = "";
    rows.forEach(function (r) {
      var tr = el("tr");
      tr.innerHTML =
        "<td>" + fmtTime(r.ts) + "</td>" +
        "<td>" + r.type + "</td>" +
        "<td class='addr'>" + shortAddr(r.to) + "</td>" +
        "<td>" + (r.type === "Wave" ? cardName(r.cardId) + " <span style='color:var(--gold-aged)'>#" + r.cardId + "</span>" : "—") + "</td>" +
        "<td><a class='txlink' target='_blank' rel='noopener' href='" + txUrl(r.hash) + "'>" + r.hash.slice(0, 10) + "… ↗</a></td>";
      body.appendChild(tr);
    });
  }

  // ---------- WAVE PICKER ----------
  function buildPicker() {
    var sel = $("wave-pick");
    var c = cfg();
    sel.innerHTML = "";
    if (!c.waveCards.length) {
      sel.innerHTML = "<option value=''>— wave metadata NOT CONFIGURED —</option>";
      sel.disabled = true;
      return;
    }
    // group by faction
    var groups = { devas: [], asuras: [], vanaras: [], nagas: [], other: [] };
    c.waveCards.forEach(function (w) {
      (groups[w.faction] || groups.other).push(w);
    });
    Object.keys(groups).forEach(function (f) {
      if (!groups[f].length) return;
      var og = el("optgroup");
      og.label = f.charAt(0).toUpperCase() + f.slice(1);
      groups[f]
        .sort(function (a, b) {
          return Number(a.cardId) - Number(b.cardId);
        })
        .forEach(function (w) {
          var o = el("option");
          o.value = w.cardId;
          // LEG1.5: a "held" seat (e.g. The Setu Stones, reserved for wave-1.1) is shown but NOT droppable.
          if (w.status === "held") {
            o.textContent = w.name + "  (#" + w.cardId + ") — HELD";
            o.disabled = true;
          } else {
            o.textContent = w.name + "  (#" + w.cardId + ")";
          }
          og.appendChild(o);
        });
      sel.appendChild(og);
    });
  }

  // ---------- CONFIGURATION panel (localStorage override) ----------
  function fillCfgForm() {
    var c = cfg();
    $("cfg-access").value = c.accessNFT || "";
    $("cfg-wave").value = c.waveCardNFT || "";
    if ($("cfg-dyc")) $("cfg-dyc").value = c.dycoin || ""; // S9
    if ($("cfg-sale")) $("cfg-sale").value = c.dycoinSale || ""; // M-F2
    if ($("cfg-vault")) $("cfg-vault").value = c.vestingVault || ""; // M-F3
    if ($("cfg-staking")) $("cfg-staking").value = c.holderStaking || ""; // M-F3
    if ($("cfg-dropdesk")) $("cfg-dropdesk").value = c.dropDesk || ""; // M-F6
    $("cfg-deploy").value = c.deployBlock || 0;
    $("cfg-readrpc").value = c.readRpcUrl || "";
    if ($("cfg-logchunk")) $("cfg-logchunk").value = c.logChunk || LOG_CHUNK_START; // GATE-FIX-1
    if ($("cfg-roburl")) $("cfg-roburl").value = c.robotUrl || ""; // S-ROBOT-COUPON-1
    if ($("cfg-robtoken")) $("cfg-robtoken").value = c.robotToken || "";
    $("cfg-cards").value = c.waveCards.length ? JSON.stringify(c.waveCards, null, 2) : "";
    // (4) persistent readout: what the picker actually got, always visible in the config panel
    var n = c.waveCards.length;
    var src = $("cfg-source");
    src.textContent = "Active source: " + c.source + " · wave cards loaded: " + (n || "NONE — picker disabled");
    src.style.color = n ? "var(--gold-aged)" : "var(--ember)";
  }

  // (1) Tolerant JSON: copy-paste from a doc/chat brings smart quotes + trailing commas.
  function sanitizeJson(s) {
    return s
      .replace(/[“”]/g, '"') // “ ” curly double quotes -> "
      .replace(/[‘’]/g, "'") // ‘ ’ curly single quotes -> '
      .replace(/,(\s*[}\]])/g, "$1") // trailing comma before } or ]
      .trim();
  }

  function warn(msg, txt) {
    msg.textContent = txt;
    msg.style.color = "var(--ember)";
  }

  function saveCfg() {
    var msg = $("cfg-msg");
    withEthers().then(function () {
      var a = $("cfg-access").value.trim();
      var w = $("cfg-wave").value.trim();
      var d = $("cfg-dyc") ? $("cfg-dyc").value.trim() : ""; // S9 DYC token
      var sl = $("cfg-sale") ? $("cfg-sale").value.trim() : ""; // M-F2 DYCoinSale
      var vv = $("cfg-vault") ? $("cfg-vault").value.trim() : ""; // M-F3 VestingVault
      var hs = $("cfg-staking") ? $("cfg-staking").value.trim() : ""; // M-F3 HolderStaking
      var dk = $("cfg-dropdesk") ? $("cfg-dropdesk").value.trim() : ""; // M-F6 DropDesk
      var pa = a ? parseAddr(a) : null;
      var pw = w ? parseAddr(w) : null;
      var pd = d ? parseAddr(d) : null;
      var ps = sl ? parseAddr(sl) : null;
      var pvv = vv ? parseAddr(vv) : null;
      var phs = hs ? parseAddr(hs) : null;
      var pdd = dk ? parseAddr(dk) : null;
      if (a && !pa) return warn(msg, "AccessNFT address is not a valid checksummed address. Nothing saved.");
      if (w && !pw) return warn(msg, "WaveCardNFT address is not a valid checksummed address. Nothing saved.");
      if (d && !pd) return warn(msg, "DYC token address is not a valid checksummed address. Nothing saved.");
      if (sl && !ps) return warn(msg, "DYCoinSale address is not a valid checksummed address. Nothing saved.");
      if (vv && !pvv) return warn(msg, "VestingVault address is not a valid checksummed address. Nothing saved.");
      if (hs && !phs) return warn(msg, "HolderStaking address is not a valid checksummed address. Nothing saved.");
      if (dk && !pdd) return warn(msg, "DropDesk address is not a valid checksummed address. Nothing saved.");

      var rawCards = $("cfg-cards").value.trim();
      var cards;
      if (rawCards) {
        try {
          cards = JSON.parse(sanitizeJson(rawCards));
        } catch (e) {
          return warn(msg, "Wave cards are not valid JSON (check quotes/commas). Nothing saved.");
        }
        if (!Array.isArray(cards)) return warn(msg, "Wave cards must be a JSON array [ … ]. Nothing saved.");
        var factions = { devas: 1, asuras: 1, vanaras: 1, nagas: 1 };
        for (var i = 0; i < cards.length; i++) {
          var cd = cards[i];
          if (cd == null || cd.cardId == null || isNaN(Number(cd.cardId)) || !cd.name || !factions[cd.faction]) {
            return warn(
              msg,
              "Card #" + (i + 1) + " needs {cardId:number, name, faction ∈ devas|asuras|vanaras|nagas}. Nothing saved."
            );
          }
          cd.cardId = Number(cd.cardId);
        }
      } else {
        // (2 — RULED) empty textarea: PRESERVE the previously-stored wave cards; never blank a prior valid list.
        cards = override().waveCards || [];
      }

      var readRpc = $("cfg-readrpc").value.trim();
      if (readRpc && !/^https?:\/\//i.test(readRpc)) {
        return warn(msg, "Read RPC URL must be an http(s) URL. Nothing saved.");
      }
      // GATE-FIX-1 — the starting getLogs width. Blank = the default start; a number must be sane (the road refuses
      // to issue anything narrower than LOG_CHUNK_FLOOR, and nothing public serves beyond ~10k).
      var lcRaw = $("cfg-logchunk") ? $("cfg-logchunk").value.trim() : "";
      var lc = lcRaw === "" ? LOG_CHUNK_START : Number(lcRaw);
      if (!(Number.isFinite(lc) && lc >= LOG_CHUNK_FLOOR && lc <= 50000)) {
        return warn(msg, "Starting getLogs span must be a number between " + LOG_CHUNK_FLOOR + " and 50000 (blank = " + LOG_CHUNK_START + "). Nothing saved.");
      }
      var robUrl = $("cfg-roburl") ? $("cfg-roburl").value.trim() : ""; // S-ROBOT-COUPON-1
      if (robUrl && !/^https?:\/\//i.test(robUrl)) {
        return warn(msg, "Robot base URL must be an http(s) URL. Nothing saved.");
      }
      var robTok = $("cfg-robtoken") ? $("cfg-robtoken").value.trim() : "";
      var o = {
        accessNFT: pa,
        waveCardNFT: pw,
        dycoin: pd, // S9
        dycoinSale: ps, // M-F2
        vestingVault: pvv, // M-F3
        holderStaking: phs, // M-F3
        dropDesk: pdd, // M-F6
        deployBlock: Number($("cfg-deploy").value) || 0,
        readRpcUrl: readRpc || null,
        logChunk: Math.floor(lc), // GATE-FIX-1
        robotUrl: robUrl || null, // S-ROBOT-COUPON-1 — robot base URL
        robotToken: robTok || null, // S-ROBOT-COUPON-1 — admin bearer, localStorage-only
        waveCards: cards,
      };
      localStorage.setItem(LS_KEY, JSON.stringify(o));

      // (3) accurate per-save message; (2) persistent notice when the stored list is empty
      var n = cards.length;
      if (n > 0) {
        msg.textContent = "Saved · " + n + " wave card" + (n === 1 ? "" : "s") + " loaded. Nothing was committed.";
        msg.style.color = "var(--flame-core)";
      } else {
        warn(msg, "Saved addresses · WAVE CARDS NOT SET — the picker stays disabled. Paste the wave-card JSON and Save again.");
      }
      histLoaded = false;
      archiveSpanReset(); // GATE-FIX-1: a new endpoint (or a new starting width) means the discovered caps are stale
      buildPicker();
      fillCfgForm();
      refreshGate();
    });
  }

  function clearCfg() {
    localStorage.removeItem(LS_KEY);
    archiveSpanReset(); // GATE-FIX-1
    $("cfg-msg").textContent = "Cleared. Reverted to admin-config.js.";
    $("cfg-msg").style.color = "var(--flame-core)";
    histLoaded = false;
    buildPicker();
    fillCfgForm();
    refreshGate();
  }

  // ---------- APPROVE BUYERS (M-F2) — EIP-712 allowlist vouchers, no-server ----------
  var SALE_ABI = [
    "function allowlistSigner() view returns (address)",
    "event Purchased(address indexed buyer, uint8 round, address asset, uint256 paid, uint256 usdE18, uint256 dycOut, uint256 liquid)",
  ];
  // STORE-TRACK-1 — the BUNDLE's own event. Deliberately NOT the sale's Purchased: a bundle sale is a PlayStore
  // Bundled log, and counting the wrong event would answer a campaign question with token-sale numbers.
  var PLAYSTORE_ABI = [
    "event Bundled(address indexed buyer, address indexed payAsset, uint256 price, uint256 dyc, uint256 tokenId)",
  ];
  var REG_VAULT_ABI = ["function vestedBalanceOf(address) view returns (uint256)"];
  var REG_STAKE_ABI = [
    "function positionCount(address) view returns (uint256)",
    "function getPosition(address,uint256) view returns (tuple(uint256 principal,uint256 startTime,uint256 rewardClaimed,bool staked,bool principalReleased))",
    "function pendingRoi(address) view returns (uint256)",
  ];
  // staked = Σ live position principal (matches the M-F1 dashboard; vested-registered ROI positions are NOT
  // counted by stakedPrincipalOf, so we sum positions the same way the holder's own dashboard does)
  function stakedOf(stake, wallet) {
    return stake.positionCount(wallet).then(function (n) {
      var reads = [];
      for (var i = 0; i < Number(n); i++) reads.push(stake.getPosition(wallet, i));
      return Promise.all(reads).then(function (ps) {
        var total = 0n;
        ps.forEach(function (p) { if (!p.principalReleased) total += p.principal; });
        return total;
      });
    });
  }
  var registryRows = []; // last-loaded rows, for CSV export
  var approvedList = []; // merged {wallet, sig} (existing allowlist.json + this session's signs)
  var saleSigner = null; // last-read sale.allowlistSigner()

  function refreshApprovePanel() {
    if (P2_ON) return refreshRegistryP2();   // VEST-100-1 PHASE 2 — Approve Buyers has no working parts; the Registry gate adds the master
    var st = $("approve-status");
    var c = cfg();
    setPanelEnabled("approve", false);
    setPanelEnabled("registry", false);
    var rst = $("registry-status");
    if (!c.dycoinSale) {
      if (st) st.innerHTML = "<span class='mono'>DYCoinSale NOT CONFIGURED</span> — set the sale address in Configuration to approve buyers.";
      if (rst) rst.innerHTML = "<span class='mono'>DYCoinSale NOT CONFIGURED</span> — set the sale address to read the registry.";
      return;
    }
    withEthers().then(function () {
      var sale = new ethersRef.Contract(c.dycoinSale, SALE_ABI, readProvider());
      return sale.allowlistSigner();
    }).then(function (signer) {
      saleSigner = signer;
      var me = window.DYWallet.state.address;
      var isSigner = eq(signer, me);
      if (isSigner) {
        setPanelEnabled("approve", true);
        setPanelEnabled("registry", true);
        st.innerHTML = "You are the sale's allowlist signer — your signatures count. " +
          "<span class='mono'>" + shortAddr(me) + "</span>";
        st.style.color = "var(--flame-core)";
        if (rst) { rst.innerHTML = "Registry unlocked — you are the sale's allowlist signer. Reads on-chain only; nothing is signed."; rst.style.color = "var(--flame-core)"; }
        loadExistingAllowlist();
      } else {
        setPanelEnabled("approve", false);
        setPanelEnabled("registry", false);
        st.innerHTML = "<span class='bad'>This wallet is not the sale's allowlist signer</span>, so its signatures would be rejected on-chain. " +
          "Connect the approving wallet. Expected: <span class='mono'>" + shortAddr(signer) + "</span>.";
        st.style.color = "var(--gold-aged)";
        if (rst) { rst.innerHTML = "<span class='bad'>Registry locked</span> — connect the sale's allowlist signer wallet to view purchases. Expected: <span class='mono'>" + shortAddr(signer) + "</span>."; rst.style.color = "var(--gold-aged)"; }
      }
    }).catch(function () {
      st.innerHTML = "<span class='bad'>Could not read the sale</span> — check the DYCoinSale address in Configuration.";
    });
  }

  // VEST-100-1 PHASE 2 — THE REGISTRY GATE (owner ruling R2, 30 Nov 2026): it unlocks for the sale's allowlistSigner (as
  // before) OR for factory.master(), read on chain — the Vested Drop panel's check. It still only reads. Approve Buyers stays
  // off: in phase 2 it has no working parts (ruling R1). A failed master read leaves only the signer check.
  function refreshRegistryP2() {
    var c = cfg();
    setPanelEnabled("registry", false);
    var ap = $("panel-approve");
    if (ap) ap.style.opacity = "1";   // the one line is information, never dimmed
    var rst = $("registry-status");
    if (!c.dycoinSale) {
      if (rst) rst.innerHTML = "<span class='mono'>DYCoinSale NOT CONFIGURED</span> — set the sale address to read the registry.";
      return;
    }
    withEthers().then(function () {
      var sale = new ethersRef.Contract(c.dycoinSale, SALE_ABI, readProvider());
      return Promise.all([sale.allowlistSigner(), new ethersRef.Contract(VD_FACTORY, VD_FACTORY_ABI, readProvider()).master().catch(function () { return null; })]);
    }).then(function (r) {
      var signer = r[0], master = r[1];
      saleSigner = signer;
      var me = window.DYWallet.state.address;
      var isSigner = eq(signer, me), isMaster = !!master && eq(master, me);
      if (isSigner || isMaster) {
        setPanelEnabled("registry", true);
        if (rst) {
          rst.innerHTML = isMaster ? P2_COPY.registryMaster : "Registry unlocked — you are the sale's allowlist signer. Reads on-chain only; nothing is signed.";
          rst.style.color = "var(--flame-core)";
        }
        loadExistingAllowlist();
      } else if (rst) {
        rst.innerHTML = P2_COPY.registryLocked;   // owner ruling 12, 1 Dec 2026 — no "Expected" address
        rst.style.color = "var(--gold-aged)";
      }
    }).catch(function () {
      if (rst) rst.innerHTML = "<span class='bad'>Could not read the sale</span> — check the DYCoinSale address in Configuration.";
    });
  }

  // load the currently-published allowlist so signs MERGE (never blow away prior approvals)
  function loadExistingAllowlist() {
    fetch("allowlist.json?nb=" + Date.now()).then(function (r) { return r.json(); }).then(function (a) {
      if (Array.isArray(a) && !approvedList.length) approvedList = a.slice();
      renderAllowlistCount();
    }).catch(function () {});
  }
  function renderAllowlistCount() {
    var n = $("approve-count");
    if (n) n.textContent = approvedList.length ? approvedList.length + " wallet(s) in the list" : "list empty";
  }

  // ---------- PURCHASE REGISTRY (M-F3) — per-wallet chain truth, read-only, zero PII ----------
  function fmtDyc18(v) {
    if (v == null) return "—";
    try { return Number(ethersRef.formatUnits(v, 18)).toLocaleString(undefined, { maximumFractionDigits: 2 }); }
    catch (e) { return "—"; }
  }
  // merge allowlist.json wallets + pasted extras; dedupe (lowercase); keep only valid addresses
  function registryWallets() {
    var raw = ($("registry-input") ? $("registry-input").value : "").split(/[\s,]+/);
    var seen = {}, out = [];
    function add(a) {
      if (!a || !ethersRef.isAddress(a)) return;
      var k = a.toLowerCase();
      if (seen[k]) return;
      seen[k] = 1; out.push(ethersRef.getAddress(a));
    }
    approvedList.forEach(function (e) { add(e.wallet); });
    raw.forEach(add);
    return out;
  }
  // S-REGISTRY-HIST: a "busy" sentinel for the Bought column — distinct from a genuine 0n and from a null (other-column
  // read failure). Compared by reference. renders as "busy", never as a bare dash, so throttle/deadline ≠ a real zero.
  var BOUGHT_BUSY = { busy: true };
  // Sum this wallet's dycOut across its Purchased logs on the SHARED archive history road (S-REGISTRY-HIST): the
  // drpc-first tamed `historyProvider` (built once by loadRegistry, passed in as `saleArchive`), chunked getLogs with
  // withRetry + retry voice, a PER-WALLET raceDeadline(SCAN_DEADLINE_MS), sleep(120) throttle, and isRateLimited/
  // isArchiveError → the "busy" sentinel. Own loop (per-wallet total), but every discipline is a shared primitive — no
  // third copy of retry/deadline logic. Returns a BigInt total, or BOUGHT_BUSY on deadline/rate-limit/archive-exhaustion.
  function boughtOf(saleArchive, wallet, from, latest, onProgress) {
    if (!saleArchive) return Promise.resolve(BOUGHT_BUSY); // the archive road was unavailable this load → busy, not "—"
    var total = 0n, start = from;
    var totalChunks = Math.max(1, Math.ceil((latest - from + 1) / archiveSpan(saleArchive))), idx = 0;
    var deadlineAt = Date.now() + scanDeadlineMs(from, latest, archiveSpan(saleArchive)); // PER-WALLET deadline (owner ruling): a slow wallet → busy, next proceeds
    function step() {
      if (start > latest) return Promise.resolve(total);
      if (Date.now() > deadlineAt) { var de = new Error("scan deadline"); de.__deadline = true; return Promise.reject(de); } // stop issuing chunks past the deadline
      var end = Math.min(start + archiveSpan(saleArchive) - 1, latest); // GATE-FIX-1: self-tuned width
      idx++;
      var label = "chunk " + idx + "/" + totalChunks;
      if (onProgress) onProgress(label);
      return readRangeAdaptive(saleArchive, function (a, b) {
        return saleArchive.queryFilter(saleArchive.filters.Purchased(wallet), a, b);
      }, start, end, function () { if (onProgress) onProgress(label + ", retrying"); }).then(function (evs) {
        evs.forEach(function (ev) { total += ev.args.dycOut; });
        start = end + 1;
        return pace(saleArchive).then(step); // the 120 ms courtesy, skipped on our proxy (RPC-CLEANUP-1)
      });
    }
    return raceDeadline(step(), deadlineAt).catch(function (e) {
      if ((e && e.__deadline) || isRateLimited(e) || isArchiveError(e)) return BOUGHT_BUSY; // plain-words busy, not a bare dash
      throw e; // a genuinely unexpected error still propagates (readRegistryRow's .catch → null → "—")
    });
  }
  function readRegistryRow(c, provider, saleArchive, latest, wallet, onChunk) {
    var reads = [
      boughtOf(saleArchive, wallet, c.deployBlock || 0, latest, onChunk).catch(function () { return null; }),
      c.dycoin ? new ethersRef.Contract(c.dycoin, COIN_ABI, provider).balanceOf(wallet).catch(function () { return null; }) : Promise.resolve(null),
      c.vestingVault ? new ethersRef.Contract(c.vestingVault, REG_VAULT_ABI, provider).vestedBalanceOf(wallet).catch(function () { return null; }) : Promise.resolve(null),
      c.holderStaking ? stakedOf(new ethersRef.Contract(c.holderStaking, REG_STAKE_ABI, provider), wallet).catch(function () { return null; }) : Promise.resolve(null),
      c.holderStaking ? new ethersRef.Contract(c.holderStaking, REG_STAKE_ABI, provider).pendingRoi(wallet).catch(function () { return null; }) : Promise.resolve(null),
    ];
    return Promise.all(reads).then(function (r) {
      var row = { wallet: wallet, bought: r[0], liquid: r[1], vested: r[2], staked: r[3], rewards: r[4] };
      if (!P2_ON) return row;
      // VEST-100-1 PHASE 2: the wallet's locker — what it bought (its own Purchased logs) and its total and released
      // a wallet that never opened one has no locker yet: its four cells read "—" (the CSV's are empty), never the would-be address
      return p2Factory(provider).statusOf(wallet).then(function (st) {
        return p2Factory(provider).isLocker(st[0]).catch(function () { return false; }).then(function (exists) {
          if (!exists) { row.locker = null; row.lockerTotal = null; row.lockerReleased = null; return null; }
          row.locker = st[0]; row.lockerTotal = st[1]; row.lockerReleased = st[2];
          return boughtOf(saleArchive, st[0], c.deployBlock || 0, latest, onChunk).catch(function () { return null; });
        });
      }, function () { row.locker = null; row.lockerTotal = null; row.lockerReleased = null; return null; }).then(function (lb) { row.lockerBought = lb; return row; });
    });
  }
  // ═══════════════ STORE-TRACK-1 · BUNDLE SALES, COUNTED ON CHAIN ═══════════════
  // The campaign's second number. The store's tag says how many people clicked; this says how many bundles the
  // chain actually recorded in the same window. Two independent roads to one truth — a gap between them is the
  // question worth asking (a blocked tag, or a purchase that confirmed after the page stopped waiting).
  //
  // ZERO-PII: the scan reads `Bundled(buyer, ...)` but the buyer is NEVER accumulated, never stored and never
  // rendered. What leaves this function is a COUNT and a DYC TOTAL. The checkpoint carries the same two numbers.
  //
  // THE DATE WINDOW → BLOCKS. Polygon block times drift, so a date cannot be divided into a block number; the
  // mapping is a BINARY SEARCH over block timestamps (`provider.getBlock(n).timestamp`, monotonic by consensus):
  // `from` resolves to the FIRST block at or after 00:00:00Z of the chosen day, `to` to the LAST block at or
  // before 23:59:59Z. ~log2(span) block reads, each cached for the session.
  var blockTsCache = {};
  function blockTs(provider, n) {
    if (blockTsCache[n] != null) return Promise.resolve(blockTsCache[n]);
    return provider.getBlock(n).then(function (b) {
      var t = b && b.timestamp != null ? Number(b.timestamp) : null;
      if (t != null) blockTsCache[n] = t;
      return t;
    });
  }
  // the first block whose timestamp is >= ts, searched inside [lo, hi]; hi + 1 when every block is older
  function blockAtOrAfter(provider, ts, lo, hi) {
    var a = lo, b = hi, best = hi + 1;
    function step() {
      if (a > b) return Promise.resolve(best);
      var mid = Math.floor((a + b) / 2);
      return blockTs(provider, mid).then(function (t) {
        if (t == null) { a = mid + 1; return step(); }      // a hole in the archive: walk right, never guess
        if (t >= ts) { best = mid; b = mid - 1; } else { a = mid + 1; }
        return step();
      });
    }
    return step();
  }
  // the last block whose timestamp is <= ts (one before the first block after it)
  function blockAtOrBefore(provider, ts, lo, hi) {
    return blockAtOrAfter(provider, ts + 1, lo, hi).then(function (n) { return n - 1; });
  }
  // a YYYY-MM-DD in UTC → the day's first second / last second
  function dayStartTs(d) { var t = Date.parse(String(d) + "T00:00:00Z"); return Number.isFinite(t) ? Math.floor(t / 1000) : null; }
  function dayEndTs(d) { var t = Date.parse(String(d) + "T23:59:59Z"); return Number.isFinite(t) ? Math.floor(t / 1000) : null; }

  // The scan itself — the SAME machinery the registry rides (discoverSpan → readRangeAdaptive → chunked walk with a
  // checkpoint after each chunk), reused rather than copied. The checkpoint is keyed by the window so an
  // interrupted scan of the same window resumes; it stores { scannedTo, count, dyc } and nothing else.
  function bundledCkKey(ps, from, to) { return ckptKey("bundled", ps) + "::" + from + "-" + to; }
  function bundledAdvance(key, scannedTo, count, dyc) {
    var prev = ckptGet(key) || {};
    var prevTo = Number(prev.scannedTo) || 0;
    if (!(scannedTo > prevTo)) return prevTo;                 // grow-only, exactly as ckptAdvance is
    ckptSet(key, { scannedTo: scannedTo, count: count, dyc: String(dyc) });
    return scannedTo;
  }
  function scanBundledWindow(ps, from, to, onProgress, deadlineAt) {
    var key = bundledCkKey(ps && ps.target, from, to);
    var ck = ckptGet(key) || {};
    var count = Number(ck.count) || 0, dyc = 0n;
    try { dyc = BigInt(ck.dyc || "0"); } catch (e) { dyc = 0n; }
    var resumeFrom = Number(ck.scannedTo) > 0 && Number(ck.scannedTo) >= from ? Number(ck.scannedTo) + 1 : from;
    var start = resumeFrom;
    var totalChunks = Math.max(1, Math.ceil((to - resumeFrom + 1) / archiveSpan(ps))), idx = 0;
    var reads = function (x, y) { return ps.queryFilter(ps.filters.Bundled(), x, y); };
    function persist(end) {
      var persistTo = Math.min(end, to - HEAD_BUFFER);        // never bookmark the freshest window (replica lag)
      if (persistTo < from) return;
      bundledAdvance(key, persistTo, count, dyc);
    }
    function stepp() {
      if (start > to) return Promise.resolve({ count: count, dyc: dyc });
      if (Date.now() > deadlineAt) { var de = new Error("scan deadline"); de.__deadline = true; return Promise.reject(de); }
      var end = Math.min(start + archiveSpan(ps) - 1, to);
      idx++;
      var label = "chunk " + idx + "/" + totalChunks;
      if (onProgress) onProgress(label);
      return readRangeAdaptive(ps, reads, start, end, function () { if (onProgress) onProgress(label + ", retrying"); }, null, deadlineAt)
        .then(function (evs) {
          evs.forEach(function (ev) { count += 1; dyc += (ev.args && ev.args.dyc != null) ? ev.args.dyc : 0n; });  // the buyer is READ and DROPPED
          persist(end);
          start = end + 1;
          return pace(ps).then(stepp);
        });
    }
    return discoverSpan(ps, reads, resumeFrom).then(function () { return stepp(); }, function () { return stepp(); });
  }

  // the panel driver
  function loadBundleCount() {
    var c = cfg(), st = $("bsale-status"), outEl = $("bsale-out"), btn = $("bsale-load");
    if (!st) return;
    outEl.textContent = "";
    if (!c.playStore) { st.style.color = "var(--gold-aged)"; st.innerHTML = "<span class='bad'>PlayStore not configured</span> — needed to read Bundled logs."; return; }
    var fromD = ($("bsale-from") && $("bsale-from").value) || "", toD = ($("bsale-to") && $("bsale-to").value) || "";
    var tsFrom = fromD ? dayStartTs(fromD) : null, tsTo = toD ? dayEndTs(toD) : null;
    if ((fromD && tsFrom == null) || (toD && tsTo == null)) { st.style.color = "var(--gold-aged)"; st.innerHTML = "<span class='bad'>Dates must be YYYY-MM-DD.</span>"; return; }
    if (tsFrom != null && tsTo != null && tsTo < tsFrom) { st.style.color = "var(--gold-aged)"; st.innerHTML = "<span class='bad'>The window ends before it starts.</span>"; return; }
    if (btn) btn.disabled = true;
    st.style.color = "var(--gold-aged)"; st.innerHTML = "Reading the history…";
    var deployFrom = c.playStoreDeployBlock || c.deployBlock || 0;
    withEthers().then(function () {
      var provider = readProvider();
      return provider.getBlockNumber().then(function (latest) {
        return historyProvider(c.playStore).then(function (h) {
          var ps = new ethersRef.Contract(c.playStore, PLAYSTORE_ABI, h.provider);
          if (h.ownerSkipped) st.innerHTML = ownerSkippedHtml(h.ownerSkipped, 0);
          st.innerHTML = "Finding the window's blocks…";
          var pFrom = tsFrom == null ? Promise.resolve(deployFrom) : blockAtOrAfter(h.provider, tsFrom, deployFrom, latest);
          var pTo = tsTo == null ? Promise.resolve(latest) : blockAtOrBefore(h.provider, tsTo, deployFrom, latest);
          return Promise.all([pFrom, pTo]).then(function (r) {
            var from = Math.max(deployFrom, r[0]), to = Math.min(latest, r[1]);
            if (to < from) return { count: 0, dyc: 0n, from: from, to: to, empty: true };
            var deadlineAt = Date.now() + scanDeadlineMs(from, to, archiveSpan(ps));
            return raceDeadline(scanBundledWindow(ps, from, to, function (lbl) { st.innerHTML = "Reading Bundled logs — " + lbl + "…"; }, deadlineAt), deadlineAt)
              .then(function (x) { return { count: x.count, dyc: x.dyc, from: from, to: to }; });
          });
        });
      });
    }).then(function (r) {
      if (btn) btn.disabled = false;
      st.style.color = "var(--gold-aged)";
      st.innerHTML = "Blocks " + r.from + "–" + r.to + (r.empty ? " (no blocks in that window yet)" : "") + ".";
      var dycTxt = "0";
      try { dycTxt = ethersRef.formatUnits(r.dyc, 18); } catch (e) {}
      outEl.innerHTML = "<b>" + r.count + "</b> bundle" + (r.count === 1 ? "" : "s") + " sold · <b>" +
        String(dycTxt).replace(/\.0+$/, "") + " DYC</b> delivered. <span class='hint'>Counts only — no wallets are read out of this panel.</span>";
    }).catch(function (e) {
      if (btn) btn.disabled = false;
      console.error("[DY admin] BUNDLE count failed:", { deadline: !!(e && e.__deadline), archive: isArchiveError(e), range: isRangeError(e), error: e });
      st.style.color = "var(--gold-aged)";
      st.innerHTML = "<span class='bad'>" + (e && e.__deadline ? "The scan ran long — press again and it resumes where it stopped." : "Could not read the chain just now — try again.") + "</span>";
    });
  }

  function loadRegistry() {
    var c = cfg(), out = $("registry-results"), cnt = $("registry-count");
    if (!c.dycoinSale) { out.innerHTML = "<div class='q'>Configure the DYCoinSale address first.</div>"; return; }
    var wallets = registryWallets();
    if (!wallets.length) { out.innerHTML = "<div class='q'>No wallets — the allowlist is empty and no extra wallets were pasted.</div>"; cnt.textContent = ""; return; }
    out.innerHTML = "<div class='q'>Reading " + wallets.length + " wallet(s) from chain…</div>";
    cnt.textContent = "";
    registryRows = [];
    var setAside = [];
    withEthers().then(function () {
      if (!P2_ON) return;
      // VEST-100-1 PHASE 2: a locker is never a buyer row of its own — its purchases show on its person's row
      return Promise.all(wallets.map(function (w) { return p2Factory().isLocker(w).catch(function () { return false; }); })).then(function (isL) {
        setAside = wallets.filter(function (w, i) { return isL[i]; });
        wallets = wallets.filter(function (w, i) { return !isL[i]; });
      });
    }).then(function () {
      var provider = readProvider();
      return provider.getBlockNumber().then(function (latest) {
        // S-REGISTRY-HIST: build the ARCHIVE getLogs provider ONCE (drpc-first, tamed) for the deep Purchased scan; the
        // other columns stay on readProvider (eth_call). If the archive road is unavailable, saleArchive=null → every
        // Bought cell renders "busy" while the eth_call columns still load.
        return historyProvider(c.dycoinSale).then(function (h) { return h.provider; }, function () { return null; }).then(function (archiveProv) {
          var saleArchive = archiveProv ? new ethersRef.Contract(c.dycoinSale, SALE_ABI, archiveProv) : null;
          // sequential — gentle on the RPC, and order-stable for the table
          var i = 0;
          function next() {
            if (i >= wallets.length) return Promise.resolve();
            var wi = i + 1;
            function onChunk(label) { cnt.textContent = "wallet " + wi + "/" + wallets.length + " · " + label; } // "wallet i/N · chunk j/M"
            return readRegistryRow(c, provider, saleArchive, latest, wallets[i], onChunk).then(function (row) {
              registryRows.push(row); i++;
              out.innerHTML = renderRegistryTable(registryRows, wallets.length);
              return next();
            });
          }
          return next();
        });
      });
    }).then(function () {
      cnt.textContent = registryRows.length + " wallet(s) read";
      out.innerHTML = renderRegistryTable(registryRows, wallets.length) +
        (setAside.length ? "<div class='reg-setaside' style='font-size:0.82rem;margin:8px 0 10px;line-height:1.5;color:var(--flame-core)'>Set aside — " + setAside.map(function (a) { return "<span class='mono'>" + shortAddr(a) + "</span>"; }).join(", ") + ": " + P2_COPY.registryLocker + ".</div>" : "");
    }).catch(function () {
      out.innerHTML = "<div class='q bad'>Could not read the registry — check the contract addresses and network.</div>";
    });
  }
  function renderRegistryTable(rows, expected) {
    var tot = { bought: 0n, liquid: 0n, vested: 0n, staked: 0n, rewards: 0n };
    var any = { bought: false, liquid: false, vested: false, staked: false, rewards: false };
    rows.forEach(function (r) {
      ["bought", "liquid", "vested", "staked", "rewards"].forEach(function (k) {
        if (typeof r[k] === "bigint") { tot[k] += r[k]; any[k] = true; } // skips null AND the BOUGHT_BUSY sentinel (never sum a busy read)
      });
    });
    function cell(v) { return "<td class='num'>" + fmtDyc18(v) + "</td>"; }
    // S-REGISTRY-HIST: the Bought cell shows "busy" for a throttled/deadline-hit read — muted italic, visually distinct
    // from BOTH a real 0 (a plain numeral) and a "—" (a genuine null read). Explicit inline style (the .bad class is unstyled here).
    function boughtCell(v) { return v === BOUGHT_BUSY ? "<td class='num'><span style=\"color:var(--gold-aged);font-style:italic\">busy</span></td>" : cell(v); }
    var nw = P2_ON ? " style='white-space:nowrap'" : "";   // VEST-100-1 PHASE 2: the locker address and the total label never break
    var body = rows.map(function (r) {
      return "<tr><td class='mono'>" + shortAddr(r.wallet) + "</td>" +
        boughtCell(r.bought) + cell(r.liquid) + cell(r.vested) + cell(r.staked) + cell(r.rewards) +
        (P2_ON ? "<td class='mono reg-locker'" + nw + ">" + (r.locker ? shortAddr(r.locker) : "—") + "</td>" + boughtCell(r.lockerBought) + cell(r.lockerTotal) + cell(r.lockerReleased) : "") + "</tr>";
    }).join("");
    var totalRow = "<tr class='tot'><td class='mono'" + nw + ">TOTAL · " + rows.length + " wallet(s)</td>" +
      "<td class='num'>" + (any.bought ? fmtDyc18(tot.bought) : "—") + "</td>" +
      "<td class='num'>" + (any.liquid ? fmtDyc18(tot.liquid) : "—") + "</td>" +
      "<td class='num'>" + (any.vested ? fmtDyc18(tot.vested) : "—") + "</td>" +
      "<td class='num'>" + (any.staked ? fmtDyc18(tot.staked) : "—") + "</td>" +
      "<td class='num'>" + (any.rewards ? fmtDyc18(tot.rewards) : "—") + "</td>" + (P2_ON ? p2Totals(rows) : "") + "</tr>";
    return "<div class='reg-note'>All amounts in DYC. Bought = Σ dycOut from the sale's <span class='mono'>Purchased</span> logs. " +
      "Liquid/Vested/Staked/Rewards are live contract reads. Wallets only — no names.</div>" +
      "<div class='reg-tablewrap'><table class='grid reg-table'><thead><tr>" +
      "<th>Wallet</th><th class='num'>Bought</th><th class='num'>Liquid</th><th class='num'>Vested</th><th class='num'>Staked</th><th class='num'>Rewards</th>" +
      (P2_ON ? "<th>Locker</th><th class='num'>Locker bought</th><th class='num'>Locker total</th><th class='num'>Locker released</th>" : "") +
      "</tr></thead><tbody>" + body + totalRow + "</tbody></table></div>";
  }
  // VEST-100-1 PHASE 2: the locker columns' totals (a busy or failed read is never summed)
  function p2Totals(rows) {
    var t = { lockerBought: 0n, lockerTotal: 0n, lockerReleased: 0n }, a = {};
    rows.forEach(function (r) { ["lockerBought", "lockerTotal", "lockerReleased"].forEach(function (k) { if (typeof r[k] === "bigint") { t[k] += r[k]; a[k] = true; } }); });
    return "<td></td>" + ["lockerBought", "lockerTotal", "lockerReleased"].map(function (k) { return "<td class='num'>" + (a[k] ? fmtDyc18(t[k]) : "—") + "</td>"; }).join("");
  }
  function downloadRegistryCsv() {
    if (!registryRows.length) return;
    function n(v) { if (v == null) return ""; try { return ethersRef.formatUnits(v, 18); } catch (e) { return ""; } }
    var lines = ["wallet,bought_dyc,liquid_dyc,vested_dyc,staked_dyc,rewards_dyc" + (P2_ON ? ",locker,locker_bought_dyc,locker_total_dyc,locker_released_dyc" : "")];
    registryRows.forEach(function (r) {
      var bought = r.bought === BOUGHT_BUSY ? "busy" : n(r.bought); // S-REGISTRY-HIST: don't emit an empty cell for a busy read
      var cols = [r.wallet, bought, n(r.liquid), n(r.vested), n(r.staked), n(r.rewards)];
      if (P2_ON) cols.push(r.locker || "", r.lockerBought === BOUGHT_BUSY ? "busy" : n(r.lockerBought), n(r.lockerTotal), n(r.lockerReleased));
      lines.push(cols.join(","));
    });
    var blob = new Blob([lines.join("\n") + "\n"], { type: "text/csv" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "purchase-registry.csv";
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  // ---------- TORANA CLAIMS (TORANA-AUTO-1, owner rulings 2026-10-29) — the automatic Torana for ICO buyers of USD 100+ ----------
  // REPLACES S-TORANA-1's "Torana Release" (owner ruling: its USD bands and its direct-mint button are RETIRED). The rule now
  // lives on chain: ToranaIcoClaim mints ONE Torana to any wallet whose ICO spend (presale + public) is USD 100 or more, one
  // per wallet for life, holders refused. This panel is read-only chain truth — every ICO buyer from the sale's Purchased
  // logs (the shared archive road), each one's standing from the contract's own status() — plus "Claim for these", which
  // sends claimFor(buyer) from the CONNECTED wallet: anyone may, the Torana always goes to the buyer, the sender pays only
  // the network fee. The approval bot (TORANA_AUTO) does the same on its own; this is the owner's manual road beside it.
  var toranaGateToken = 0;
  var TCLAIM_ABI = ["function status(address) view returns (uint8, uint256, uint256)", "function claimFor(address) returns (uint256)",
    "function claimedTokenId(address) view returns (uint256)",
    "error NotEligible(address buyer, uint256 spentUsdE18)", "error AlreadyClaimed(address buyer)", "error HoldsTorana(address buyer)",
    "error NotAuthorizedMinter(address caller)", "error AlreadyHolds(address holder)", "error ERC721InvalidReceiver(address receiver)"];
  var TORANA_CLAIM_GAS = 250000;   // measured 141,353–145,788 on a fork (2026-10-29); room for a smart-account receiver
  var TSTATUS = ["eligible", "below USD 100", "claimed here", "holds a Torana"];
  function toranaUsd2dp(e18) { try { return Number(ethersRef.formatUnits(e18, 18)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); } catch (e) { return "?"; } }
  function toranaDim(on) { var p = $("panel-torana"); if (p) p.style.opacity = on ? "1" : "0.7"; }

  // INDEPENDENT async gate: DARK if the claim contract is unset; otherwise any connected wallet on the right chain may read
  // the list and claim for a buyer. The status line says whether claims are ON (the master's setMinter) — read from chain.
  function refreshToranaPanel() {
    var st = $("torana-status"); if (!st) return;
    var c = cfg(), s = window.DYWallet.state;
    var find = $("torana-find"), go = $("torana-claim-these");
    function lock(html, lit) { st.innerHTML = html; if (find) find.disabled = true; if (go) go.disabled = true; toranaDim(!!lit); }
    if ($("torana-list")) $("torana-list").innerHTML = "";
    if ($("torana-count")) $("torana-count").textContent = "";
    if ($("torana-results")) $("torana-results").innerHTML = "";
    if (!c.toranaClaim || !c.accessNFT) { st.style.color = "var(--gold-aged)"; lock("<span class='mono'>ToranaIcoClaim not configured</span> — set it in admin-config.js.", false); return; }
    if (!s.hasProvider || !s.connected) { st.style.color = "var(--gold-aged)"; lock("Connect any wallet to read the Torana claims.", false); return; }
    if (!s.chainOk) { st.style.color = "var(--gold-aged)"; lock("Wrong network — cross to " + PLAYER.chain.name + " to read the claims.", false); return; }
    var myToken = ++toranaGateToken;
    st.style.color = "var(--gold-aged)"; st.innerHTML = "Reading the claim switch…"; toranaDim(true);
    withEthers().then(function () {
      return new ethersRef.Contract(c.accessNFT, ACCESS_ABI, readProvider()).authorizedMinters(P2_ON ? P2_CLAIM : c.toranaClaim).then(function (on) {   // PHASE 2: the new claim's switch
        if (myToken !== toranaGateToken) return;
        st.style.color = on ? "var(--flame-core)" : "var(--gold-aged)";
        st.innerHTML = on
          ? "Claims are <b>ON</b> (the master's setMinter). Find the ICO buyers to see where each one stands."
          : "<span class='bad'>Claims are OFF</span> — the master's <span class='mono'>setMinter(claim, false)</span>. The list still reads; nothing can be claimed until it is switched on.";
        if (find) find.disabled = false;
        if (go) go.disabled = true;
      });
    }).catch(function () { if (myToken === toranaGateToken) { st.style.color = "var(--gold-aged)"; lock("<span class='bad'>Could not read the claim switch</span> — check the network.", false); } });
  }



  // single UNFILTERED Purchased() scan, usdE18 summed per buyer — the shared archive road primitives (no third copy).
  //
  // GATE-FIX-1 — now CHECKPOINTED (grow-only), the wallet.js treasury mechanism in the dyadmin:: namespace:
  //   • the high-water block AND the running per-buyer totals persist together, because a resumed scan that kept
  //     only the block would silently forget every purchase before it — the totals ARE the scan's product;
  //   • resume at scannedTo + 1; the deploy block on a first run;
  //   • persist after EACH chunk, never above latest - HEAD_BUFFER (replica lag near the head must never be
  //     bookmarked away), and never backwards (ckptAdvance refuses a lower mark);
  //   • so a deadline is no longer a loss — the next FIND ELIGIBLE resumes where this one stopped.
  // Zero-PII: the stored shape is wallets + USD strings, nothing else.
  function scanPurchasedByBuyer(sale, from, latest, onProgress, deadlineAt, ckKey) {
    var key = ckKey || ckptKey("purchased", sale && sale.target);
    var ck = ckptGet(key) || {};
    var byBuyer = {};
    // rehydrate the running totals (JSON carries them as strings; the scan sums BigInt)
    var stored = ck.totals || {};
    for (var a in stored) { if (Object.prototype.hasOwnProperty.call(stored, a)) { try { byBuyer[a] = BigInt(stored[a]); } catch (e) {} } }
    var resumeFrom = Number(ck.scannedTo) > 0 && Number(ck.scannedTo) >= from ? Number(ck.scannedTo) + 1 : from;
    var start = resumeFrom;
    var totalChunks = Math.max(1, Math.ceil((latest - resumeFrom + 1) / archiveSpan(sale))), idx = 0;
    function persist(end) {
      var persistTo = Math.min(end, latest - HEAD_BUFFER); // never bookmark the freshest window
      if (persistTo < from) return;                        // nothing durable yet (contract younger than the buffer)
      var flat = {};
      for (var k in byBuyer) { if (Object.prototype.hasOwnProperty.call(byBuyer, k)) flat[k] = byBuyer[k].toString(); }
      ckptAdvance(key, persistTo, flat);
    }
    function stepp() {
      if (start > latest) return Promise.resolve(byBuyer);
      if (Date.now() > deadlineAt) { var de = new Error("scan deadline"); de.__deadline = true; return Promise.reject(de); }
      var end = Math.min(start + archiveSpan(sale) - 1, latest); // GATE-FIX-1: self-tuned width, known before chunk 1
      idx++;
      var label = "chunk " + idx + "/" + totalChunks;
      if (onProgress) onProgress(label);
      return readRangeAdaptive(sale, function (x, y) { return sale.queryFilter(sale.filters.Purchased(), x, y); }, start, end,
        function () { if (onProgress) onProgress(label + ", retrying"); }, null, deadlineAt).then(function (evs) {
        evs.forEach(function (ev) { var b = (ev.args.buyer || "").toLowerCase(); byBuyer[b] = (byBuyer[b] || 0n) + ev.args.usdE18; });
        persist(end);
        start = end + 1;
        return pace(sale).then(stepp);
      });
    }
    // learn the width first (≈7 fast refusals at worst), so chunk 1 is right-sized and banks on its own
    return discoverSpan(sale, function (x, y) { return sale.queryFilter(sale.filters.Purchased(), x, y); }, resumeFrom)
      .then(function () { return stepp(); }, function () { return stepp(); }); // discovery is an optimisation, never a gate
  }

  function toranaFindEligible() {
    var c = cfg(), st = $("torana-status"), listEl = $("torana-list"), cntEl = $("torana-count"), go = $("torana-claim-these"), find = $("torana-find");
    if (!c.dycoinSale) { st.style.color = "var(--gold-aged)"; st.innerHTML = "<span class='bad'>DYCoinSale not configured</span> — needed to read purchases."; return; }
    if (!c.toranaClaim) { refreshToranaPanel(); return; }
    if (find) find.disabled = true;
    if (go) go.disabled = true;
    listEl.innerHTML = ""; cntEl.textContent = "";
    st.style.color = "var(--gold-aged)"; st.innerHTML = "Reading the history…";
    withEthers().then(function () {
      var provider = readProvider();
      return provider.getBlockNumber().then(function (latest) {
        return historyProvider(c.dycoinSale).then(function (h) {
          var sale = new ethersRef.Contract(c.dycoinSale, SALE_ABI, h.provider);
          if (h.ownerSkipped) {
            var plannedFrom = c.deployBlock || 0;
            var ckPre = ckptGet(ckptKey("purchased", c.dycoinSale)) || {};
            var startAt = Number(ckPre.scannedTo) > 0 && Number(ckPre.scannedTo) >= plannedFrom ? Number(ckPre.scannedTo) + 1 : plannedFrom;
            st.style.color = "var(--gold-aged)";
            st.innerHTML = ownerSkippedHtml(h.ownerSkipped, Math.max(1, Math.ceil((latest - startAt + 1) / archiveSpan(h.url))));
          }
          var ckKey = ckptKey("purchased", c.dycoinSale);
          var ck = ckptGet(ckKey) || {};
          var from = c.deployBlock || 0;
          var resumeFrom = Number(ck.scannedTo) > 0 && Number(ck.scannedTo) >= from ? Number(ck.scannedTo) + 1 : from;
          var deadlineAt = Date.now() + scanDeadlineMs(resumeFrom, latest, archiveSpan(sale));
          if (resumeFrom > from) cntEl.textContent = "resuming from block " + resumeFrom + "…";
          return raceDeadline(scanPurchasedByBuyer(sale, from, latest, function (lbl) { cntEl.textContent = lbl; }, deadlineAt, ckKey), deadlineAt);
        });
      });
    }).then(function (byBuyer) {
      if (P2_ON) return toranaStandingP2(byBuyer, cntEl);   // VEST-100-1 PHASE 2: people, through the new claim
      // the scan names the buyers; their standing is the CONTRACT'S answer (status), never the scan's sum
      var buyers = Object.keys(byBuyer);
      var claim = new ethersRef.Contract(c.toranaClaim, TCLAIM_ABI, readProvider());
      cntEl.textContent = "reading the standing of " + buyers.length + " ICO buyer(s)…";
      return Promise.all(buyers.map(function (a) {
        return claim.status(a).then(function (r) {
          var row = { addr: a, s: Number(r[0]), spent: r[1], short: r[2], id: null };
          if (row.s !== 2) return row;
          return claim.claimedTokenId(a).then(function (id) { row.id = id.toString(); return row; }, function () { return row; });
        }, function () { return { addr: a, s: -1, spent: byBuyer[a], short: 0n, id: null }; });
      })).then(function (rows) {
        var order = [0, -1, 1, 2, 3];
        rows.sort(function (x, y) { return order.indexOf(x.s) - order.indexOf(y.s) || ((y.spent > x.spent) ? 1 : (y.spent < x.spent ? -1 : 0)); });
        renderToranaList(rows);
      });
    }).catch(function (e) {
      if (find) find.disabled = false;
      console.error("[DY admin] TORANA claims read failed:", { deadline: !!(e && e.__deadline), rateLimited: isRateLimited(e), archive: isArchiveError(e),
        range: isRangeError(e), code: e && (e.code || (e.error && e.error.code)), shortMessage: e && e.shortMessage, message: e && e.message }, e);
      if ((e && e.__deadline) || isRateLimited(e) || isArchiveError(e)) { st.style.color = "var(--gold-aged)"; st.innerHTML = "<span class='bad'>The site's read proxy is busy or unreachable — try again in a moment.</span> <button type='button' class='try-again' id='torana-try-again' style='background:none;border:1px solid currentColor;color:var(--gold-burnished, #d9a84e);border-radius:6px;padding:2px 10px;margin-left:6px;font:inherit;font-size:.9em;cursor:pointer'>Try again</button>"; var tg = $("torana-try-again"); if (tg) tg.onclick = toranaFindEligible; }   // RPC-CLEANUP-1 (docs/READ_ROAD_v1.md §2)
      else { st.style.color = "var(--gold-aged)"; st.innerHTML = "<span class='bad'>Could not read purchases</span> — check the DYCoinSale address + network."; }
    });
  }

  // VEST-100-1 PHASE 2 — every buyer the sale's Purchased logs name, a Locker mapped to its PERSON (the factory's
  // LockerCreated, cached); a LockerCreated alone (a drop or openLocker) never makes anyone a buyer. Each person's standing
  // is the NEW claim's checks: wallet + Locker spend (spentUsdE18), claimed here, claimed at the old claim, holds a Torana.
  // Codes: 0 eligible · 1 below USD 100 · 2 claimed here · 3 holds a Torana · 4 claimed at the old claim · -1 unreadable.
  function toranaStandingP2(byBuyer, cntEl) {
    var c = cfg();
    return lockerOwners(function (lbl) { cntEl.textContent = lbl; }).then(function (owners) {
      var people = {};
      Object.keys(byBuyer).forEach(function (b) { people[owners[b] || b] = 1; });   // a Locker is its person, once
      var list = Object.keys(people);
      var rp = readProvider(), k = new ethersRef.Contract(P2_CLAIM, TCLAIM2_ABI, rp);
      var old = new ethersRef.Contract(c.toranaClaim, TCLAIM_ABI.concat(["function claimed(address) view returns (bool)"]), rp);
      var nft = new ethersRef.Contract(c.accessNFT, ["function balanceOf(address) view returns (uint256)"], rp);
      var T100 = 100n * 10n ** 18n;
      cntEl.textContent = "reading the standing of " + list.length + " ICO buyer(s)…";
      return Promise.all(list.map(function (a) {
        return Promise.all([k.spentUsdE18(a), k.claimed(a), old.claimed(a), nft.balanceOf(a)]).then(function (q) {
          var s_ = q[1] ? 2 : q[2] ? 4 : q[3] > 0n ? 3 : q[0] < T100 ? 1 : 0;
          return { addr: a, s: s_, spent: q[0], short: q[0] < T100 ? T100 - q[0] : 0n, id: null };
        }, function () { return { addr: a, s: -1, spent: 0n, short: 0n, id: null }; });
      })).then(function (rows) {
        var order = [0, -1, 1, 2, 4, 3];
        rows.sort(function (x, y) { return order.indexOf(x.s) - order.indexOf(y.s) || ((y.spent > x.spent) ? 1 : (y.spent < x.spent ? -1 : 0)); });
        renderToranaList(rows);
      });
    });
  }
  function renderToranaList(rows) {
    var st = $("torana-status"), listEl = $("torana-list"), cntEl = $("torana-count"), find = $("torana-find");
    if (find) find.disabled = false;
    var n = function (k) { return rows.filter(function (r) { return r.s === k; }).length; };
    cntEl.textContent = n(0) + " eligible · " + n(2) + " claimed here · " + (n(4) ? n(4) + " claimed at the old claim · " : "") + n(3) + " hold a Torana · " + n(1) + " below USD 100" + (n(-1) ? " · " + n(-1) + " unreadable" : "") + ".";
    if (!rows.length) { listEl.innerHTML = "<div class='q'>No ICO buyers yet.</div>"; updateToranaClaim(); st.innerHTML = "Read complete — no ICO buyers."; return; }
    var body = rows.map(function (r) {
      var standing = r.s === -1 ? "<span class='bad'>unreadable — retry</span>"
        : r.s === 2 ? "claimed here" + (r.id ? " · Torana #" + r.id : "")
        : r.s === 1 ? "below USD 100 · USD " + toranaUsd2dp(r.short) + " short"
        : r.s === 0 ? "<span style=\"color:var(--flame-core)\">eligible</span>" : r.s === 4 ? "claimed at the old claim" : TSTATUS[r.s];
      return "<tr><td>" + (r.s === 0 ? "<input type='checkbox' class='torana-tick' data-addr='" + r.addr + "' checked>" : "") + "</td>" +
        "<td class='mono'>" + shortAddr(r.addr) + "</td><td class='num'>$" + toranaUsd2dp(r.spent) + "</td><td>" + standing + "</td></tr>";
    }).join("");
    listEl.innerHTML = "<table class='grid'><thead><tr><th>✓</th><th>Wallet</th><th>ICO spend</th><th>Standing</th></tr></thead><tbody>" + body + "</tbody></table>";
    Array.prototype.forEach.call(listEl.querySelectorAll(".torana-tick"), function (cb) { cb.onchange = updateToranaClaim; });
    updateToranaClaim();
    st.style.color = "var(--flame-core)"; st.innerHTML = "Read complete — the ticked rows are eligible and have no Torana yet.";
  }

  function updateToranaClaim() {
    var go = $("torana-claim-these"), listEl = $("torana-list"); if (!go || !listEl) return;
    var k = listEl.querySelectorAll(".torana-tick:checked").length;
    go.disabled = k === 0;
    go.textContent = k ? "Claim for these (" + k + ")" : "Claim for these (none ticked)";
  }

  // Claim for the ticked buyers: one claimFor(buyer) per row from the connected wallet, sequential, each simulated
  // first (a refusal is shown per row and never halts the batch). The Torana goes to the buyer; the sender pays the fee.
  function toranaClaimThese() {
    var c = cfg(), listEl = $("torana-list"), resultsEl = $("torana-results"), st = $("torana-status");
    var addrs = Array.prototype.map.call(listEl.querySelectorAll(".torana-tick:checked"), function (cb) { return ethersRef.getAddress(cb.getAttribute("data-addr")); });
    if (!addrs.length) return;
    if (!confirm("Claim the Torana for " + addrs.length + " buyer(s)? Each is a separate claimFor(buyer) you'll confirm in your wallet; each Torana goes to its buyer.")) return;
    if ($("torana-claim-these")) $("torana-claim-these").disabled = true;
    if ($("torana-find")) $("torana-find").disabled = true;
    var provider = readProvider();
    provider.getSigner().then(function (signer) {
      var claim = P2_ON ? new ethersRef.Contract(P2_CLAIM, TCLAIM2_ABI, signer) : new ethersRef.Contract(c.toranaClaim, TCLAIM_ABI, signer);   // PHASE 2: the new claim, for the person
      resultsEl.innerHTML = "";
      var table = el("table", "grid");
      table.innerHTML = "<thead><tr><th>#</th><th>Buyer</th><th>Status</th><th>Detail / Tx</th></tr></thead>";
      var tb = el("tbody"); table.appendChild(tb); resultsEl.appendChild(table);
      var summary = el("div", "summary"); resultsEl.appendChild(summary);
      var trs = addrs.map(function (a, i) {
        var tr = el("tr");
        tr.innerHTML = "<td>" + (i + 1) + "</td><td class='addr'>" + shortAddr(a) + "</td><td><span class='pill pending'>pending</span></td><td class='detail'>—</td>";
        tb.appendChild(tr); return tr;
      });
      return feeOverrides(provider).then(function (feeOv) {
        var ok = 0, bad = 0, chain = Promise.resolve();
        addrs.forEach(function (a, i) {
          chain = chain.then(function () {
            var cell = trs[i].querySelector(".pill").parentNode, det = trs[i].querySelector(".detail");
            return claim.claimFor.staticCall(a).then(function () {
              var ov = { gasLimit: P2_ON ? TORANA_LOCKER_CLAIM_GAS : TORANA_CLAIM_GAS };
              if (feeOv && feeOv.maxFeePerGas != null) { ov.maxFeePerGas = feeOv.maxFeePerGas; ov.maxPriorityFeePerGas = feeOv.maxPriorityFeePerGas; }
              return claim.claimFor(a, ov).then(function (tx) {
                return tx.wait(1, 180000).then(function (rc) {
                  if (rc && rc.status === 1) { ok++; cell.innerHTML = "<span class='pill success'>success</span>"; det.innerHTML = "<a class='txlink' target='_blank' rel='noopener' href='" + txUrl(tx.hash) + "'>" + tx.hash.slice(0, 10) + "… ↗</a>"; }
                  else { bad++; cell.innerHTML = "<span class='pill revert'>revert</span>"; det.innerHTML = "<a class='txlink' target='_blank' rel='noopener' href='" + txUrl(tx.hash) + "'>tx ↗</a>"; }
                });
              });
            }).catch(function (e) {
              bad++;
              var name = null; try { name = claim.interface.parseError(e && (e.data || (e.info && e.info.error && e.info.error.data))).name; } catch (_) {}
              cell.innerHTML = "<span class='pill fail'>refused</span>";
              det.textContent = name === "ERC721InvalidReceiver" ? "the buyer's wallet refuses NFTs (can't receive yet)"
                : name === "NotAuthorizedMinter" ? "claims are OFF (the master's setMinter)"
                : name === "AlreadyClaimed" || name === "HoldsTorana" || name === "AlreadyHolds" || name === "ClaimedFromOldClaim" ? "already has a Torana"
                : name === "NotEligible" ? "below USD 100" : (e && (e.shortMessage || e.message) || "failed").slice(0, 120);
            }).then(function () {
              summary.innerHTML = "Progress: <b class='good'>" + ok + "</b> claimed · <b class='bad'>" + bad + "</b> refused/failed · " + (addrs.length - ok - bad) + " remaining.";
            });
          });
        });
        return chain.then(function () {
          summary.innerHTML = "Done: <b class='good'>" + ok + "</b> claimed · <b class='bad'>" + bad + "</b> refused/failed, of " + addrs.length + ".";
          st.style.color = "var(--flame-core)"; st.innerHTML = "Claims sent. Find the ICO buyers again to refresh — the claimed rows now read \"claimed here\".";
          if ($("torana-find")) $("torana-find").disabled = false;
        });
      });
    }).catch(function () {
      st.style.color = "var(--gold-aged)"; st.innerHTML = "<span class='bad'>The claims could not start</span> — check your wallet connection.";
      if ($("torana-find")) $("torana-find").disabled = false;
    });
  }


  // EIP-712 sign the Allowlisted(wallet) voucher with the connected (signer) wallet
  function signVoucher(wallet) {
    var c = cfg();
    var provider = new ethersRef.BrowserProvider(window.ethereum);
    return provider.getSigner().then(function (signer) {
      var domain = { name: "DYCoinSale", version: "1", chainId: PLAYER.chain.id, verifyingContract: c.dycoinSale };
      var types = { Allowlisted: [{ name: "wallet", type: "address" }] };
      return signer.signTypedData(domain, types, { wallet: wallet });
    });
  }

  function upsert(wallet, sig) {
    var lo = wallet.toLowerCase();
    for (var i = 0; i < approvedList.length; i++) {
      if ((approvedList[i].wallet || "").toLowerCase() === lo) { approvedList[i] = { wallet: wallet, sig: sig }; return; }
    }
    approvedList.push({ wallet: wallet, sig: sig });
  }

  // parse + validate the batch, then sign each (fail-never-halts, per-row status)
  function runApprove() {
    if (P2_ON) return;   // VEST-100-1 PHASE 2 — nothing is signed on this page (owner ruling R1)
    withEthers().then(function () {
      var raw = $("approve-input").value || "";
      var results = $("approve-results");
      results.innerHTML = "";
      var lines = raw.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
      if (!lines.length) { results.innerHTML = "<div class='q'>Paste one wallet address per line.</div>"; return; }
      var table = el("table", "grid");
      table.innerHTML = "<thead><tr><th>#</th><th>Wallet</th><th>Status</th></tr></thead>";
      var tb = el("tbody"); table.appendChild(tb); results.appendChild(table);
      var rows = lines.map(function (l, i) {
        var a = parseAddr(l);
        var tr = el("tr");
        tr.innerHTML = "<td>" + (i + 1) + "</td><td class='addr'>" + (a ? shortAddr(a) : (l.slice(0, 16) + "…")) +
          "</td><td>" + (a ? "<span class='pill pending'>pending</span>" : "<span class='pill invalid'>bad address</span>") + "</td>";
        tb.appendChild(tr);
        return { addr: a, tr: tr };
      });
      var chain = Promise.resolve(), ok = 0, bad = 0;
      rows.forEach(function (r) {
        chain = chain.then(function () {
          if (!r.addr) { bad++; return; }
          var cell = r.tr.querySelector("td:last-child");
          return signVoucher(r.addr).then(function (sig) {
            upsert(r.addr, sig);
            ok++;
            cell.innerHTML = "<span class='pill success'>signed &amp; added</span>";
          }).catch(function (e) {
            bad++;
            cell.innerHTML = "<span class='pill fail'>" + (e && e.code === "ACTION_REJECTED" ? "rejected in wallet" : "sign failed") + "</span>";
          });
        });
      });
      chain.then(function () {
        renderAllowlistCount();
        var sum = el("div", "summary", "Done: <b class='good'>" + ok + "</b> signed · <b class='bad'>" + bad + "</b> skipped. " +
          "The list now has <b>" + approvedList.length + "</b> wallet(s). Download it and commit allowlist.json to publish.");
        results.appendChild(sum);
      });
    });
  }

  function downloadAllowlist() {
    var blob = new Blob([JSON.stringify(approvedList, null, 2) + "\n"], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url; a.download = "allowlist.json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  // ---------- wire the page ----------
  // ---------- Robot Registry (M-F5) — read-only view of the approval-bot ----------
  // Fetches the service's /registry projection (bearer-gated). NEVER signs/sends/publishes. The projection holds
  // no signatures and no verify tokens. Service URL + view token persist in THIS BROWSER only.
  var ROBOT_LS = "dyadmin::robot_view"; // registry namespace law: dyadmin:: = admin surface
  function escHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  // S-ROBOT-ADMIN-1: ONE config, two consumers. The registry now rides cfg().robotUrl/robotToken (the same pair the
  // Drop Desk "Publish via robot" button uses). One-time silent migration lifts any legacy dyadmin::robot_view creds
  // into dyadmin::config when the config fields are empty; the old key is LEFT untouched (no needless storage deletes).
  function migrateRobotCreds() {
    try {
      var legacy = JSON.parse(localStorage.getItem(ROBOT_LS) || "{}");
      if (!legacy || (!legacy.url && !legacy.token)) return;
      var o = override(), changed = false;
      if (legacy.url && !o.robotUrl) { o.robotUrl = legacy.url; changed = true; }
      if (legacy.token && !o.robotToken) { o.robotToken = legacy.token; changed = true; }
      if (changed) { localStorage.setItem(LS_KEY, JSON.stringify(o)); fillCfgForm(); }
    } catch (e) {}
  }
  // plain-words state labels for the registry table; an unknown state renders raw (never hide a state the map misses).
  var ROBOT_STATE_LABELS = {
    "received": "Received", "email-sent": "Email sent", "verified": "Verified",
    "signed-pending": "Signed (publishing)", "signed-published": "Published",
    "rejected": "Rejected", "ofac-hold": "OFAC hold", "expired": "Expired",
  };
  function robotStateLabel(s) { return ROBOT_STATE_LABELS[s] || (s || "—"); }
  function fmtTs(ms) { return ms ? new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "—"; }
  async function loadRobotRegistry() {
    var st = $("robot-status"), body = $("robot-body"), sum = $("robot-summary");
    var c = cfg();
    var base = (c.robotUrl || "").replace(/\/+$/, ""), token = c.robotToken || "";
    if (!base || !token) { st.textContent = "Set the Robot base URL + admin token in Configuration first."; return; }
    st.textContent = "Waking the robot — this can take ~30 seconds on first contact…"; body.innerHTML = ""; sum.textContent = "";
    var ctrl = ("AbortController" in window) ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 38000); // > 35s free-tier cold-start budget
    try {
      var res = await fetch(base + "/registry", { headers: { authorization: "Bearer " + token }, cache: "no-store", signal: ctrl ? ctrl.signal : undefined });
      clearTimeout(timer);
      if (res.status === 401) { st.textContent = "Unauthorized — check the admin token in Configuration."; return; }
      if (res.status === 502 || res.status === 503 || res.status === 504) { st.textContent = "The robot may be asleep or unreachable — try again in a moment."; return; }
      if (!res.ok) { st.textContent = "The robot returned HTTP " + res.status + " — try again in a moment."; return; }
      var data = await res.json();
      var rows = data.registrants || [];
      var counts = data.counts || {};
      var alertHtml = data.alert
        ? "<div style='margin:0 0 0.5rem;padding:0.6rem 0.8rem;border:1px solid var(--flame-core);border-radius:6px;"
          + "background:rgba(200,60,30,0.12);color:var(--flame-core);font-weight:600'>⚠ INTAKE PAUSED — "
          + escHtml(data.alert) + "</div>"
        : "";
      sum.innerHTML = alertHtml
        + "Last publish: <b>" + fmtTs(data.lastPublishAt) + "</b> &nbsp; · &nbsp; "
        + Object.keys(counts).sort().map(function (k) { return escHtml(k) + ": " + counts[k]; }).join(" &nbsp; ");
      // sort: OFAC holds first, then clustered, then most-recent
      rows.sort(function (a, b) {
        var ap = (a.ofacHit ? 0 : a.clusterId ? 1 : 2), bp = (b.ofacHit ? 0 : b.clusterId ? 1 : 2);
        return ap - bp || (b.receivedAt || 0) - (a.receivedAt || 0);
      });
      body.innerHTML = rows.map(function (r) {
        var flags = [];
        if (r.ofacHit) flags.push("<b style='color:var(--flame-core)'>OFAC HIT</b>");
        if (r.clusterId) flags.push("<span style='color:var(--gold-aged)'>" + escHtml(r.clusterId) + "</span>");
        if (r.reason) flags.push("<span title='" + escHtml(r.reason) + "'>reason ⓘ</span>");
        return "<tr>"
          + "<td class='mono'>" + escHtml(r.wallet ? shortAddr(r.wallet) : "—") + "</td>"
          + "<td>" + escHtml(robotStateLabel(r.status)) + "</td>"
          + "<td>" + (flags.join(" ") || "—") + "</td>"
          + "<td class='mono' style='font-size:0.72rem'>" + escHtml(r.email || "—") + "</td>"
          + "<td class='mono' style='font-size:0.72rem'>" + fmtTs(r.receivedAt) + "</td>"
          + "<td class='mono' style='font-size:0.72rem'>" + fmtTs(r.signedAt) + "</td>"
          + "</tr>";
      }).join("") || "<tr><td colspan='6' class='mono'>No registrants yet.</td></tr>";
      st.textContent = rows.length + " registrant(s) · read-only";
    } catch (e) {
      clearTimeout(timer);
      st.textContent = "The robot may be asleep or unreachable — try again in a moment.";
    }
  }

  // ================= DROP DESK (M-F6) — sign coupons, publish the coupon file, cancel, read desk figures =========
  // The owner's admin wallet hand-signs EIP-712 DropCoupons (the Approve-Buyers pattern). The coupon file is public
  // and zero-PII: [{wallet, amount, deadline, nonce, sig}]. Working set persists under the dyadmin:: namespace.
  var DROP_DESK_ABI = [
    "function cancel(uint256 nonce)",
    "function nonceRedeemed(uint256) view returns (bool)",
    "function nonceCancelled(uint256) view returns (bool)",
    "function dropSigner() view returns (address)",
    "function totalFunded() view returns (uint256)",
    "function totalRedeemed() view returns (uint256)",
    "function totalWithdrawn() view returns (uint256)",
    "function dyc() view returns (address)",
  ];
  var DROP_COIN_ABI = ["function balanceOf(address) view returns (uint256)", "function decimals() view returns (uint8)"];
  var DROP_LS = "dyadmin::dropdesk_coupons"; // namespace law: dyadmin:: = admin surface
  var COUPON_TTL_DAYS = 90; // owner ruling: FIXED 90-day coupon lifetime, baked into the signed deadline
  var deskCoupons = [];

  function loadDeskCoupons() {
    try { deskCoupons = JSON.parse(localStorage.getItem(DROP_LS)) || []; } catch (e) { deskCoupons = []; }
    if (!Array.isArray(deskCoupons)) deskCoupons = [];
  }
  function saveDeskCoupons() { try { localStorage.setItem(DROP_LS, JSON.stringify(deskCoupons)); } catch (e) {} }
  function randNonce() {
    var b = new Uint8Array(16); (window.crypto || {}).getRandomValues ? window.crypto.getRandomValues(b) : b;
    var h = "0x"; for (var i = 0; i < b.length; i++) h += ("0" + b[i].toString(16)).slice(-2);
    return BigInt(h).toString(); // 128-bit decimal nonce string
  }
  function couponUpsert(cp) {
    for (var i = 0; i < deskCoupons.length; i++) { if (String(deskCoupons[i].nonce) === String(cp.nonce)) { deskCoupons[i] = cp; return; } }
    deskCoupons.push(cp);
  }
  function signDropCoupon(wallet, amountWei, deadline, nonce) {
    var c = cfg();
    var provider = new ethersRef.BrowserProvider(window.ethereum);
    return provider.getSigner().then(function (signer) {
      var domain = { name: "DropDesk", version: "1", chainId: PLAYER.chain.id, verifyingContract: c.dropDesk };
      var types = { DropCoupon: [{ name: "wallet", type: "address" }, { name: "amount", type: "uint256" }, { name: "deadline", type: "uint256" }, { name: "nonce", type: "uint256" }] };
      return signer.signTypedData(domain, types, { wallet: wallet, amount: amountWei, deadline: deadline, nonce: nonce });
    });
  }

  function renderDeskCoupons() {
    var out = $("drop-coupons"); if (!out) return;
    if (!deskCoupons.length) { out.innerHTML = "<div class='q'>No coupons in this batch yet. Sign some above, or load the published file.</div>"; return; }
    var now = Math.floor(Date.now() / 1000);
    var rows = deskCoupons.map(function (cp) {
      var days = Math.max(0, Math.ceil((Number(cp.deadline) - now) / 86400));
      var dyc = ethersRef ? ethersRef.formatUnits(cp.amount, 18) : cp.amount;
      return "<tr><td class='addr'>" + shortAddr(cp.wallet) + "</td><td>" + dyc + " DYC</td><td class='mono' style='font-size:.72rem'>"
        + String(cp.nonce).slice(0, 10) + "…</td><td>" + days + "d</td></tr>";
    }).join("");
    out.innerHTML = "<table class='grid'><thead><tr><th>Wallet</th><th>Amount</th><th>Nonce</th><th>Expires</th></tr></thead><tbody>"
      + rows + "</tbody></table><div class='mono' style='font-size:.78rem;margin-top:.4rem'>" + deskCoupons.length + " coupon(s) in this batch.</div>";
  }

  function runDropSign() {
    var msg = $("drop-msg"); msg.textContent = "";
    var c = cfg();
    if (!c.dropDesk) { msg.textContent = "Set the DropDesk address in Configuration first."; return; }
    withEthers().then(function () {
      var raw = $("drop-input").value || "";
      var lines = raw.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
      if (!lines.length) { msg.textContent = "Enter one \"wallet, amount\" per line."; return; }
      var deadline = Math.floor(Date.now() / 1000) + COUPON_TTL_DAYS * 86400; // 90 days, baked into the signature
      var parsed = [];
      for (var i = 0; i < lines.length; i++) {
        var parts = lines[i].split(/[,\s]+/).filter(Boolean);
        var addr = parseAddr(parts[0] || "");
        var amtWei = null;
        try { amtWei = ethersRef.parseUnits(String(parts[1] || "").replace(/,/g, ""), 18); } catch (e) { amtWei = null; }
        parsed.push({ addr: addr, amtWei: amtWei, ok: !!(addr && amtWei && amtWei > 0n), raw: lines[i] });
      }
      var good = parsed.filter(function (p) { return p.ok; });
      if (!good.length) { msg.textContent = "No valid rows — each line needs a checksummed wallet and a positive DYC amount."; return; }
      msg.textContent = "Signing " + good.length + " coupon(s) — approve each in your wallet…";
      var chain = Promise.resolve(), signed = 0, failed = 0;
      good.forEach(function (p) {
        chain = chain.then(function () {
          var nonce = randNonce();
          return signDropCoupon(p.addr, p.amtWei.toString(), deadline, nonce).then(function (sig) {
            couponUpsert({ wallet: p.addr, amount: p.amtWei.toString(), deadline: deadline, nonce: nonce, sig: sig });
            signed++; saveDeskCoupons(); renderDeskCoupons();
          }).catch(function () { failed++; });
        });
      });
      chain.then(function () {
        msg.textContent = "Signed " + signed + " coupon(s)" + (failed ? ", " + failed + " skipped" : "") + ". Download the file and commit coupons.json to publish.";
        msg.style.color = "var(--flame-core)";
      });
    });
  }

  function downloadDeskCoupons() {
    // publish shape: zero-PII [{wallet, amount, deadline, nonce, sig}] — amounts as wei strings
    var pub = deskCoupons.map(function (cp) { return { wallet: cp.wallet, amount: String(cp.amount), deadline: Number(cp.deadline), nonce: String(cp.nonce), sig: cp.sig }; });
    var blob = new Blob([JSON.stringify(pub, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = "coupons.json"; a.click(); URL.revokeObjectURL(url);
  }

  function mergePublishedCoupons() {
    var msg = $("drop-msg");
    fetch("coupons.json?nb=" + Date.now()).then(function (r) { return r.json(); }).then(function (list) {
      if (!Array.isArray(list)) return;
      var added = 0;
      list.forEach(function (cp) { if (cp && cp.nonce != null) { var seen = deskCoupons.some(function (x) { return String(x.nonce) === String(cp.nonce); }); if (!seen) { deskCoupons.push(cp); added++; } } });
      saveDeskCoupons(); renderDeskCoupons();
      msg.textContent = "Merged the published file (+" + added + " new). Total " + deskCoupons.length + ".";
    }).catch(function () { msg.textContent = "No published coupons.json found yet (that's fine before the first publish)."; });
  }

  // S-ROBOT-COUPON-1 — POST the working coupon batch (zero-PII publish shape) to the robot; it verifies each
  // signature + deadline and commits coupons.json. Download/commit-by-hand stays as the fallback (unchanged).
  function publishViaRobot() {
    var msg = $("drop-msg"); msg.textContent = ""; var out = $("drop-robot-out"); if (out) out.innerHTML = "";
    var c = cfg();
    if (!c.robotUrl || !c.robotToken) { return warn(msg, "Set the Robot base URL + admin token in Configuration first."); }
    if (!deskCoupons.length) { return warn(msg, "No coupons in this batch to publish. Sign some (or Load the published file) first."); }
    var pub = deskCoupons.map(function (cp) { return { wallet: cp.wallet, amount: String(cp.amount), deadline: Number(cp.deadline), nonce: String(cp.nonce), sig: cp.sig }; });
    var base = c.robotUrl.replace(/\/+$/, "");
    msg.textContent = "Publishing " + pub.length + " coupon(s) via the robot…";
    fetch(base + "/admin/coupons/publish", {
      method: "POST",
      headers: { "content-type": "application/json", "authorization": "Bearer " + c.robotToken },
      body: JSON.stringify(pub),
    }).then(function (r) { return r.json().then(function (j) { return { status: r.status, j: j }; }, function () { return { status: r.status, j: null }; }); })
      .then(function (res) {
        if (res.status === 401) { return warn(msg, "Robot rejected the token (401). Check the admin token in Configuration."); }
        if (res.status === 503) { return warn(msg, "Robot says coupon publishing is not configured on the service yet."); }
        renderRobotVerdicts(res.j || {});
      }).catch(function (e) { warn(msg, "Could not reach the robot: " + (e && e.message ? e.message : e)); });
  }

  function renderRobotVerdicts(j) {
    var msg = $("drop-msg"), out = $("drop-robot-out");
    var acc = j.accepted || [], rej = j.rejected || [];
    if (j.ok && j.committed) { msg.textContent = "Robot published " + j.added + " new coupon(s) — " + acc.length + " accepted, " + rej.length + " rejected."; msg.style.color = "var(--flame-core)"; }
    else if (j.ok && !j.committed) { msg.textContent = "Robot accepted " + acc.length + ", committed 0 (nothing new — nonce dedup)" + (rej.length ? "; " + rej.length + " rejected." : "."); msg.style.color = "var(--flame-core)"; }
    else { warn(msg, "Robot did not commit" + (j.error ? " (" + j.error + ")" : "") + (rej.length ? "; " + rej.length + " rejected." : ".")); }
    if (!out) return;
    var rows = "";
    acc.forEach(function (a) { rows += "<tr><td style='color:var(--flame-core)'>✓ accepted</td><td class='addr'>" + shortAddr(a.wallet) + "</td><td class='mono' style='font-size:.72rem'>" + String(a.nonce).slice(0, 10) + "…</td><td>—</td></tr>"; });
    rej.forEach(function (r) { rows += "<tr><td style='color:var(--gold-aged)'>✗ rejected</td><td class='addr'>" + (r.wallet ? shortAddr(r.wallet) : "—") + "</td><td class='mono' style='font-size:.72rem'>" + (r.nonce ? String(r.nonce).slice(0, 10) + "…" : "—") + "</td><td>" + (r.reason || "") + "</td></tr>"; });
    out.innerHTML = rows ? "<table class='grid'><thead><tr><th>Verdict</th><th>Wallet</th><th>Nonce</th><th>Reason</th></tr></thead><tbody>" + rows + "</tbody></table>" : "";
  }

  function runDropCancel() {
    var msg = $("drop-cancel-msg"); msg.textContent = "";
    var c = cfg();
    if (!c.dropDesk) { msg.textContent = "Set the DropDesk address first."; return; }
    var nonce = ($("drop-cancel-nonce").value || "").trim();
    if (!nonce) { msg.textContent = "Enter the coupon nonce to void."; return; }
    withEthers().then(function () {
      var provider = new ethersRef.BrowserProvider(window.ethereum);
      return provider.getSigner().then(function (signer) {
        var desk = new ethersRef.Contract(c.dropDesk, DROP_DESK_ABI, signer);
        msg.textContent = "Simulating…";
        return desk.cancel.staticCall(nonce).then(function () {
          msg.textContent = "Confirm in your wallet…";
          return desk.cancel(nonce, { gasLimit: 60000 }).then(function (tx) { return tx.wait(); }).then(function () {
            msg.textContent = "Coupon " + nonce.slice(0, 10) + "… voided. It can never be redeemed."; msg.style.color = "var(--flame-core)";
          });
        });
      });
    }).catch(function (e) { msg.textContent = "Could not cancel: " + decodeErr(e); });
  }

  function loadDeskFigures() {
    var out = $("drop-figures"); if (!out) return;
    var c = cfg();
    if (!c.dropDesk) { out.innerHTML = "<div class='q'>Set the DropDesk address to read desk figures.</div>"; return; }
    out.innerHTML = "<div class='q'>Reading chain…</div>";
    withEthers().then(function () {
      var p = readProvider();
      var desk = new ethersRef.Contract(c.dropDesk, DROP_DESK_ABI, p);
      return desk.dyc().then(function (dycAddr) {
        var token = new ethersRef.Contract(dycAddr, DROP_COIN_ABI, p);
        return Promise.all([token.balanceOf(c.dropDesk), desk.totalFunded(), desk.totalRedeemed(), desk.totalWithdrawn(), desk.dropSigner()]);
      }).then(function (r) {
        var f = function (x) { return ethersRef.formatUnits(x, 18); };
        out.innerHTML =
          "<table class='grid'><tbody>"
          + "<tr><th>Desk balance</th><td>" + f(r[0]) + " DYC</td></tr>"
          + "<tr><th>Total funded</th><td>" + f(r[1]) + " DYC</td></tr>"
          + "<tr><th>Total redeemed</th><td>" + f(r[2]) + " DYC</td></tr>"
          + "<tr><th>Total withdrawn</th><td>" + f(r[3]) + " DYC</td></tr>"
          + "<tr><th>Coupon signer</th><td class='addr'>" + shortAddr(r[4]) + "</td></tr>"
          + "</tbody></table>";
      });
    }).catch(function (e) { out.innerHTML = "<div class='q'>Couldn't read the desk: " + escHtml(decodeErr ? decodeErr(e) : String(e && e.message || e)) + "</div>"; });
  }

  // ─────────────── Process Claim / Grant Rewards (S-CLAIM-2B) ───────────────
  // Owner ruling: rewards are ADMIN GRANTS via HolderStaking.creditRoi (the admin wallet is a debitor — registered
  // by the owner via setDebitor at go-live, NOT here). creditRoi pulls DYC from the admin's own balance
  // (safeTransferFrom) → so the admin must APPROVE DYC to HolderStaking first (the approve-then-act Top Up pattern).
  // Grants are in MULTIPLES OF 1,000 DYC (client-side refusal before any send). The 2X lifetime cap is POLICY here,
  // not contract code — the ledger shows granted-so-far beside chain accrual so the owner can eyeball it.
  var STAKE_GRANT_ABI = [
    "function creditRoi(address player, uint256 amount)",
    "function isDebitor(address) view returns (bool)", // RE-FREEZE Leg 2 — Grant-panel authority gate (TORANA standard)
    "function pendingRoi(address) view returns (uint256)",
    "function roi(address) view returns (uint256)",
    "event RoiCredited(address indexed player, uint256 amount, address indexed from)",
    "error NotDebitor()", "error ZeroAddress()",
  ];
  var GRANT_COIN_ABI = [
    "function balanceOf(address) view returns (uint256)",
    "function allowance(address owner, address spender) view returns (uint256)",
    "function approve(address spender, uint256 amount) returns (bool)",
    "function decimals() view returns (uint8)",
    "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
    "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  ];
  // gas floors (house law). approve ~46k → 90k. creditRoi cold-state = roi[player] cold SSTORE (~20k) +
  // DYC safeTransferFrom (~50k, warm contract recipient) + event → ~120k measured band; 160k with margin.
  var GRANT_APPROVE_GAS = 90000, CREDIT_ROI_GAS = 160000;
  var GRANT_MULTIPLE = 1000n; // DYC, whole units

  // client-side 1,000-multiple check on a human DYC string → { ok, wei?, err? }. Refuses BEFORE any chain touch.
  function parseGrantAmount(str) {
    var s = String(str || "").replace(/,/g, "").trim();
    if (!s) return { ok: false, err: "Enter a DYC amount." };
    var whole;
    try { whole = ethersRef.parseUnits(s, 18); } catch (e) { return { ok: false, err: "That's not a valid DYC amount." }; }
    if (whole <= 0n) return { ok: false, err: "Enter an amount above zero." };
    var oneK = GRANT_MULTIPLE * 1000000000000000000n; // 1,000 DYC in wei
    if (whole % oneK !== 0n) return { ok: false, err: "Grants must be in multiples of 1,000 DYC (e.g. 1,000 / 2,000 / 5,000)." };
    return { ok: true, wei: whole };
  }

  function processClaimGrant() {
    var msg = $("grant-msg"); msg.style.color = ""; msg.textContent = "";
    var c = cfg();
    if (!c.holderStaking || !c.dycoin) { msg.textContent = "Set the HolderStaking and DYC token addresses in Configuration first."; return; }
    var wallet = parseAddr(($("grant-wallet").value || "").trim());
    if (!wallet) { msg.textContent = "Enter a valid user wallet address (checksummed 0x…)."; return; }
    withEthers().then(function () {
      var amt = parseGrantAmount($("grant-amount").value);
      if (!amt.ok) { msg.textContent = amt.err; return; } // 1,000-multiple refusal — BEFORE any send
      var amtWei = amt.wei, dycStr = ethersRef.formatUnits(amtWei, 18);
      var provider = new ethersRef.BrowserProvider(window.ethereum);
      provider.getSigner().then(function (signer) {
        return signer.getAddress().then(function (adminAddr) {
          var dyc = new ethersRef.Contract(c.dycoin, GRANT_COIN_ABI, signer);
          var hs = new ethersRef.Contract(c.holderStaking, STAKE_GRANT_ABI, signer);
          // step 1 — approve DYC to HolderStaking if allowance is short
          return dyc.allowance(adminAddr, c.holderStaking).then(function (allow) {
            var needApprove = allow < amtWei;
            var pre = needApprove
              ? (function () {
                  msg.textContent = "Step 1/2 — simulating approve…";
                  return dyc.approve.staticCall(c.holderStaking, amtWei).then(function () {
                    msg.textContent = "Step 1/2 — confirm the DYC approval in your wallet…";
                    return dyc.approve(c.holderStaking, amtWei, { gasLimit: GRANT_APPROVE_GAS }).then(function (tx) { return tx.wait(); }).then(function () {
                      msg.textContent = "Approved. Step 2/2 — granting…";
                    });
                  });
                })()
              : Promise.resolve();
            // step 2 — creditRoi(wallet, amount): pre-sim, then send with the cold-state gas floor
            return pre.then(function () {
              msg.textContent = "Step 2/2 — simulating grant…";
              return hs.creditRoi.staticCall(wallet, amtWei).then(function () {
                msg.textContent = "Step 2/2 — confirm the grant in your wallet…";
                return hs.creditRoi(wallet, amtWei, { gasLimit: CREDIT_ROI_GAS }).then(function (tx) {
                  return tx.wait().then(function (rc) {
                    // chain-truth confirmation: re-read the user's ROI column
                    var hsRead = new ethersRef.Contract(c.holderStaking, STAKE_GRANT_ABI, readProvider());
                    return hsRead.roi(wallet).then(function (roiNow) {
                      msg.style.color = "var(--flame-core)";
                      msg.innerHTML = "Granted <b>" + escHtml(dycStr) + " DYC</b> to " + escHtml(shortAddr(wallet))
                        + ". Their ROI column now reads <b>" + escHtml(ethersRef.formatUnits(roiNow, 18)) + " DYC</b> (chain truth). Tx "
                        + escHtml(String(tx.hash).slice(0, 12)) + "…";
                      loadGrantLedger(); // refresh the per-wallet ledger
                    });
                  });
                });
              });
            });
          });
        });
      }).catch(function (e) { msg.style.color = ""; msg.textContent = "Grant failed: " + decodeErr(e); });
    });
  }

  // per-wallet grant ledger: sum RoiCredited(player=wallet, from=this admin) via chunked getLogs, shown beside the
  // wallet's chain-visible accrual (pending + roi) so the owner can eyeball the 2X policy cap before granting.
  function loadGrantLedger() {
    var out = $("grant-ledger"); if (!out) return;
    var c = cfg();
    var wallet = parseAddr(($("grant-wallet").value || "").trim());
    if (!c.holderStaking) { out.innerHTML = "<div class='q'>Set the HolderStaking address first.</div>"; return; }
    if (!wallet) { out.innerHTML = "<div class='q'>Enter a user wallet above to see its grant ledger + accrual.</div>"; return; }
    // S-LEDGER-FIX-3: bounded + voiced. A 75s deadline caps the WHOLE scan; a live progress line replaces "Reading chain…";
    // a `settled` guard means a late background settle (after the deadline won) can never overwrite the terminal state.
    var settled = false;
    var busy = "<div class='q' style='color:var(--ember)'>The site's read proxy is busy or unreachable — retry in a minute, or set a dedicated Read RPC URL in Configuration.</div>";
    function progress(msg) { if (!settled) out.innerHTML = "<div class='q'>" + escHtml(msg) + "</div>"; }
    function finish(html) { settled = true; out.innerHTML = html; }
    progress("Reading chain…");
    var deadlineAt = Date.now() + SCAN_DEADLINE_MS;
    var scan = withEthers().then(function () {
      return new ethersRef.BrowserProvider(window.ethereum).getSigner().then(function (signer) {
        return signer.getAddress().then(function (adminAddr) {
          // S-LEDGER-FIX: the deep-history RoiCredited scan rides an ARCHIVE-capable getLogs endpoint (drpc-first, TAMED),
          // NOT the wallet's pruned node. Current-state accrual reads stay on the wallet.
          progress("Reading chain… selecting archive RPC");
          return historyProvider(c.holderStaking).then(function (h) {
            var hs = new ethersRef.Contract(c.holderStaking, STAKE_GRANT_ABI, h.provider);
            return h.provider.getBlockNumber().then(function (latest) {
              var start = c.deployBlock || 0;
              var total = Math.max(1, Math.ceil((latest - start + 1) / archiveSpan(hs)));
              var filter = hs.filters.RoiCredited(wallet, null, adminAddr);
              var granted = 0n, jobs = Promise.resolve(), idx = 0;
              // GATE-FIX-1 — this loop precomputes its boundaries up front, so a mid-scan shrink cannot re-cut them.
              // readRangeAdaptive still saves it: a too-wide piece is split IN FLIGHT and returns the same events,
              // so the fixed boundaries stay correct whatever the endpoint's real width turns out to be.
              var claimSpan = archiveSpan(hs);
              for (var from = start; from <= latest; from += claimSpan) {
                (function (a, b) {
                  jobs = jobs.then(function () {
                    if (Date.now() > deadlineAt) { var de = new Error("scan deadline"); de.__deadline = true; throw de; } // stop issuing chunks past the deadline
                    idx++;
                    var label = "Reading chain… chunk " + idx + "/" + total;
                    progress(label);
                    // S-LEDGER-FIX-2/3: retry-with-backoff (trimmed) + 120ms inter-chunk throttle; onRetry voices "…, retrying".
                    return readRangeAdaptive(hs, function (x, y) { return hs.queryFilter(filter, x, y); }, a, b, function () { progress(label + ", retrying"); }).then(function (evs) {
                      evs.forEach(function (ev) { granted += ev.args.amount; });
                      return pace(hs);
                    });
                  });
                })(from, Math.min(from + claimSpan - 1, latest));
              }
              return jobs.then(function () {
                var hsRead = new ethersRef.Contract(c.holderStaking, STAKE_GRANT_ABI, readProvider()); // eth_calls on the wallet (current-state)
                return Promise.all([hsRead.pendingRoi(wallet), hsRead.roi(wallet)]).then(function (r) {
                  return { granted: granted, r: r, fellBack: h.fellBack };
                });
              });
            });
          });
        });
      });
    });
    raceDeadline(scan, deadlineAt).then(function (res) {
      var f = function (x) { return ethersRef.formatUnits(x, 18); };
      finish(
        "<table class='grid'><tbody>"
        + "<tr><th>Granted so far (this admin)</th><td>" + escHtml(f(res.granted)) + " DYC</td></tr>"
        + "<tr><th>Chain accrual — pending</th><td>" + escHtml(f(res.r[0])) + " DYC</td></tr>"
        + "<tr><th>Chain accrual — ROI column</th><td>" + escHtml(f(res.r[1])) + " DYC</td></tr>"
        + "</tbody></table>"
        + (res.fellBack ? "<div class='q' style='color:var(--ember)'>Configured Read RPC URL couldn't serve deep history — used drpc.</div>" : "")
        + "<div class='mono' style='font-size:.72rem;margin-top:.4rem;color:var(--gold-aged)'>The 2X lifetime cap is a POLICY guide, not enforced on-chain here — check granted-so-far against the wallet's staked principal before granting.</div>"
      );
    }).catch(function (e) {
      // S-LEDGER-FIX-3 catch-order: deadline-expiry + rate-limit → the busy message (the raw "server response 500" must never
      // show); then S-LEDGER-FIX-2/1: archive → plain archive message (checked after rate-limit because a "429 too many
      // requests" also matches isArchiveError's bare "too many" — order, not exclusivity, prevents shadowing); else generic.
      if ((e && e.__deadline) || isRateLimited(e)) { finish(busy); }
      else if (isArchiveError(e)) { finish("<div class='q' style='color:var(--ember)'>The history couldn't be read right now — retry in a minute.</div>"); }
      else { finish("<div class='q'>Couldn't read the ledger: " + escHtml(decodeErr(e)) + "</div>"); }
    });
  }

  // ═══════════════════ PRICE DESK (LEG2) — WaveCardSale prices/caps + live-fire switches ═══════════════════
  // RUNG4-FIX-2 — the WaveCardSale ABI. Renamed from the colliding `SALE_ABI` (the M-F dycoinSale ABI at ~1346
  // shares scope; `var` redeclaration made the wave ABI overwrite it, breaking the M-F dycoinSale panel).
  var WAVESALE_ABI = [
    "function owner() view returns (address)",
    "function salesOpen() view returns (bool)",
    "function priceOf(uint256) view returns (uint256)",
    "function supplyCap(uint256) view returns (uint256)",
    "function remainingOf(uint256) view returns (uint256)",
    "function setPrice(uint256 cardId, uint256 price)",
    "function setPrices(uint256[] cardIds, uint256[] prices)",
    "function setSupplyCap(uint256 cardId, uint256 cap)",
    "function setSupplyCaps(uint256[] cardIds, uint256[] caps)",
    "function setSalesOpen(bool open)",
  ];
  var MARKET_ABI = [
    "function owner() view returns (address)",
    "function marketsOpen() view returns (bool)",
    "function setMarketsOpen(bool open)",
  ];
  // RUNG4-FIX-1 (Fix A) — the Price Desk owner-gate READS through this tamed PUBLIC endpoint (publicnode,
  // cast-verified), NEVER the wallet's BrowserProvider. A wallet's registered RPC may be weak/absent, so a
  // BrowserProvider owner() read could return null and the gate would falsely accuse the master. Writes still
  // ride the wallet signer. RPC-CLEANUP-1 (2026-10-30): our own read proxy — the free publicnode road is gone.
  var PD_RPC = PROXY_URL;
  var PD_RARITIES = ["Mythic", "Legendary", "Epic", "Rare", "Uncommon", "Common"];
  var pdReadGen = 0; // read-generation guard — a stale LOAD never clobbers a newer one
  var pdChain = {}; // cardId -> { price, cap, remaining } (BigInt) | "busy"
  var pdCatalog = []; // the live registry rows (held #188 excluded)
  var pdSaleOwnerOk = false;

  function pdLiveCards() {
    var reg = window.DY_WAVE_REGISTRY;
    if (!reg || !reg.list) return [];
    return reg.list().filter(function (w) { return w.status !== "held"; }).sort(function (a, b) { return a.cardId - b.cardId; });
  }

  // registry-driven table (renders always; chain columns are "—" until LOAD)
  function buildPriceDesk() {
    pdCatalog = pdLiveCards();
    var host = $("pd-catalog");
    if (!host) return;
    var body = pdCatalog.map(function (w) {
      return "<tr data-card='" + w.cardId + "'><td>" + escHtml(w.name) + "</td><td>" + w.faction +
        "</td><td>" + w.rarity + "</td><td class='mono'>" + w.supply + "</td>" +
        "<td class='pd-price mono'>—</td><td class='pd-cap mono'>—</td><td class='pd-remaining mono'>—</td>" +
        "<td><input class='txt pd-override' data-card='" + w.cardId + "' data-rarity='" + w.rarity +
        "' type='text' inputmode='decimal' style='width:6rem' placeholder='—' disabled /></td></tr>";
    }).join("");
    host.innerHTML =
      "<div style='font-size:0.78rem;color:var(--gold-aged);margin:0.3rem 0'>" + pdCatalog.length +
      " live cards (held seat #188 excluded). Chain columns blank until <b>LOAD CHAIN STATE</b>.</div>" +
      "<table class='pd-table' style='width:100%;border-collapse:collapse;font-size:0.82rem'><thead><tr style='text-align:left'>" +
      "<th>Card</th><th>Faction</th><th>Rarity</th><th>Supply</th><th>Price (DYC)</th><th>Cap</th><th>Remaining</th><th>Override</th>" +
      "</tr></thead><tbody>" + body + "</tbody></table>";
  }

  function pdSetControls(on) {
    PD_RARITIES.forEach(function (r) { var e = $("pd-def-" + r); if (e) e.disabled = !on; });
    ["pd-apply-unpriced", "pd-seed-caps", "pd-load", "pd-refresh", "pd-salesopen-word", "pd-salesopen-open", "pd-salesopen-close"].forEach(function (id) {
      var e = $(id); if (e) e.disabled = !on;
    });
    document.querySelectorAll(".pd-override").forEach(function (e) { e.disabled = !on; });
  }
  function pdSetMarketsSwitch(on) {
    ["pd-marketsopen-word", "pd-marketsopen-open", "pd-marketsopen-close"].forEach(function (id) { var e = $(id); if (e) e.disabled = !on; });
  }

  function refreshPriceDeskGate() {
    var c = cfg();
    var st = $("pd-status");
    if (!st) return;
    var s = window.DYWallet.state;
    if (!c.waveCardSale) {
      st.innerHTML = "<span class='bad'>PRICE DESK NOT CONFIGURED</span> — set the WaveCardSale address in Configuration after deploy (RUNG-4). The catalog is the registry; chain columns wake when configured.";
      pdSetControls(false); pdSetMarketsSwitch(false);
      if ($("pd-marketsopen-state")) $("pd-marketsopen-state").textContent = "—";
      return;
    }
    if (!s.hasProvider || !s.connected || !s.chainOk) {
      st.textContent = "Connect the owner wallet on " + window.DY_CONFIG.chain.name + " to operate the Price Desk.";
      pdSetControls(false); pdSetMarketsSwitch(false);
      return;
    }
    st.textContent = "Reading owner() from chain…";
    withEthers().then(function () {
      // RUNG4-FIX-1C — a malformed (bad-checksum) address is a CONFIG error: name it, never read (ethers would
      // throw "bad address checksum" and the failure would masquerade as busy). This was the actual RUNG4 defect.
      var addr = validAddr(c.waveCardSale);
      if (!addr) {
        pdSaleOwnerOk = false;
        st.innerHTML = "<span class='bad'>WaveCardSale address is malformed (bad checksum)</span> — fix the address in config.";
        pdSetControls(false); pdSetMarketsSwitch(false);
        if ($("pd-salesopen-state")) $("pd-salesopen-state").textContent = "—";
        return null; // short-circuit: do NOT read
      }
      var sale = new ethersRef.Contract(addr, WAVESALE_ABI, tamedProvider(PD_RPC)); // Fix A: tamed publicnode, not the wallet
      return Promise.all([sale.owner().catch(function () { return null; }), sale.salesOpen().catch(function () { return null; })]);
    }).then(function (r) {
      if (r === null) return; // malformed-address short-circuit (already rendered)
      if ($("pd-salesopen-state")) $("pd-salesopen-state").textContent = r[1] === null ? "busy" : (r[1] ? "OPEN" : "closed");
      // RUNG4-FIX-1 (Fix B) — busy is busy, never an accusation. A null owner() is a FAILED read (busy-sentinel),
      // NOT a definitive "not the owner". Three states: busy / genuine-mismatch / owner-ok.
      if (r[0] === null) {
        pdSaleOwnerOk = false;
        st.innerHTML = "<span class='bad'>Could not read owner() — the chain is busy.</span> Refresh to retry.";
        pdSetControls(false);
      } else if (eq(r[0], s.address)) {
        pdSaleOwnerOk = true;
        st.innerHTML = "<span class='ok'>Owner connected.</span> Press <b>LOAD CHAIN STATE</b> to read prices / caps / remaining.";
        pdSetControls(true);
      } else {
        pdSaleOwnerOk = false;
        st.innerHTML = "<span class='bad'>Connected wallet is not the WaveCardSale owner</span> — connect the master.";
        pdSetControls(false);
      }
      refreshMarketsSwitchGate();
    }).catch(function () {
      pdSaleOwnerOk = false;
      st.innerHTML = "<span class='bad'>Could not read owner() — the chain is busy.</span> Refresh to retry.";
      pdSetControls(false); pdSetMarketsSwitch(false);
    });
  }

  // marketsOpen switch is INDEPENDENTLY gated on WaveCardMarket (flag 1): dark on null address, else market.owner()==connected
  function refreshMarketsSwitchGate() {
    var c = cfg();
    var s = window.DYWallet.state;
    var stEl = $("pd-marketsopen-state");
    if (!c.waveCardMarket) { if (stEl) stEl.textContent = "NOT CONFIGURED"; pdSetMarketsSwitch(false); return; }
    if (!s.connected || !s.chainOk) { pdSetMarketsSwitch(false); return; }
    withEthers().then(function () {
      var addr = validAddr(c.waveCardMarket); // RUNG4-FIX-1C — malformed address is a config error, never read/busy
      if (!addr) { if (stEl) stEl.textContent = "malformed addr"; pdSetMarketsSwitch(false); return null; }
      var m = new ethersRef.Contract(addr, MARKET_ABI, tamedProvider(PD_RPC)); // Fix A: tamed publicnode, not the wallet
      return Promise.all([m.owner().catch(function () { return null; }), m.marketsOpen().catch(function () { return null; })]);
    }).then(function (r) {
      if (r === null) return; // malformed-address short-circuit (already rendered)
      if (stEl) stEl.textContent = r[1] === null ? "busy" : (r[1] ? "OPEN" : "closed");
      // Fix B: a null owner() read is busy, never a definitive not-owner → disable the switch, no false verdict.
      pdSetMarketsSwitch(r[0] !== null && eq(r[0], s.address));
    }).catch(function () { if (stEl) stEl.textContent = "busy"; pdSetMarketsSwitch(false); });
  }

  // the 261 live reads — ONLY on explicit LOAD/refresh (never auto), read-gen guarded, busy-sentinel per card
  function pdLoadChainState() {
    var c = cfg();
    if (!c.waveCardSale) return;
    var stEl = $("pd-load-status");
    var gen = ++pdReadGen;
    if (stEl) { stEl.textContent = "Reading chain (" + pdCatalog.length + " cards)…"; stEl.style.color = "var(--gold-aged)"; }
    withEthers().then(function () {
      var sale = new ethersRef.Contract(c.waveCardSale, WAVESALE_ABI, tamedProvider(PD_RPC)); // RUNG4-FIX-4: publicnode, not the wallet's weak RPC → prices load as numeric 0n, no busy-sentinel exclusion in APPLY
      return Promise.all(pdCatalog.map(function (w) {
        return Promise.all([
          sale.priceOf(w.cardId).catch(function () { return null; }),
          sale.supplyCap(w.cardId).catch(function () { return null; }),
          sale.remainingOf(w.cardId).catch(function () { return null; }),
        ]).then(function (r) { return { id: w.cardId, price: r[0], cap: r[1], remaining: r[2], busy: r[0] === null || r[1] === null || r[2] === null }; });
      }));
    }).then(function (results) {
      if (gen !== pdReadGen) return; // superseded by a newer LOAD
      var busyN = 0;
      results.forEach(function (r) {
        var tr = document.querySelector("#pd-catalog tr[data-card='" + r.id + "']");
        if (!tr) return;
        if (r.busy) {
          busyN++;
          tr.querySelector(".pd-price").innerHTML = "<span class='bad'>busy</span>";
          tr.querySelector(".pd-cap").innerHTML = "<span class='bad'>busy</span>";
          tr.querySelector(".pd-remaining").innerHTML = "<span class='bad'>busy</span>";
          pdChain[r.id] = "busy";
        } else {
          tr.querySelector(".pd-price").textContent = ethersRef.formatUnits(r.price, 18);
          tr.querySelector(".pd-cap").textContent = r.cap.toString();
          tr.querySelector(".pd-remaining").textContent = r.remaining.toString();
          pdChain[r.id] = { price: r.price, cap: r.cap, remaining: r.remaining };
        }
      });
      if (stEl) {
        stEl.textContent = busyN ? busyN + " card(s) unavailable — the chain is busy. Refresh to retry." : "Loaded " + results.length + " cards.";
        stEl.style.color = busyN ? "var(--vermilion)" : "var(--gold-aged)";
      }
    }).catch(function () {
      if (gen !== pdReadGen) return;
      if (stEl) { stEl.textContent = "Could not read the chain — busy or unreachable. Refresh to retry."; stEl.style.color = "var(--vermilion)"; }
    });
  }

  function pdReviewMsg(t) { var r = $("pd-review"); if (r) r.innerHTML = "<div class='q'>" + escHtml(t) + "</div>"; }

  // Apply per-rarity defaults to UNPRICED cards (+ any per-card override, which always applies); stage a setPrices batch
  function pdApplyUnpriced() {
    if (!Object.keys(pdChain).length) { pdReviewMsg("Load chain state first — the desk must know which cards are unpriced."); return; }
    withEthers().then(function () {
      var defaults = {};
      PD_RARITIES.forEach(function (r) { var v = (($("pd-def-" + r) || {}).value || "").trim(); if (v) defaults[r] = v; });
      var anyDefault = Object.keys(defaults).length > 0;
      var ids = [], prices = [], rows = [];
      // RUNG4-FIX-4 — tally WHY a card was not staged so a 0-row result is NEVER silent (busy-sentinel: an unread
      // card's price is UNKNOWN, never treated as "priced"). Reasons: unread(busy/unloaded) / alreadyPriced /
      // noValue(no default+no override) / unparseable(parseUnits threw or resolved 0).
      var ex = { unread: 0, alreadyPriced: 0, noValue: 0, unparseable: 0 };
      pdCatalog.forEach(function (w) {
        var ch = pdChain[w.cardId];
        var ovEl = document.querySelector(".pd-override[data-card='" + w.cardId + "']");
        var override = (ovEl && ovEl.value || "").trim();
        var human = override || defaults[w.rarity];
        if (!human) { if (!override) ex.noValue++; return; }
        if (!override) {
          // the DEFAULT path touches ONLY on-chain-unpriced cards — and needs a KNOWN price to decide that.
          if (!ch || ch === "busy") { ex.unread++; return; } // UNKNOWN, not "priced" — surfaced, never staged silently
          if (ch.price !== 0n) { ex.alreadyPriced++; return; }
        }
        var wei;
        try { wei = ethersRef.parseUnits(human, 18); } catch (e) { ex.unparseable++; return; }
        if (wei === 0n) { ex.unparseable++; return; } // zero-price law: never stage a 0
        ids.push(w.cardId); prices.push(wei);
        rows.push("<tr><td>" + escHtml(w.name) + " <span style='color:var(--gold-aged)'>#" + w.cardId + "</span></td><td class='mono'>" + escHtml(human) + " DYC</td><td>" + (override ? "override" : "default " + w.rarity) + "</td></tr>");
      });
      if (!ids.length) {
        var reasons = [];
        if (!anyDefault) reasons.push("no rarity defaults entered (and no per-card overrides)");
        if (ex.unread) reasons.push(ex.unread + " unread — refresh LOAD CHAIN STATE (chain busy)");
        if (ex.alreadyPriced) reasons.push(ex.alreadyPriced + " already priced");
        if (ex.unparseable) reasons.push(ex.unparseable + " with an unparseable value (check the numbers — no commas)");
        if (anyDefault && ex.noValue) reasons.push(ex.noValue + " with no default for their rarity");
        if (!reasons.length) reasons.push("no cards matched");
        pdReviewMsg("0 cards staged: " + reasons.join("; ") + ".");
        return;
      }
      pdRenderBatchReview("prices", "setPrices", ids, prices, rows, ["Card", "Price", "Source"]);
    }).catch(function (e) { pdReviewMsg("Could not stage: " + decodeErr(e)); });
  }

  // Seed caps from the registry supply for cards whose ON-CHAIN cap is 0 — NEVER overwrites a nonzero cap
  function pdSeedCaps() {
    if (!Object.keys(pdChain).length) { pdReviewMsg("Load chain state first."); return; }
    var ids = [], caps = [], rows = [], mismatched = 0;
    pdCatalog.forEach(function (w) {
      var ch = pdChain[w.cardId];
      if (!ch || ch === "busy") return;
      if (ch.cap === 0n) {
        ids.push(w.cardId); caps.push(BigInt(w.supply));
        rows.push("<tr><td>" + escHtml(w.name) + " <span style='color:var(--gold-aged)'>#" + w.cardId + "</span></td><td class='mono'>" + w.supply + "</td><td>" + w.rarity + "</td></tr>");
      } else if (ch.cap !== BigInt(w.supply)) { mismatched++; }
    });
    if (!ids.length) {
      pdReviewMsg("No unset caps to seed" + (mismatched ? " — " + mismatched + " card(s) have a different nonzero cap (the seed NEVER overwrites; change those per-card if intended)." : "."));
      return;
    }
    pdRenderBatchReview("caps", "setSupplyCaps", ids, caps, rows, ["Card", "Cap", "Rarity"]);
  }

  function pdRenderBatchReview(kind, fnLabel, ids, values, rows, heads) {
    var r = $("pd-review");
    if (!r) return;
    r.innerHTML = "<div class='confirm' style='margin-top:0.6rem'><b>Review — " + fnLabel + " (" + ids.length + " card" + (ids.length === 1 ? "" : "s") + "):</b>" +
      "<table class='pd-table' style='width:100%;border-collapse:collapse;font-size:0.82rem'><thead><tr style='text-align:left'><th>" + heads.join("</th><th>") + "</th></tr></thead><tbody>" +
      rows.join("") + "</tbody></table><div class='row-actions'><button class='btn' id='pd-send-batch'>Send " + fnLabel + "</button> " +
      "<button class='btn' id='pd-cancel-batch'>Cancel</button> <span id='pd-review-msg' class='mono' style='font-size:0.78rem;color:var(--gold-aged)'></span></div></div>";
    $("pd-cancel-batch").onclick = function () { r.innerHTML = ""; };
    $("pd-send-batch").onclick = function () { $("pd-send-batch").disabled = true; pdSendBatch(kind, ids, values); };
  }

  function pdSendBatch(kind, ids, values) {
    var c = cfg();
    var msg = $("pd-review-msg");
    withEthers().then(function () {
      var provider = new ethersRef.BrowserProvider(window.ethereum);
      return provider.getSigner().then(function (signer) {
        var sale = new ethersRef.Contract(c.waveCardSale, WAVESALE_ABI, signer);
        var call = kind === "prices" ? sale.setPrices : sale.setSupplyCaps;
        if (msg) msg.textContent = "Simulating…";
        return call.staticCall(ids, values).then(function () {
          // RUNG4-FIX-5 — size the gasLimit from a REAL estimate (+25% margin), not the crude 120000+45000*n formula.
          // For 87 rows the formula supplies ~4.03M vs the real ~2.23M (1.8x over) → MetaMask's max quote
          // (gasLimit × maxFee) looked ~3x the caps send. Estimate through tamedProvider(PD_RPC) with from = the
          // connected owner (the wallet's weak RPC could fail/bloat the estimate); fall back to the formula, never
          // block the send.
          if (msg) msg.textContent = "Estimating gas…";
          var readSale = new ethersRef.Contract(c.waveCardSale, WAVESALE_ABI, tamedProvider(PD_RPC));
          var estFn = kind === "prices" ? readSale.setPrices : readSale.setSupplyCaps;
          var fallbackLimit = BigInt(120000 + 45000 * ids.length);
          return estFn.estimateGas(ids, values, { from: window.DYWallet.state.address })
            .then(function (est) { return est + est / 4n; }) // +25% margin
            .catch(function () { return fallbackLimit; })
            .then(function (gasLimit) {
              if (msg) msg.textContent = "Confirm in your wallet…";
              return feeOverrides(provider).then(function (fee) {
                return call(ids, values, Object.assign({ gasLimit: gasLimit }, fee)).then(function (tx) { return tx.wait(); });
              });
            });
        });
      });
    }).then(function () {
      if (msg) { msg.textContent = ids.length + " " + (kind === "prices" ? "price" : "cap") + "(s) set."; msg.style.color = "var(--flame-core)"; }
      pdLoadChainState();
    }).catch(function (e) {
      if (msg) { msg.textContent = "Could not send: " + decodeErr(e); msg.style.color = "var(--vermilion)"; }
      var b = $("pd-send-batch"); if (b) b.disabled = false;
    });
  }

  // the live-fire switches — OPENING requires the typed word OPEN (a misclick cannot go live); closing is unguarded (safe)
  function pdToggle(which, open) {
    var c = cfg();
    var isSale = which === "sales";
    var addr = isSale ? c.waveCardSale : c.waveCardMarket;
    var abi = isSale ? WAVESALE_ABI : MARKET_ABI;
    var wordEl = $(isSale ? "pd-salesopen-word" : "pd-marketsopen-word");
    var msg = $(isSale ? "pd-salesopen-msg" : "pd-marketsopen-msg");
    if (open && (wordEl.value || "").trim() !== "OPEN") { msg.textContent = "Type OPEN to arm the open switch."; msg.style.color = "var(--vermilion)"; return; }
    withEthers().then(function () {
      var provider = new ethersRef.BrowserProvider(window.ethereum);
      return provider.getSigner().then(function (signer) {
        var ct = new ethersRef.Contract(addr, abi, signer);
        var call = isSale ? ct.setSalesOpen : ct.setMarketsOpen;
        msg.textContent = "Simulating…";
        return call.staticCall(open).then(function () {
          msg.textContent = "Confirm in your wallet…";
          return feeOverrides(provider).then(function (fee) {
            return call(open, Object.assign({ gasLimit: 60000 }, fee)).then(function (tx) { return tx.wait(); });
          });
        });
      });
    }).then(function () {
      msg.textContent = (isSale ? "salesOpen" : "marketsOpen") + " = " + open + "."; msg.style.color = "var(--flame-core)";
      wordEl.value = "";
      if (isSale) refreshPriceDeskGate(); else refreshMarketsSwitchGate();
    }).catch(function (e) { msg.textContent = "Could not set: " + decodeErr(e); msg.style.color = "var(--vermilion)"; });
  }

  function wirePriceDesk() {
    if ($("pd-load")) $("pd-load").onclick = function () { pdLoadChainState(); };
    if ($("pd-refresh")) $("pd-refresh").onclick = function () { pdLoadChainState(); };
    if ($("pd-apply-unpriced")) $("pd-apply-unpriced").onclick = pdApplyUnpriced;
    if ($("pd-seed-caps")) $("pd-seed-caps").onclick = pdSeedCaps;
    if ($("pd-salesopen-open")) $("pd-salesopen-open").onclick = function () { pdToggle("sales", true); };
    if ($("pd-salesopen-close")) $("pd-salesopen-close").onclick = function () { pdToggle("sales", false); };
    if ($("pd-marketsopen-open")) $("pd-marketsopen-open").onclick = function () { pdToggle("markets", true); };
    if ($("pd-marketsopen-close")) $("pd-marketsopen-close").onclick = function () { pdToggle("markets", false); };
  }

  // VEST-100-1 PHASE 2 (owner rulings R1/R2, 30 Nov 2026). Approve Buyers: the heading stays, every other child goes (no
  // textarea, no sign button, no download) and one line says the robot signs. The Registry intro's gate sentence names the
  // signer or the master; its table is compacted so all ten columns fit a 1366-pixel desktop (R3).
  function p2MountApproveRegistry() {
    var ap = $("panel-approve");
    if (ap) {
      Array.prototype.slice.call(ap.children).forEach(function (n) { if (n.tagName !== "H2") ap.removeChild(n); });
      var line = el("p", "hint ap2-robot", P2_COPY.approveRobot);
      line.setAttribute("style", "color:var(--flame-core)");   // owner ruling (part 4 B1): the status line's colour
      ap.appendChild(line);
      ap.style.opacity = "1";
    }
    var rh = document.querySelector("#panel-registry p.hint");
    if (rh) rh.innerHTML = rh.innerHTML.replace(/Gated on [\s\S]*?same as\s+Approve Buyers\./, P2_COPY.registryGate);
    var reg = $("panel-registry");
    if (reg) reg.classList.add("reg-p2");
    // R3 — ten columns at 1366 wide with no sideways scroll: tighter padding, a smaller font, headings may wrap; the
    // addresses and the total label still never break (white-space:nowrap on those cells, set in renderRegistryTable)
    var css = document.createElement("style");
    css.id = "reg-p2-style";
    css.textContent = "#panel-registry.reg-p2 table.reg-table{min-width:0;font-size:0.72rem}" +
      "#panel-registry.reg-p2 table.reg-table th{white-space:normal;padding:0.3rem 0.25rem;font-size:0.6rem;letter-spacing:0.02em;vertical-align:bottom}" +
      "#panel-registry.reg-p2 table.reg-table td{padding:0.35rem 0.25rem}" +
      "#panel-registry.reg-p2 p.hint .mono,#panel-registry.reg-p2 #registry-status{word-break:normal}";   // part 4 B1: the intro's code-styled phrase and the status line break between words, never mid-word
    document.head.appendChild(css);
  }

  function mount() {
    if (VD_ON) vdMount(); // VEST-100-1 part 3 — adds the Vested Drop panel beside Coin Drops (nothing while the factory is null)
    if (P2_ON) { var tIntro = document.querySelector("#panel-torana p.hint"); if (tIntro) tIntro.innerHTML = P2_COPY.toranaIntro; }   // VEST-100-1 PHASE 2 — the Torana panel's intro names the new claim
    if (P2_ON) p2MountApproveRegistry();   // VEST-100-1 PHASE 2 — Approve Buyers keeps its heading and one line (R1); the Registry intro names signer or master (R2)
    // S-ADMIN-CONNECT — bring the status strip + wallet up FIRST, before any panel wiring can throw, so the owner
    // always has a visible connection state + a Connect button no matter what happens below.
    window.DYWallet.onChange(function () { renderStatusStrip(); refreshGate(); });
    window.DYWallet.init(); // sets hasProvider synchronously, then a silent eth_accounts (no prompt) → onChange
    renderStatusStrip();

    // Approve Buyers (M-F2)
    if ($("approve-sign")) $("approve-sign").onclick = runApprove;
    if ($("approve-download")) $("approve-download").onclick = downloadAllowlist;
    if ($("registry-load")) $("registry-load").onclick = loadRegistry;
    if ($("bsale-load")) $("bsale-load").onclick = loadBundleCount;   // STORE-TRACK-1
    if ($("registry-csv")) $("registry-csv").onclick = downloadRegistryCsv;
    // Access panel
    $("acc-review").onclick = function () {
      prepareDrop("access", {
        confirmEl: $("acc-confirm"),
        resultsEl: $("acc-results"),
        singleEl: $("acc-addr"),
        batchEl: $("acc-batch"),
        cardId: null,
        cardLabel: null,
      });
    };
    // Wave panel
    $("wave-review").onclick = function () {
      var sel = $("wave-pick");
      if (!sel.value) {
        $("wave-confirm").innerHTML = "<div class='q'>Choose a wave card first.</div>";
        return;
      }
      prepareDrop("wave", {
        confirmEl: $("wave-confirm"),
        resultsEl: $("wave-results"),
        singleEl: $("wave-addr"),
        batchEl: $("wave-batch"),
        cardId: Number(sel.value),
        cardLabel: sel.options[sel.selectedIndex].text.trim(),
      });
    };
    // Coin panel (S9)
    if ($("coin-review")) $("coin-review").onclick = prepareCoinDrop;
    if ($("coin-refresh-bal")) $("coin-refresh-bal").onclick = refreshCoinBalance;
    // History
    $("hist-refresh").onclick = function () {
      histLoaded = false;
      loadHistory();
    };
    // Robot Registry (M-F5) — read-only; independent of the wallet gate
    if ($("robot-load")) { $("robot-load").onclick = loadRobotRegistry; migrateRobotCreds(); }
    // TORANA CLAIMS (TORANA-AUTO-1) — independent gate (refreshToranaPanel runs inside refreshGate)
    if ($("torana-find")) $("torana-find").onclick = toranaFindEligible;
    if ($("torana-claim-these")) $("torana-claim-these").onclick = toranaClaimThese;
    // Drop Desk (M-F6)
    if ($("drop-sign")) {
      loadDeskCoupons(); renderDeskCoupons();
      $("drop-sign").onclick = runDropSign;
      $("drop-download").onclick = downloadDeskCoupons;
      $("drop-merge").onclick = mergePublishedCoupons;
      if ($("drop-robot")) $("drop-robot").onclick = publishViaRobot; // S-ROBOT-COUPON-1
      $("drop-clear").onclick = function () { if (confirm("Clear this local coupon batch? (The published file is not affected.)")) { deskCoupons = []; saveDeskCoupons(); renderDeskCoupons(); } };
      $("drop-cancel-btn").onclick = runDropCancel;
      $("drop-figures-load").onclick = loadDeskFigures;
    }
    // Process Claim / Grant Rewards (S-CLAIM-2B)
    if ($("grant-btn")) {
      $("grant-btn").onclick = processClaimGrant;
      $("grant-ledger-load").onclick = loadGrantLedger;
    }
    // Configuration
    $("cfg-save").onclick = saveCfg;
    $("cfg-clear").onclick = clearCfg;

    buildPicker();
    buildPriceDesk(); // LEG2 — registry-driven catalog table (renders always; chain columns wake on LOAD)
    wirePriceDesk();
    fillCfgForm();
    // wallet init + onChange are registered at the TOP of mount (S-ADMIN-CONNECT), so the status strip is live first.
  }

  // GATE-FIX-1 — read/drive seam for the suite, same posture as mp/hall.js's `DYHall._state`. Exposes the archive
  // road's pure decisions so tests drive them with fixtures and NEVER make a live call. It carries no secret: the
  // keyed URL lives only in dyadmin::config, which this does not read out.
  return {
    mount: mount,
    _road: {
      withEthers: withEthers, // lets the suite prime `ethersRef` with a fixture provider — no live call ever
      isRangeError: isRangeError,
      isRateLimited: isRateLimited,
      isArchiveError: isArchiveError,
      archiveSpan: archiveSpan,
      archiveSpanShrink: archiveSpanShrink,
      archiveSpanReset: archiveSpanReset,
      readRangeAdaptive: readRangeAdaptive,
      discoverSpan: discoverSpan,
      isWidthIncapable: isWidthIncapable,
      rangeCapHint: rangeCapHint,
      redactUrl: redactUrl,
      ownerSkippedHtml: ownerSkippedHtml,
      scanDeadlineMs: scanDeadlineMs,
      ckptKey: ckptKey,
      ckptGet: ckptGet,
      ckptAdvance: ckptAdvance,
      scanPurchasedByBuyer: scanPurchasedByBuyer,
      // STORE-TRACK-1 — the bundle count's pure parts, driven by the suite with fixtures (never a live call)
      scanBundledWindow: scanBundledWindow,
      blockAtOrAfter: blockAtOrAfter,
      blockAtOrBefore: blockAtOrBefore,
      dayStartTs: dayStartTs,
      dayEndTs: dayEndTs,
      bundledCkKey: bundledCkKey,
      historyProvider: historyProvider,
      // VEST-100-1 part 3 — the Vested Drop panel's pure parts and constants, for the suite
      vd: { on: VD_ON, max: VD_MAX, dropGas: vdDropGas, approveGas: VD_APPROVE_GAS, nextRef: vdNextRef, refRx: VD_REF_RX, recordCsv: vdRecordCsv, state: vd },
      toranaFindEligible: toranaFindEligible,   // RPC-CLEANUP-1: the "Find eligible" button's own handler (its onclick), for the one-press proof
      HEAD_BUFFER: HEAD_BUFFER,
      PROXY_URL: PROXY_URL,       // RPC-CLEANUP-1
      PROXY_SPAN: PROXY_SPAN,
      isProxy: isProxy,
      LOG_CHUNK_START: LOG_CHUNK_START,
      LOG_CHUNK_FLOOR: LOG_CHUNK_FLOOR,
      SCAN_DEADLINE_FLOOR_MS: SCAN_DEADLINE_FLOOR_MS,
      SCAN_DEADLINE_CEIL_MS: SCAN_DEADLINE_CEIL_MS,
    },
  };
})();
