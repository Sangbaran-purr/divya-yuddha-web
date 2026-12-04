"use strict";
// HALL-WALKOVER-1 (owner rulings R1–R9, 2 Dec 2026) — THE HALL'S SCREENS FOR THE 2-MINUTE WALKOVER, on two REAL Hall pages
// (jsdom: the shipped mp/hall.js + mp/matchclient.js) against the REAL match server (the web3 checkout's hub, with its
// absence clock shortened to 4 s) and the REAL StakeEscrow on anvil, with the REAL keeper (its clock injected, so its
// "2 minutes after signing" is driven, not waited). The two-real-browser proof of the same roads is hallwalkover2.js.
//   W1 the present player's countdown (R1), drawn from the SERVER's remaining time (S4) — m:ss, counting down
//   W2 the absent player back in time (R2): "You're back - the match goes on." + what is left
//   W3 a staked walkover (R4/R6): the winner's line, "nothing to press" while the keeper pays, then "Paid"; no button
//   W4 the loser of a staked walkover, signing in later: their own line, and today's lost line on the slip
//   W5 a FREE walkover (R8): a win, both sides' lines
//   W6 both away (R7): the DRAW line, "the refunds reach both wallets", then "Refunded"
//   W7 the limit reached (R5): "You left the match more than 3 times - …"
//   W8 the lobby bar (R9): a second window is told it is seated, the doors are shut, Return moves the seat here
//   W9 the #35 replay: the survivor's page refreshes during the opponent's absence and still gets the win — nothing pressed
//   W10 (round 3, fix a) the keeper's 10-minute fallback counts from the FIRST time this browser saw the pot: a reload and a
//      re-delivery at sign-in keep the stored time; 10 minutes after it the collect button is back (+ the planted bug)
//   B1 planted bug: the client's clock trusted over the server's (the countdown drawn from the server's absolute deadline)
const path = require("path"), fs = require("fs"), os = require("os");
const { ethers } = require("ethers"); const WS = require("ws");
const H = require("../lib.js");
const MS = H.MS, OUT = H.OUT, RPC = H.RPC, DEC = 1000000000000000000n, S = 10n * DEC;
const K = { owner: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
            p1: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
            p2: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
            p3: "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
            p4: "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
            treasury: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6" };
function art(n) { const j = JSON.parse(fs.readFileSync(path.join(OUT, n + ".sol", n + ".json"), "utf8")); return { abi: j.abi, bytecode: j.bytecode.object }; }
const ESCA = ["function matches(uint256) view returns (address,address,uint256,uint8,uint8,address,uint64,uint8)"];
const ABS = 4000;

// the PROPOSED words (LOBBY_DESIGN amendment 2026-12-02), as the player reads them
const WO_WIN = "Your opponent did not come back in time - you win by walkover.";
const WO_LOSE = "You were away too long - your opponent wins by walkover.";
const WO_LOSE_COUNT = "You left the match more than 3 times - your opponent wins by walkover.";
const WO_DRAW = "Both players were away too long - the match is a draw.";
const WO_BACK = "You're back - the match goes on.";
const payingWin = (n) => "The pot is yours - " + n + " DYC. Nothing to press: it reaches your wallet in 2 to 3 minutes.";
const paidWin = (n) => "Paid - " + n + " DYC is in your wallet.";
const WO_PAYING_DRAW = "Both stakes come back in full, with no fee. Nothing to press: the refunds reach both wallets in 2 to 3 minutes.";
const WO_PAID_DRAW = "Refunded - both stakes are back in full.";
const LOST_LINE = "You lost this match - the winner collects the pot.";
const SEATED = "Your warrior is already seated - the battle is live in another window.";
const FINISH = "Finish your match first - return to it above.";
const MOVED = "Your match moved to your other window.";
const FREE_LINE = "no stakes at this table";

const WD_MS = Number(process.env.DY_WD_MS || 420000);
let STEP = "boot"; const step = (s) => { STEP = s; };
const WATCHDOG = setTimeout(() => { console.log("  ✖ WATCHDOG (" + (WD_MS / 1000) + "s): the suite STALLED at step [" + STEP + "]"); process.exit(2); }, WD_MS);
let pass = 0, fail = 0;
const ok = (n, c, d) => { c ? (pass++, console.log("  ✓ " + n)) : (fail++, console.log("  ✖ " + n + (d ? "\n      " + d : ""))); };
const txt = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
const body = (w) => txt(w.document.body);

async function main() {
  const provider = new ethers.JsonRpcProvider(RPC);
  const owner = new ethers.NonceManager(new ethers.Wallet(K.owner, provider));
  const P = { p1: new ethers.Wallet(K.p1, provider), p2: new ethers.Wallet(K.p2, provider), p3: new ethers.Wallet(K.p3, provider), p4: new ethers.Wallet(K.p4, provider) };
  const referee = ethers.Wallet.createRandom(), keeperW = ethers.Wallet.createRandom();
  const dyc = await (new ethers.ContractFactory(art("MockDYC").abi, art("MockDYC").bytecode, owner)).deploy(); await dyc.waitForDeployment();
  const escC = await (new ethers.ContractFactory(art("StakeEscrow").abi, art("StakeEscrow").bytecode, owner)).deploy(
    await dyc.getAddress(), new ethers.Wallet(K.treasury).address, referee.address, 10n * DEC, 10000n * DEC, 24n * 3600n, await owner.getAddress());
  await escC.waitForDeployment();
  const escAddr = await escC.getAddress(), dycAddr = await dyc.getAddress();
  for (const w of Object.values(P)) await (await dyc.mint(w.address, 1000n * DEC)).wait();
  await (await owner.sendTransaction({ to: keeperW.address, value: 5n * DEC })).wait();
  const esc = new ethers.Contract(escAddr, ESCA, provider);

  const { makeServer } = require(path.join(MS, "src/server")); const { makeHub } = require(path.join(MS, "src/wshub"));
  const { makeLobby } = require(path.join(MS, "src/lobby")); const { loadGuardedEngine } = require(path.join(MS, "src/engineguard"));
  const { createRoom } = require(path.join(MS, "src/match")); const { makeMatchStore } = require(path.join(MS, "src/matchstore"));
  const { makeEscrowReader } = require(path.join(MS, "src/escrow")); const { makeRefereeSigner } = require(path.join(MS, "src/signer"));
  const { makeKeeper } = require(path.join(MS, "src/keeper")); const { makeResultBook } = require(path.join(MS, "src/resultbook"));
  const rng = require(path.join(MS, "src/rng"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dy-hallwalk-"));
  let clock = Date.now();
  const kp = makeKeeper({ rpcUrl: RPC, escrowAddress: escAddr, privateKey: keeperW.privateKey, storeFile: path.join(dir, "matches.jsonl"), delayMs: 15 * 60000, maxGwei: 1000, lowPol: 1, log: () => {}, now: () => clock, sendWaitMs: 15000 });
  await kp.boot();
  const store = makeMatchStore({ file: path.join(dir, "matches.jsonl") });
  const cfg = { PORT: 0, ALLOW_ORIGIN: "*", DEV_ADDRESS_MODE: false, NONCE_TTL_MS: 300000, TIERS: [0, 10, 50, 200, 1000], TIER_STAKES: { 10: S, 50: 50n * DEC, 200: 200n * DEC, 1000: 1000n * DEC },
    STAKE_MIN: 10n * DEC, STAKE_MAX: 10000n * DEC, MATCH_RPC_URL: RPC, STAKE_ESCROW_ADDRESS: escAddr, DYC_ADDRESS: dycAddr, STAKING_ENABLED: true,
    THINK_MS: 60000, THINK_WARN_MS: 50000, ABSENCE_MS: ABS, KEEPALIVE_MS: 25000 };
  const srv = makeServer(cfg);
  const SLOG = [];
  makeHub(srv, cfg, makeLobby(cfg.TIERS), (m) => { SLOG.push(String(m)); if (process.env.DY_HW_LOG) console.log("    [srv] " + m); }, { E: loadGuardedEngine().engine, rng, createRoom, access: require(path.join(MS, "test/accessstub")).HOLDER_STUB, store: store,
    escrow: makeEscrowReader({ rpcUrl: RPC, escrowAddress: escAddr }), signer: makeRefereeSigner({ privateKey: referee.privateKey, escrowAddress: escAddr, chainId: 31337 }),
    keeper: kp, results: makeResultBook({ file: path.join(dir, "results.json"), storeFile: path.join(dir, "matches.jsonl") }) });
  await new Promise((r) => srv.listen(0, r));
  const url = "ws://127.0.0.1:" + srv.address().port;
  global.WebSocket = function (u) { return new WS(u); }; global.WebSocket.prototype = WS.prototype;

  const st = (w) => w.DYHall._state();
  async function hallFor(wallet, opts) {
    const h = await H.hall(url, escAddr, dycAddr, wallet, provider, Object.assign({ ls: { "dyhall::wireReadyMs": "400" } }, opts || {}));   // the battle plays in the Hall's own text table (no frame in jsdom)
    await H.until(() => st(h.w).signedInAs && st(h.w).feedState === "live", 20000, "hall live");
    return h;
  }
  async function stakedMatch(wa, wb, optsA) {
    const A = await hallFor(wa, optsA), B = await hallFor(wb);
    H.click(A.w, '[data-act="open-sheet"]'); H.click(A.w, '[data-tier-row="bronze"]'); H.click(A.w, '[data-faction="devas"]'); H.click(A.w, "[data-open-do]");
    await H.until(() => (st(B.w).tables || []).some((t) => t.staked && String(t.opener).toLowerCase() === wa.address.toLowerCase()), 60000, "B sees the staked table");
    const t = (st(B.w).tables || []).filter((x) => x.staked && String(x.opener).toLowerCase() === wa.address.toLowerCase())[0];
    B.w.document.querySelector('[data-act="seat"][data-tid="' + t.id + '"]').click(); await H.sleep(200);
    const f = B.w.document.querySelector('[data-faction="nagas"]'); if (f) f.click(); await H.sleep(120);
    B.w.document.querySelector("[data-join-do]").click();
    await H.until(() => st(A.w).matchView && st(B.w).matchView, 90000, "both seats in the staked match");
    await H.until(() => A.w.document.querySelector(".hall-mhead") && B.w.document.querySelector(".hall-mhead"), 20000, "the battle on screen");
    return { A, B, eid: t.escrowMatchId };
  }
  async function freeMatch(wa, wb) {
    const A = await hallFor(wa), B = await hallFor(wb);
    H.click(A.w, '[data-act="open-sheet"]'); H.click(A.w, '[data-tier-row="free"]'); H.click(A.w, '[data-faction="devas"]'); H.click(A.w, "[data-open-do]");
    await H.until(() => (st(B.w).tables || []).some((t) => !t.staked && String(t.opener).toLowerCase() === wa.address.toLowerCase()), 30000, "B sees the free table");
    const t = (st(B.w).tables || []).filter((x) => !x.staked && String(x.opener).toLowerCase() === wa.address.toLowerCase())[0];
    B.w.document.querySelector('[data-act="seat"][data-tid="' + t.id + '"]').click(); await H.sleep(200);
    const f = B.w.document.querySelector('[data-faction="nagas"]'); if (f) f.click(); await H.sleep(120);
    B.w.document.querySelector("[data-join-do]").click();
    await H.until(() => st(A.w).matchView && st(B.w).matchView, 60000, "both seats in the free match");
    return { A, B };
  }
  const gone = (h) => { h.net.block(); h.net.sever(); };            // a player who leaves and cannot come back (yet)
  const lastFor = (eid) => store.recent(20).filter((r) => String(r.escrowMatchId) === String(eid)).pop();
  const stateOf = async (eid) => Number((await esc.matches(BigInt(eid)))[7]);
  const cd = (w) => { const e = w.document.querySelector(".hall-walkover-cd"); return e ? txt(e) : ""; };
  const secsOf = (s) => { const m = /(\d+):(\d\d)\.$/.exec(s); return m ? Number(m[1]) * 60 + Number(m[2]) : -1; };

  // ═══ W1 · W2 — the countdown, and the return ═══
  console.log("\n── W1 · the present player's countdown (R1, S4) · W2 the absent player back in time (R2) ──");
  {
    step("W1");
    const m = await stakedMatch(P.p1, P.p2);
    gone(m.B);                                                  // B's page loses its connection (and cannot reconnect by itself)
    await H.until(() => cd(m.A.w), 6000, "A's countdown");
    const c1 = cd(m.A.w), s1 = secsOf(c1);
    await H.sleep(1300);
    const c2 = cd(m.A.w), s2 = secsOf(c2);
    ok("W1 · A sees \"Opponent disconnected. The win is yours in m:ss.\" counting down from the server's clock (" + c1 + " → " + c2 + ")",
       /^Opponent disconnected\. The win is yours in \d:\d\d\.$/.test(c1) && /^Opponent disconnected\. The win is yours in \d:\d\d\.$/.test(c2) && s1 > 0 && s1 <= ABS / 1000 && s2 < s1, c1 + " | " + c2);
    H.teardown(m.B);
    m.B = await hallFor(P.p2);                                  // B reopens the page — inside the clock
    await H.until(() => st(m.B.w).matchView && txt(m.B.w.document.querySelector(".hall-walkover-back")), 8000, "B's 'you're back' line");
    const back = txt(m.B.w.document.querySelector(".hall-walkover-back"));
    ok("W2 · B, back in time, reads \"" + WO_BACK + "\" with what is left (\"Away 1 of 3 times - 0:0s of 3:00 used.\")",
       back.indexOf(WO_BACK) === 0 && /Away 1 of 3 times - 0:0\d of 3:00 used\./.test(back), back);
    await H.until(() => !cd(m.A.w), 8000, "A's countdown cleared");
    ok("W2 · …and A's countdown is gone — the match goes on for both screens", !cd(m.A.w) && !!st(m.A.w).matchView && !st(m.A.w).matchView.outcome);

    // ═══ W3 — the staked walkover, the winner's screen while the keeper pays ═══
    console.log("\n── W3 · a staked walkover: the winner's line, nothing to press, then paid ──");
    step("W3");
    gone(m.B);
    // (the Hall's _state() publishes a summary of the match, not its outcome — what the player READS is what is checked)
    await H.until(() => body(m.A.w).indexOf(WO_WIN) >= 0, ABS + 6000, "A's result");
    await H.until(() => m.A.w.document.querySelector(".hall-walkover-pay"), 15000, "the paying strip");
    const a = body(m.A.w);
    ok("W3 · A reads the walkover line: \"" + WO_WIN + "\"", a.indexOf(WO_WIN) >= 0, a.slice(0, 200));
    ok("W3 · …and \"" + payingWin(19) + "\" — with NO button to press", a.indexOf(payingWin(19)) >= 0 && !m.A.w.document.querySelector("[data-settle]"));
    const rec = lastFor(m.eid);
    clock = Date.parse(rec.ts) + 121000; await kp.tick();
    ok("W3 · the keeper paid it 2 minutes after signing (the escrow SETTLED)", (await stateOf(m.eid)) === 3);
    await H.until(() => body(m.A.w).indexOf(paidWin(19)) >= 0, 25000, "the paid line");
    ok("W3 · A's strip turns to \"" + paidWin(19) + "\" on its own (an escrow read, no wallet)", body(m.A.w).indexOf(paidWin(19)) >= 0);
    ok("W3 · A's wallet was never asked for anything after the match began (0 sends, 0 signatures since)", m.A.eth.__calls.filter((x) => x === "eth_sendTransaction").length === 2);

    // ═══ W4 — the loser, signing in later ═══
    console.log("\n── W4 · the loser of a staked walkover, signing in later ──");
    step("W4");
    const B2 = await hallFor(P.p2);
    await H.until(() => body(B2.w).indexOf(WO_LOSE) >= 0, 10000, "B's own line in the lobby");
    ok("W4 · B, back in the lobby, reads \"" + WO_LOSE + "\"", body(B2.w).indexOf(WO_LOSE) >= 0, body(B2.w).slice(0, 240));
    H.teardown(m.A); H.teardown(m.B); H.teardown(B2);
  }

  // ═══ W5 — a FREE walkover ═══
  console.log("\n── W5 · a FREE walkover (R8): a win ──");
  {
    step("W5");
    const m = await freeMatch(P.p3, P.p4);
    gone(m.B);
    await H.until(() => body(m.A.w).indexOf(WO_WIN) >= 0, ABS + 6000, "A's free result");
    await H.sleep(300);
    const a = body(m.A.w);
    // (the free line rides the battle frame's result strip; in the Hall's own text table a free result carries no money strip at all)
    ok("W5 · A reads \"" + WO_WIN + "\" — and no money line (nothing to pay, nothing to press)", a.indexOf(WO_WIN) >= 0 && a.indexOf("Nothing to press") < 0 && !m.A.w.document.querySelector("[data-settle]"), a.slice(0, 200));
    const rec = store.recent(20).filter((r) => r.reason === "walkover" && !r.escrowMatchId).pop();
    ok("W5 · …and the server recorded it as A's WIN (winner = the opener's seat 0, reason walkover — R8)", !!rec && rec.winner === 0 && String(rec.seats[0]).toLowerCase() === P.p3.address.toLowerCase(), JSON.stringify(rec && { w: rec.winner, r: rec.reason }));
    const B2 = await hallFor(P.p4);
    await H.until(() => body(B2.w).indexOf(WO_LOSE) >= 0, 10000, "B's free loss line");
    ok("W5 · B, signing in later, reads \"" + WO_LOSE + "\"", body(B2.w).indexOf(WO_LOSE) >= 0);
    H.teardown(m.A); H.teardown(m.B); H.teardown(B2);
  }

  // ═══ W6 — both away: the DRAW ═══
  console.log("\n── W6 · both away (R7): the DRAW, refunded by the keeper ──");
  {
    step("W6");
    const m = await stakedMatch(P.p1, P.p2);
    gone(m.B); await H.sleep(300); gone(m.A);
    await H.sleep(ABS + 2500);
    const rec = lastFor(m.eid);
    ok("W6 · both clocks ran out → a DRAW slip was signed", !!rec && rec.settlement && rec.settlement.resultName === "DRAW");
    const A2 = await hallFor(P.p1);
    await H.until(() => body(A2.w).indexOf(WO_PAYING_DRAW) >= 0, 12000, "the draw strip");
    const a = body(A2.w);
    ok("W6 · A, signing in, reads \"" + WO_DRAW + "\" and \"" + WO_PAYING_DRAW + "\" — no button", a.indexOf(WO_DRAW) >= 0 && a.indexOf(WO_PAYING_DRAW) >= 0 && !A2.w.document.querySelector(".hall-lobby-settle [data-settle]"), a.slice(0, 300));
    clock = Date.parse(rec.ts) + 121000; await kp.tick();
    await H.until(() => body(A2.w).indexOf(WO_PAID_DRAW) >= 0, 25000, "the refunded line");
    ok("W6 · the keeper refunds both; the strip reads \"" + WO_PAID_DRAW + "\"", (await stateOf(m.eid)) === 3 && body(A2.w).indexOf(WO_PAID_DRAW) >= 0);
    H.teardown(m.A); H.teardown(m.B); H.teardown(A2);
  }

  // ═══ W7 — the limit reached (R5) ═══
  console.log("\n── W7 · the limit reached (R5): the 4th absence ──");
  {
    step("W7");
    const m = await freeMatch(P.p3, P.p4);
    for (let i = 0; i < 3; i++) {
      m.B.net.sever();
      await H.until(() => st(m.B.w).matchView && txt(m.B.w.document.querySelector(".hall-walkover-back")).indexOf("Away " + (i + 1) + " of 3") >= 0, 8000, "back " + (i + 1));
      await H.sleep(300);
    }
    gone(m.B);                                                  // the 4th absence
    await H.until(() => body(m.A.w).indexOf(WO_WIN) >= 0, 3000, "A's immediate win");
    const B2 = await hallFor(P.p4);
    await H.until(() => body(B2.w).indexOf(WO_LOSE_COUNT) >= 0, 10000, "B's limit line");
    ok("W7 · after the 4th absence B reads \"" + WO_LOSE_COUNT + "\" (A won at once)", body(B2.w).indexOf(WO_LOSE_COUNT) >= 0 && body(m.A.w).indexOf(WO_WIN) >= 0);
    H.teardown(m.A); H.teardown(m.B); H.teardown(B2);
  }

  // ═══ W8 — the lobby bar (R9) ═══
  console.log("\n── W8 · the lobby bar (R9): seated, the doors shut, Return ──");
  {
    step("W8");
    const m = await freeMatch(P.p3, P.p4);
    const Tab = await hallFor(P.p3);
    await H.until(() => Tab.w.document.querySelector(".hall-return-bar"), 10000, "the Return bar");
    const bar = txt(Tab.w.document.querySelector(".hall-return-bar"));
    const door = Tab.w.document.querySelector('[data-act="open-sheet"]');
    ok("W8 · a second window of the seated player shows the bar: \"" + SEATED + "\" [Return to your match]", bar === SEATED + " Return to your match", bar);
    ok("W8 · …the doors are shut and say why (\"" + FINISH + "\")", !!door && door.disabled && body(Tab.w).indexOf(FINISH) >= 0);
    door.disabled = false; door.click(); await H.sleep(300);
    ok("W8 · …and a forced click on OPEN A TABLE opens nothing", !Tab.w.document.getElementById("hall-sheet-overlay"));
    Tab.w.document.querySelector('[data-act="return-match"]').click();
    await H.until(() => st(Tab.w).matchView, 8000, "the match in the second window");
    await H.until(() => body(m.A.w).indexOf(MOVED) >= 0, 8000, "the moved line in the first window");
    ok("W8 · Return moves the seat: the second window shows the match, the first reads \"" + MOVED + "\"", !!st(Tab.w).matchView && !st(m.A.w).matchView && body(m.A.w).indexOf(MOVED) >= 0);
    H.teardown(m.A); H.teardown(m.B); H.teardown(Tab);
    await H.sleep(ABS + 2500);
  }

  // ═══ W9 — the #35 replay, on the Hall ═══
  console.log("\n── W9 · #35 on the Hall: the survivor's page refreshes while the opponent is away ──");
  {
    step("W9");
    const m = await stakedMatch(P.p1, P.p2);
    gone(m.B);
    await H.until(() => cd(m.A.w), 6000, "A's countdown");
    await H.sleep(1500);
    H.teardown(m.A);                                            // the survivor's page refreshes…
    await H.sleep(ABS - 1500 + 300);                             // …and the opponent's clock runs out while it is gone (≈1.2 s of the survivor's own clock left)
    const A2 = await hallFor(P.p1);                              // the refreshed page
    await H.until(() => body(A2.w).indexOf(WO_WIN) >= 0 && body(A2.w).indexOf(payingWin(19)) >= 0, 12000, "the win on the refreshed page");
    ok("W9 · the refreshed page shows the WIN and \"" + payingWin(19) + "\" — nothing pressed", body(A2.w).indexOf(WO_WIN) >= 0 && body(A2.w).indexOf(payingWin(19)) >= 0 && A2.eth.__calls.filter((x) => x === "eth_sendTransaction").length === 0);
    const rec = lastFor(m.eid);
    clock = Date.parse(rec.ts) + 121000; await kp.tick();
    await H.until(() => body(A2.w).indexOf(paidWin(19)) >= 0, 25000, "paid on the refreshed page");
    ok("W9 · the keeper pays 2 minutes after signing and the refreshed page says \"" + paidWin(19) + "\"", (await stateOf(m.eid)) === 3 && body(A2.w).indexOf(paidWin(19)) >= 0);
    H.teardown(A2); H.teardown(m.B);
  }

  // ═══ W10 — the keeper's fallback counts from the FIRST time this browser saw the pot (round 3, fix a) ═══
  console.log("\n── W10 · the 10-minute fallback: a reload and a re-delivery keep the first-seen time ──");
  {
    step("W10");
    const m = await stakedMatch(P.p1, P.p2);
    gone(m.B);
    await H.until(() => body(m.A.w).indexOf(payingWin(19)) >= 0, ABS + 8000, "W10 the paying strip");   // the keeper is NOT ticked: it is down
    const KEY = "dy_mp_slip_" + m.eid;
    const first = JSON.parse(m.A.w.localStorage.getItem(KEY) || "null");
    const at0 = first && first.at;
    // a page whose clock reads `at0 + offset` from its first instant (patched before any socket frame can arrive)
    async function pageAt(offsetMs, srcDir) {
      const h = await H.hall(url, escAddr, dycAddr, P.p1, provider, Object.assign({ ls: { "dyhall::wireReadyMs": "400", [KEY]: JSON.stringify(first) } }, srcDir ? { srcDir: srcDir } : {}));
      const real = h.w.Date.now.bind(h.w.Date), d0 = real();
      h.w.Date.now = () => at0 + offsetMs + (real() - d0);
      await H.until(() => st(h.w).signedInAs && st(h.w).feedState === "live", 20000, "W10 hall live");
      return h;
    }
    // a RE-DELIVERY, made certain: the hub tells an address about an owed pot once per process, so each page asks the hub
    //   for the slip itself (its own "get-slip" request, on the page's own signed-in socket) — the hub's answer reaches the
    //   page's real matchclient exactly as any re-delivery does; the frames are counted as they arrive
    async function redeliver(h) {
      const sk = h.sockets.filter((x) => x.readyState === 1).pop();
      if (!sk) throw new Error("W10: no open socket");
      let n = 0; sk.on("message", (d) => { try { const j = JSON.parse(String(d)); if (j.type === "settlement" && String(j.escrowMatchId) === String(m.eid)) n++; } catch (e) {} });
      sk.send(JSON.stringify({ type: "get-slip", escrowMatchId: String(m.eid) }));
      await H.until(() => n > 0, 10000, "W10 the slip re-delivered");
      await H.sleep(400);
      return n;
    }
    H.teardown(m.A);
    const R = await pageAt(9 * 60000);                                   // the page reloads 9 minutes later and signs in again
    const n1 = await redeliver(R);
    const kept = JSON.parse(R.w.localStorage.getItem(KEY) || "null");
    ok("W10 · a reload and a re-delivery 9 minutes later keep the first-seen time (" + (kept && kept.at) + " = " + at0 + ", " + n1 + " delivery) — still \"nothing to press\", no button",
       !!at0 && n1 >= 1 && !!kept && kept.at === at0 && !kept.settled && body(R.w).indexOf(payingWin(19)) >= 0 && !R.w.document.querySelector("[data-settle]"), JSON.stringify(kept && { at: kept.at, settled: kept.settled }));
    H.teardown(R);
    // 10 minutes after the FIRST sighting the page reloads once more and the sign-in delivers the pot again — the button is back
    const R2 = await pageAt(10 * 60000 + 15000);
    const n2 = await redeliver(R2);
    await H.until(() => R2.w.document.querySelector("[data-settle]"), 10000, "W10 the collect button back");
    const again = JSON.parse(R2.w.localStorage.getItem(KEY) || "null");
    ok("W10 · 10 minutes after it was first seen, re-delivered moments ago (" + n2 + "), the COLLECT button is back (the keeper is down) and the time is still the first",
       !!R2.w.document.querySelector("[data-settle]") && n2 >= 1 && !!again && again.at === at0, JSON.stringify(again && { at: again.at }));
    H.teardown(R2);
    // PLANTED BUG — the old line: only a SETTLED record kept its time, so the re-delivery restarts the 10 minutes
    const MC = fs.readFileSync(path.join(H.SITE, "mp/matchclient.js"), "utf8");
    const fixLine = "if (had) { if (had.at) rec.at = had.at; if (had.settled) { rec.settled = true; rec.terminalState = had.terminalState; } }";
    if (MC.indexOf(fixLine) < 0) throw new Error("the planted bug's anchor is gone");
    const pre = path.join(os.tmpdir(), "dy_hallwalk_w10_" + process.pid, "mp"); fs.mkdirSync(pre, { recursive: true });
    fs.writeFileSync(path.join(pre, "matchclient.js"), MC.replace(fixLine, "if (had && had.settled) { rec.settled = true; rec.terminalState = had.terminalState; rec.at = had.at || rec.at; }"));
    fs.writeFileSync(path.join(pre, "hall.js"), fs.readFileSync(path.join(H.SITE, "mp/hall.js"), "utf8"));
    const Bug = await pageAt(9 * 60000, path.dirname(pre));
    const n3 = await redeliver(Bug);
    const moved = JSON.parse(Bug.w.localStorage.getItem(KEY) || "null");
    ok("W10 · PLANTED BUG — with the old line the re-delivery restarts the clock (the stored time moved " + (moved ? Math.round((moved.at - at0) / 1000) : "?") + " s): the first W10 check bites",
       n3 >= 1 && !!moved && moved.at !== at0);
    H.teardown(Bug); H.teardown(m.B);
    const rec = lastFor(m.eid); clock = Date.parse(rec.ts) + 121000; await kp.tick();   // the keeper pays it after all (the next road starts clean)
  }

  // ═══ S4 + B1 — the countdown is the SERVER's; a page with a wrong clock still shows the truth ═══
  console.log("\n── S4 · a page whose own clock is 60 s fast still draws the server's countdown · B1 the planted bug ──");
  async function skewRoad(optsA) {
    const m = await freeMatch(P.p3, P.p4);
    const realNow = m.A.w.Date.now.bind(m.A.w.Date);
    m.A.w.Date.now = () => realNow() + 60000;                   // this page's clock runs 60 s ahead of the server's
    gone(m.B);
    await H.until(() => cd(m.A.w), 6000, "the countdown");
    await H.sleep(400);
    const s = secsOf(cd(m.A.w));
    H.teardown(m.A); H.teardown(m.B);
    await H.sleep(ABS + 1500);
    return s;
  }
  {
    step("S4");
    const s = await skewRoad();
    ok("S4 · with the page's clock 60 s fast the countdown still reads the server's time left (" + s + " s of " + ABS / 1000 + ")", s >= 2 && s <= ABS / 1000);
    // B1 — the client trusting a clock: the countdown drawn from the server's ABSOLUTE deadline against this page's clock
    const MC = fs.readFileSync(path.join(H.SITE, "mp/matchclient.js"), "utf8");
    const anchor = "localDeadline: m.remainingMs != null ? Date.now() + Number(m.remainingMs) : m.deadline";
    if (MC.indexOf(anchor) < 0) throw new Error("the planted bug's anchor is gone");
    const pre = path.join(os.tmpdir(), "dy_hallwalk_b1_" + process.pid, "mp"); fs.mkdirSync(pre, { recursive: true });
    fs.writeFileSync(path.join(pre, "matchclient.js"), MC.replace(anchor, "localDeadline: m.deadline"));
    fs.writeFileSync(path.join(pre, "hall.js"), fs.readFileSync(path.join(H.SITE, "mp/hall.js"), "utf8"));
    const origHall = hallFor;
    const mA = await (async () => {
      const A = await H.hall(url, escAddr, dycAddr, P.p3, provider, { ls: { "dyhall::wireReadyMs": "400" }, srcDir: path.dirname(pre) });
      await H.until(() => st(A.w).signedInAs && st(A.w).feedState === "live", 20000, "B1 hall live");
      const B = await origHall(P.p4);
      H.click(A.w, '[data-act="open-sheet"]'); H.click(A.w, '[data-tier-row="free"]'); H.click(A.w, '[data-faction="devas"]'); H.click(A.w, "[data-open-do]");
      await H.until(() => (st(B.w).tables || []).some((t) => !t.staked), 30000, "B1 table");
      const t = (st(B.w).tables || []).filter((x) => !x.staked)[0];
      B.w.document.querySelector('[data-act="seat"][data-tid="' + t.id + '"]').click(); await H.sleep(200);
      const f = B.w.document.querySelector('[data-faction="nagas"]'); if (f) f.click(); await H.sleep(120);
      B.w.document.querySelector("[data-join-do]").click();
      await H.until(() => st(A.w).matchView && st(B.w).matchView, 60000, "B1 match");
      const realNow = A.w.Date.now.bind(A.w.Date); A.w.Date.now = () => realNow() + 60000;
      gone(B);
      await H.until(() => cd(A.w), 6000, "B1 countdown"); await H.sleep(400);
      const s2 = secsOf(cd(A.w)); H.teardown(A); H.teardown(B); return s2;
    })();
    ok("B1 · the client's clock trusted (the countdown from the server's absolute deadline): with the page 60 s fast it shows " + mA + " s, not the server's time left (S4 bites)", mA === 0);
  }

  clearTimeout(WATCHDOG);
  srv.close();
  console.log("\n" + (fail === 0 ? "ALL GREEN" : "FAILURES") + " — " + pass + "/" + (pass + fail));
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.log("  ✖ HARNESS ERROR at step [" + STEP + "]: " + (e && e.stack ? e.stack : e)); process.exit(1); });
