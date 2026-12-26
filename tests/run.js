#!/usr/bin/env node
"use strict";
// S-HALL-SUITE-1 — THE RUNNER. One command runs every suite and exits non-zero on any red.
//
//   node tests/run.js                 run everything
//   node tests/run.js account chrome  run named suites
//   node tests/run.js --allow-skip    downgrade a missing dependency to a loud SKIP (never the default)
//
// Each suite gets its OWN anvil on its own port (R1: independence, ~110ms each — measured, not assumed). The
// runner holds no timers of its own and calls no process.exit on the happy road: it must drain and exit by itself,
// the KEEPALIVE-1 no-leak law applied to the guard (see tests/README.md).
const { spawn, spawnSync } = require("child_process");
const path = require("path"), fs = require("fs"), net = require("net"), os = require("os");
// HALL-WALKOVER-1b (fix 6) — A FAILED SUITE LEAVES ITS EVIDENCE. Each chain suite's anvil writes its own log (a temp file);
// a suite that fails or is capped gets a folder under DY_FAIL_DIR (default ~/Projects/dy-gate-failures, outside every repo)
// holding the suite's FULL output and that anvil log, named <date-time>-<suite>; the red line prints the folder. A green
// suite's temp log is deleted. Nothing else about the gate changes.
const FAIL_DIR = process.env.DY_FAIL_DIR || path.join(os.homedir(), "Projects", "dy-gate-failures");
const H = require("./lib.js");

const ARGS = process.argv.slice(2);
const ALLOW_SKIP = ARGS.indexOf("--allow-skip") >= 0 || process.env.DY_ALLOW_SKIP === "1";
const PICK = ARGS.filter(function (a) { return a.indexOf("--") !== 0; });

// name → file. copyproof is already committed under mp/ and needs no chain; it runs first and fastest.
const SUITES = [
  { name: "copyproof",     file: path.join(H.SITE, "mp", "copyproof.js"), chain: false, expect: 661 },   // COMMUNITY-1 stage 1b +23 (CM0–CM12: the leaderboard's words doc+code, the two slotted lines) · HALL-CARDS-1 stage 2 +22 (HC0–HC13: the Forge-deck words doc+code, the slotted [Card] lines, the Forge's reasons = the shared deck rules) · HALL-WALKOVER-1 +32 (WO0–WO18: the walkover's words doc+code, the display-only countdown) · BUY-NOTE-1 +15 (LKN1–LKN5 the buy note doc+code, LKN6 its link, WS11–WS12 the two Withdraw lines doc+code) · WIN-SHOW-1 +16 (WS1–WS10) · REWARDS-UI-1 +5 (RU1–RU3 the balances heading, doc+code) · VEST-100-1 +77 (phase 2 part 2: LKP1–4 + LKP6–14 the ruled lines doc+code, LKP5 schedule-only; phase 1 ruling 5a: LKM1 the Mint sentence doc+code, LKM2 not in mint.html; part 3b: LKA2 the no-checksum warning doc+code; part 3: LKR3–5 the report labels doc+code, LKA1 the panel warning doc+code; part 2: LKR1 report line doc+code, LKR2 schedule-only; §16 LOCKERS: 13 lines doc+code, 3 errors doc+code, LK15 schedule-only, LK16 retired lines; 2026-11-27 wording change)
  { name: "p4",            file: path.join(__dirname, "suites", "p4.js"), chain: true, expect: 7 },
  { name: "p8rig",         file: path.join(__dirname, "suites", "p8rig.js"), chain: true, expect: 7 },
  { name: "p7dom",         file: path.join(__dirname, "suites", "p7dom.js"), chain: true, expect: 4 },
  { name: "p1",            file: path.join(__dirname, "suites", "p1.js"), chain: true, expect: 18 },
  { name: "p2356",         file: path.join(__dirname, "suites", "p2356.js"), chain: true, expect: 23 },
  { name: "friendlookup",  file: path.join(__dirname, "suites", "friendlookup.js"), chain: true, expect: 21 },
  { name: "chrome",        file: path.join(__dirname, "suites", "chrome.js"), chain: true, expect: 32 },
  { name: "account",       file: path.join(__dirname, "suites", "account.js"), chain: true, expect: 43 },
  { name: "slipscope",     file: path.join(__dirname, "suites", "slipscope.js"), chain: true, expect: 34 },
  { name: "ceremony",      file: path.join(__dirname, "suites", "ceremony.js"), chain: true, expect: 19 },
  { name: "takeover",      file: path.join(__dirname, "suites", "takeover.js"), chain: true, expect: 25 },
  { name: "freedoor",      file: path.join(__dirname, "suites", "freedoor.js"), chain: true, expect: 57 },
  // GATE-FIX-1: the owner console's archive road. No chain and no network — the public RPCs' 2026-09-23 wire
  // shapes are FIXTURES (docs/ARCHIVE_ROAD_2026-09-23.md); a suite that dials out measures the weather.
  { name: "consoleroad",   file: path.join(__dirname, "suites", "consoleroad.js"), chain: false, expect: 106 },
  { name: "stakedframe",   file: path.join(__dirname, "suites", "stakedframe.js"), chain: true, expect: 29 },
  { name: "bundle",        file: path.join(__dirname, "suites", "bundle.js"), chain: true, expect: 102 },
  { name: "winnings",      file: path.join(__dirname, "suites", "winnings.js"), chain: true, expect: 44 },
  // AFFILIATE-1 rung 3 — Torana Invites (store + dashboard) and the ONE Withdraw card, against the REAL desk with
  // coupons signed by the bot's own signer and every invite signature checked by the bot's own verifier.
  { name: "invites",       file: path.join(__dirname, "suites", "invites.js"), chain: true, expect: 122, capMs: 600000 },
  // FEE-1 — the one player fee rule: the 7 measured mainnet blocks, the floor, read failure, the anvil compounding
  // control, real sends on two pages, and every write road reaching the one function.
  { name: "fees",          file: path.join(__dirname, "suites", "fees.js"), chain: true, expect: 26, capMs: 600000 },
  { name: "storeread",     file: path.join(__dirname, "suites", "storeread.js"), chain: true, expect: 44 },
  // STORE-READ-2 — the pre-cast read (the BUY road, not the read road: real buys, so its own anvil and its own cap)
  { name: "precast",       file: path.join(__dirname, "suites", "precast.js"), chain: true, expect: 31 },
  // FREE-PLAY-1 rung 2 — solo is free (the rite's Enter for any wallet on Polygon); the Torana opens the Hall
  { name: "freeplay",      file: path.join(__dirname, "suites", "freeplay.js"), chain: true, expect: 37 },
  // SITE-AUDIT-1 batch 1 — Explore's names, the Mint's live sale status + phone layout, the game copy's Store relink,
  // /mp/, the friend-stake parse, and the corrected copy (no chain)
  // SITE-AUDIT-1 batch 2 — "Your stakes": cancel / refund / collect against the REAL StakeEscrow, socket blocked
  { name: "hallrefund",    file: path.join(__dirname, "suites", "hallrefund.js"), chain: true, expect: 26, capMs: 600000 },
  // LIMIT-DISPLAY-1 — the stored daily limit reaches the screen after a reload, however slow the sign-in
  { name: "readproxy",     file: path.join(__dirname, "suites", "readproxy.js"), chain: true, expect: 16 },
  // CARD-STORE-1 C3 — the USD card button against the REAL WaveCardUsdSale (tokens planted at their Polygon addresses)
  { name: "cardusd",       file: path.join(__dirname, "suites", "cardusd.js"), chain: true, expect: 63, capMs: 600000 },
  // MY-INVITES-1 — the affiliate's own page against the REAL bot over a REAL chain (a 7-deep tree, both schemes)
  { name: "myinvites",     file: path.join(__dirname, "suites", "myinvites.js"), chain: true, expect: 60, capMs: 900000 },
  { name: "torana",        file: path.join(__dirname, "suites", "torana.js"), chain: true, expect: 15, capMs: 900000 },   // TORANA-AUTO-1
  { name: "winst",         file: path.join(__dirname, "suites", "winst.js"), chain: true, expect: 14, capMs: 900000 },    // WINNINGS-INSTANT-1
  { name: "rpcroad",       file: path.join(__dirname, "suites", "rpcroad.js"), chain: true, expect: 24 },   // RPC-CLEANUP-1: one road — no free public RPC in any site read, plain error states, the console in one press
  { name: "readfail",      file: path.join(__dirname, "suites", "readfail.js"), chain: true, expect: 20 },   // RPC-CLEANUP-1: every failure face — the ruled sentence + Try again within its limit; Try again re-reads
  { name: "storereads",    file: path.join(__dirname, "suites", "storereads.js"), chain: true, expect: 16 },   // STORE-READS-1: the store's read budget (≤3 wallet-less, ≤6 connected), no grid re-read on connect, the purchase's fresh read
  { name: "stakegate",     file: path.join(__dirname, "suites", "stakegate.js"), chain: true, expect: 31, capMs: 900000 },   // REWARDS-UI-1: the staking parts shown only to whoever can use them (owner rulings 2026-12-01)
  { name: "winshow",       file: path.join(__dirname, "suites", "winshow.js"), chain: true, expect: 41, capMs: 900000 },   // BUY-NOTE-1 part 2: +2 (N1 all withdrawn, B8 the line on a failed read) · WIN-SHOW-1: what you have won, shown before any signing (owner rulings 2026-12-01)
  { name: "dashreads",     file: path.join(__dirname, "suites", "dashreads.js"), chain: true, expect: 24, capMs: 600000 },   // DASH-READS-1: the dashboard's cards in ≤6 calls / ≤3 HTTP (was ~32/~32), 0 wallet-less, no re-read on a wallet event, a fresh read before every action
  { name: "halllimit",     file: path.join(__dirname, "suites", "halllimit.js"), chain: true, expect: 8 },
  { name: "siteaudit",     file: path.join(__dirname, "suites", "siteaudit.js"), chain: false, expect: 48 },   // VEST-100-1 ruling 5a: +5 (MK1–MK5 the Mint locker sentence) · phase 2 part 2: +9 (MK6–MK14 the Mint in three states, Station III, the two-card row)
  { name: "hallwalkover",  file: path.join(__dirname, "suites", "hallwalkover.js"), chain: true, expect: 27, capMs: 600000 },   // HALL-WALKOVER-1 round 3 (4 Dec 2026): +3 (W10 the keeper fallback counts from the first-seen time, + its planted bug)
  { name: "hallold",       file: path.join(__dirname, "suites", "hallold.js"), chain: true, expect: 5, capMs: 400000 },   // HALL-WALKOVER-1b (fix 3): the new Hall on the OLD server (web3 5c5a8bf's own wshub.js) — old words, today's collect button, no crash
  { name: "hallcards",     file: path.join(__dirname, "suites", "hallcards.js"), chain: true, expect: 37, capMs: 900000 },   // HALL-CARDS-1 stage 2 (6 Dec 2026): a Forge deck at a staked table, real browsers, the real hub (web3 hall-cards-1+)
  { name: "hallwalkover2", file: path.join(__dirname, "suites", "hallwalkover2.js"), chain: true, expect: 17, capMs: 700000 },   // HALL-WALKOVER-1 round 3 (4 Dec 2026): +4 (a walkover in the mulligan hides the frame ×2; ethers added once; a failed ethers download retried without a reload)   // HALL-WALKOVER-1: the receiving-client proof in TWO real browsers (headless Chrome), staked + free + the #35 reload; DY_HW_SHOTS=<dir> writes the pictures   // HALL-WALKOVER-1 (owner rulings R1–R9, 2 Dec 2026): the Hall's walkover screens on two real Hall pages + the real hub, escrow and keeper
  { name: "phonewidth",    file: path.join(__dirname, "suites", "phonewidth.js"), chain: false, expect: 9, capMs: 300000 },   // PHONE-WIDTH-1 (2026-12-02): the dashboard is as wide as the phone (real headless Chrome; 360/390/430 = the screen, the feed scrolls in its wrapper, the confirm centred, desktop unchanged, B1 the fix removed)
  { name: "linkhome",      file: path.join(__dirname, "suites", "linkhome.js"), chain: false, expect: 11 },
  { name: "growcount",     file: path.join(__dirname, "suites", "growcount.js"), chain: false, expect: 34 },   // GROW-COUNT-1: the player counter (site side) — the id, first touch, the events, the outbox, one id across the game copy's shim, the hooks, the owner pages, the links (8 breakages)   // LINK-HOME-1: no shipped page links a player to *.github.io; the Back buttons go to the site's /game/
  { name: "landingcopy",   file: path.join(__dirname, "suites", "landingcopy.js"), chain: false, expect: 38 },   // GROWTH-1: the landing, every share preview and the game copy's nudge lines carry no crypto/token/DYC/NFT/wallet/earn/prize/price word (8 breakages); SHARE-2: /challenge/ (its ruled preview, the forward keeping every tag) and the game copy's share row (+6); SHARE-3: the share panel (B15, +1)
  { name: "gamelog",       file: path.join(__dirname, "suites", "gamelog.js"), chain: false, expect: 12 },   // SYNC-NARRATOR-1: the battle log through the synced game copy (no chain)
  // MP-FIX-2: the Hall steps back while a match is live — the frame's bands, the collapse, and the lobby's safety
  // (source + mutants; no chain and no network — the pixels are proven in a browser and written into the rung).
  { name: "hallframe",     file: path.join(__dirname, "suites", "hallframe.js"), chain: false, expect: 32 },
  // MP-FIX-3A: the Hall's stake refusals — one sentence per truth, an unread balance that says so, the chain guard,
  // the read failover and the pre-flight line (source + real ethers decode + mutants; no chain, no network).
  { name: "hallstake",     file: path.join(__dirname, "suites", "hallstake.js"), chain: false, expect: 35 },
  // MINI-GAMES-1 R1: the Daily Puzzle — 14 puzzles, each solved to EXACTLY ONE winning play by the offline solver over the
  // site's copy of the real engine; the solver's refusals (two wins, none, malformed, unknown card, luck) and mutants.
  // R4: the weekly job adds puzzles, and this suite checks each one (check P) — 34 fixed checks + one per puzzle
  { name: "puzzles",       file: path.join(__dirname, "suites", "puzzles.js"), chain: false, expect: 34 + JSON.parse(fs.readFileSync(path.join(H.SITE, "play", "daily", "puzzles.json"), "utf8")).length },
  // MINI-GAMES-1 R2: the Daily Puzzle PAGE — the real page in jsdom (controlled clock and store): UTC dates incl. +5:30
  // and -8, win / wrong / draw / reveal / missed day, storage blocked, no future puzzle, in-page solver = offline solver,
  // no plain answer or explanation in any served file.
  { name: "daily",         file: path.join(__dirname, "suites", "daily.js"), chain: false, expect: 99 },   // PUZZLE-JOB-1 +9 (puzzles filled in late, LP1–LP9) · Daily Puzzle Effects R2: +19 (the battle frame) · R3 tag style +1 · N2b +1 · DAILY-REVIEW-4 +4 (the discard strip DS1–DS4)
  // MINI-GAMES-2: SMRITI, the memory game — R1 rules (deal, animated-pair rule, tries, best, storage), R2 the animation player
  // (the game's manifest reader and Meghnad's pack pinned byte-for-byte; 256 px only; load/release), R3 the page (the board
  // waits on every Hero/Meghnad turn; reduced motion skips; layouts); every owner-named breakage applied and caught.
  { name: "smriti",        file: path.join(__dirname, "suites", "smriti.js"), chain: false, expect: 80 },
  // MINI-GAMES-1 · DAILY PUZZLE AUTOMATION R1: the generator (scripts/daily-gen) and the batch it wrote — exactly one winner
  // on 8 seeds, explanations from the engine with a named cause per change and arithmetic read back from the words, the
  // content rules, no near-duplicates, launch cards only, no answer in a run's log; five owner-named breakages, each caught.
  // ICO-SIMPLE-1 (owner rulings 2026-10-25) — the dashboard's buy panel without a form: the REAL DYCoinSale + VestingVault
  // on anvil, an instant voucher from the (stubbed) approval-bot door, Buy DYC in USDT or USDC, staking after; four
  // breakages applied to the page's own source, each caught.
  { name: "guestplay",     file: path.join(__dirname, "suites", "guestplay.js"), chain: true, expect: 17 },   // GUEST-PLAY-1: free play needs no wallet
  { name: "forkmode",      file: path.join(__dirname, "suites", "forkmode.js"), chain: false, expect: 12 },   // STORE-LOAD-1: the local-only fork mode
  { name: "buypanel",      file: path.join(__dirname, "suites", "buypanel.js"), chain: true, expect: 35, capMs: 600000 },   // GAS-HELP-1 R3: its cases wait out real timeouts
  { name: "dailygen",      file: path.join(__dirname, "suites", "dailygen.js"), chain: false, expect: 97 },   // DAILY-REVIEW-4 +6 (say why K33/M33/M33b/K33c, the discard rule K34/M34) · +3 the Astra loophole (K20, K20b, M20) · +5 untold effects (K21, M21, K22, K22b, M22) · +5 wording (K23, M23, K23b, K24, M24) · +1 bounded chooser (K25) · +2 the title rule (K26, M26) · +1 tests read only this branch (K27) · +13 the first batch review (K28–K32b, M28–M32)
  // MINI-GAMES-1 · DAILY PUZZLE AUTOMATION R4: the weekly job, watchdog and veto (scripts/daily-gen/job.js + the three
  // workflows), run for real in throwaway clones pushing to a throwaway bare repo: 28 days ready, the digest-commit clash
  // retried (never forced), exactly the vetoed day replaced, the watchdog's gap email, every rule in the job path, a log of
  // dates/counts/ids only; four owner-named breakages, each caught.
  { name: "dailyjob",      file: path.join(__dirname, "suites", "dailyjob.js"), chain: false, expect: 31 },   // PUZZLE-JOB-1 +6 (a red suite named J19/J20/B6, late days stamped J21/J22/B7) · DAILY-REVIEW-4 +1 (J3b: the preview lists the discard piles)
  // VEST-100-1 phase 1 part 1 (owner rulings 2026-11-27): the locker on the dashboard — off is byte-identical to HEAD for
  // three wallets × three off states; on: the Vested card's two parts, before listing / step 1 / step 24, Release, the feed.
  { name: "lockers",       file: path.join(__dirname, "suites", "lockers.js"), chain: true, expect: 51, capMs: 900000 },   // VEST-100-1 phase 1 site stage 2 (2026-12-01): +1 (O0 the shipped switch on) · VEST-100-1 part 2: +15 (RO 3, RL 9, RB 3 — the proceeds report) · part 3: +2 (L9c the live Release, RL10 the report fixes)
  // VEST-100-1 phase 1 part 3 (owner rulings 2026-11-28): the admin Vested Drop panel — off is byte-identical to HEAD for the
  // master, a stranger and no wallet; the gate on factory.master(); every refusal and the contract warning; the confirm
  // screen; simulate → sign → simulate → sign with the exact approval; the allowance back to 0; the batch limit; read-back.
  { name: "vesteddrop",    file: path.join(__dirname, "suites", "vesteddrop.js"), chain: true, expect: 72, capMs: 900000 },
  { name: "adminlockers",  file: path.join(__dirname, "suites", "adminlockers.js"), chain: true, expect: 37, capMs: 300000 },   // VEST-100-1 phase 2 part 3: the admin pages (AS three states · AR Registry · AT Torana · AA Approve · AG Registry gate · AD Access Drop · AB planted bugs); ~60 s · part 3c (owner rulings R1–R3, 30 Nov 2026): 31 → 36 · part 4 (owner rulings 1 Dec 2026, the locked line, the Approve colour, the word break, AB7): 36 → 37
  // COMMUNITY-1 stage 1b (owner rulings 7 Dec 2026): the leaderboard page against the REAL board/names/hub (web3 65cb1b3+),
  // headless Chrome at 390 and 1280: rows = GET /board, the states' words, the read-only wallet, the Hall's name once per session
  { name: "leaderboard",   file: path.join(__dirname, "suites", "leaderboard.js"), chain: true, expect: 48, capMs: 600000 },
  { name: "lockerbuy",     file: path.join(__dirname, "suites", "lockerbuy.js"), chain: true, expect: 51, capMs: 1200000 },   // BUY-NOTE-1: +3 (P1c the note's link, S6 phase 2 off = 4214006's panel, B7 the note with buy false) · VEST-100-1 phase 2 part 4 (owner ruling 9, 1 Dec 2026): +8 (K1–K6 the kept pass refused by the sale, B5–B6) · VEST-100-1 phase 2 part 2: the three states, the buy into the locker, the report, 4 planted bugs
];

function freePort() {
  return new Promise(function (res, rej) {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", function () { const p = s.address().port; s.close(function () { res(p); }); });
    s.on("error", rej);
  });
}
function waitFor(fn, ms) {
  return new Promise(function (res, rej) {
    const t0 = Date.now();
    (function tick() {
      if (fn()) return res(true);
      if (Date.now() - t0 > ms) return rej(new Error("timeout"));
      setTimeout(tick, 40);
    })();
  });
}
function anvilUp(port) {
  const r = spawnSync("cast", ["block-number", "--rpc-url", "http://127.0.0.1:" + port], { stdio: "ignore" });
  return r.status === 0;
}
// S-HALL-STAKED-1 (R6) — THE WATCHDOG LAW, AT THE RUNNER. A suite's own waits are bounded (tests/lib.js until()
//   carries a budget and names what it awaited), but bounded waits CHAIN: a condition that can never become true —
//   S-HALL-STAKED-1 waited on state.matchView.outcome, a field _state() does not publish (its matchView is a five-key
//   summary) — burns every budget in turn and the runner waits for all of them. No suite may hang the runner again:
//   each one gets a hard cap, is killed at it, and is reported RED with the last line it printed.
const SUITE_CAP_MS = Number(process.env.DY_SUITE_CAP_MS || 240000);
function runOne(suite, rpc) {
  return new Promise(function (res) {
    const env = Object.assign({}, process.env, rpc ? { DY_RPC: rpc } : {});
    const p = spawn(process.execPath, [suite.file], { env: env });
    const capMs = suite.capMs || SUITE_CAP_MS;
    let out = "", capped = false;
    const cap = setTimeout(function () { capped = true; try { p.kill("SIGKILL"); } catch (e) {} }, capMs);
    p.stdout.on("data", function (d) { out += d; });
    p.stderr.on("data", function (d) { out += d; });
    p.on("close", function (code) {
      clearTimeout(cap);
      if (capped) {
        const lines = out.split("\n").map(function (l) { return l.trim(); }).filter(Boolean);
        out += "\n✖ SUITE CAP (" + (capMs / 1000) + "s): KILLED — it hung. Last line: " + (lines[lines.length - 1] || "(no output at all)");
      }
      res({ code: capped ? 124 : code, out: out, capped: capped });
    });
  });
}
function countOf(out) {
  const m = out.match(/ALL GREEN — (\d+)\/(\d+)/) || out.match(/ALL (\d+) CHECKS PASS/);
  if (!m) return null;
  return m[2] ? Number(m[1]) : Number(m[1]);
}

(async function main() {
  console.log("── S-HALL-SUITE-1 · the Hall's guard ──");
  const miss = H.preflight();
  if (miss.length) {
    console.log((ALLOW_SKIP ? "SKIPPING — dependencies are missing:" : "REFUSING TO RUN — dependencies are missing:"));
    miss.forEach(function (m) { console.log(m); });
    console.log(ALLOW_SKIP
      ? "\n  --allow-skip was given, so this is a SKIP, not a pass. NOTHING WAS PROVEN."
      : "\n  Fix the above, or pass --allow-skip to downgrade this to a loud skip (never do that in CI).");
    process.exitCode = ALLOW_SKIP ? 0 : 1;
    return;
  }

  const picked = PICK.length ? SUITES.filter(function (s) { return PICK.indexOf(s.name) >= 0; }) : SUITES;
  if (!picked.length) { console.log("no suite matched " + JSON.stringify(PICK)); process.exitCode = 1; return; }

  let total = 0, red = 0;
  const t0 = Date.now();
  for (const suite of picked) {
    let anvil = null, rpc = null, anvilLog = null;
    if (suite.chain) {
      // a FRESH chain per suite: independence at ~110ms, so one suite can never colour another
      const port = await freePort();
      anvilLog = path.join(os.tmpdir(), "dy-gate-anvil-" + process.pid + "-" + suite.name + ".log");
      const fd = fs.openSync(anvilLog, "w");
      anvil = spawn("anvil", ["--port", String(port)], { stdio: ["ignore", fd, fd], detached: false });   // its log, not --silent (fix 6)
      fs.closeSync(fd);
      try { await waitFor(function () { return anvilUp(port); }, 15000); }
      catch (e) { console.log("  ✖ " + suite.name.padEnd(14) + " anvil did not come up on " + port); red++; try { anvil.kill(); } catch (_) {} continue; }
      rpc = "http://127.0.0.1:" + port;
    }
    const s0 = Date.now();
    const r = await runOne(suite, rpc);
    const secs = ((Date.now() - s0) / 1000).toFixed(1);
    if (anvil) { try { anvil.kill("SIGKILL"); } catch (e) {} }
    const n = countOf(r.out);
    if (r.code === 0 && n !== null) {
      total += n;
      const note = suite.expect && n !== suite.expect ? "  (expected " + suite.expect + ")" : "";
      console.log("  ✓ " + suite.name.padEnd(14) + String(n).padStart(3) + " checks   " + secs + "s" + note);
    } else {
      red++;
      console.log("  ✖ " + suite.name.padEnd(14) + (r.capped ? " CAPPED (killed at " + (SUITE_CAP_MS / 1000) + "s)   " : " FAILED (exit " + r.code + ")   ") + secs + "s");
      r.out.split("\n").filter(function (l) { return /✖|Error|FAILURES|REFUS/.test(l); }).slice(0, 6)
        .forEach(function (l) { console.log("      " + l.trim()); });
      try {   // fix 6 — keep the evidence
        const d = new Date(), pad = function (x) { return String(x).padStart(2, "0"); };
        const dir = path.join(FAIL_DIR, d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + "-" + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + "-" + suite.name);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "output.txt"), r.out);
        if (anvilLog && fs.existsSync(anvilLog)) fs.copyFileSync(anvilLog, path.join(dir, "anvil.log"));
        console.log("      the full output" + (anvilLog ? " and its anvil log are" : " is") + " kept in " + dir);
      } catch (e) { console.log("      (the evidence could not be kept: " + e.message + ")"); }
    }
    if (anvilLog) { try { fs.unlinkSync(anvilLog); } catch (e) {} }
  }
  const wall = ((Date.now() - t0) / 1000).toFixed(1);
  console.log("──");
  console.log((red ? "  " + red + " SUITE(S) RED" : "  ALL SUITES GREEN") + " — " + total + " checks measured across " + picked.length + " suites, " + wall + "s");
  process.exitCode = red ? 1 : 0;   // exitCode, never process.exit(): the runner must drain and leave on its own
})();
