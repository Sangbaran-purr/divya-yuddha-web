"use strict";
// HALL-WALKOVER-1b (fix 3) — THE NEW HALL ON THE OLD SERVER (S5, the deploy window: the site live before the match server).
// The OLD server here is not a mock: it is web3 main's own wshub.js as committed at 5c5a8bf (before HALL-WALKOVER-1), read
// with `git show` and run in process beside its unchanged modules, with its 90 s vanish grace shortened to 3 s. Its frames
// carry none of the walkover fields: opponent-vanished without `walkover`, a forfeit result without `walkover` or `why`,
// {abandoned} on the free road, a settlement without `keeperPays`. Two REAL Hall pages (the new mp/hall.js + matchclient.js).
//   O1 the countdown in the OLD words ("opponent reconnecting… Ns left to reconnect"), never "Opponent disconnected…"
//   O2 the staked forfeit in the OLD words, today's COLLECT button at once — no "Nothing to press", no keeper to wait for
//   O3 the button really collects (the escrow SETTLED by the winner's own wallet)
//   O4 the free road's {abandoned}: "match abandoned - opponent did not return"
//   O5 nothing crashed: no refused frame, no page error
const path = require("path"), fs = require("fs"), os = require("os"), Module = require("module");
const { execFileSync } = require("child_process");
const { ethers } = require("ethers"); const WS = require("ws");
const H = require("../lib.js");
const MS = H.MS, OUT = H.OUT, RPC = H.RPC, DEC = 10n ** 18n, S = 10n * DEC;
const OLD_SERVER = "5c5a8bf";   // web3 main before HALL-WALKOVER-1
const K = { owner: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
            p1: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
            p2: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
            p3: "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
            p4: "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba" };
function art(n) { const j = JSON.parse(fs.readFileSync(path.join(OUT, n + ".sol", n + ".json"), "utf8")); return { abi: j.abi, bytecode: j.bytecode.object }; }
let pass = 0, fail = 0;
const ok = (n, c, d) => { c ? (pass++, console.log("  ✓ " + n)) : (fail++, console.log("  ✖ " + n + (d ? "\n      " + d : ""))); };
const txt = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
const body = (w) => txt(w.document.body);
let STEP = "boot";
const WATCHDOG = setTimeout(() => { console.log("  ✖ WATCHDOG: stalled at [" + STEP + "]"); process.exit(2); }, Number(process.env.DY_WD_MS || 300000));

async function main() {
  // the OLD hub, exactly as committed, compiled at its real path so its own requires resolve beside it
  const W3 = path.resolve(MS, "..", "..");
  const oldSrc = execFileSync("git", ["show", OLD_SERVER + ":services/match-server/src/wshub.js"], { cwd: W3, maxBuffer: 8 << 20 }).toString();
  if (oldSrc.indexOf("walkover") >= 0 || oldSrc.indexOf("VANISH_MS") < 0) { console.log("  ✖ the pin " + OLD_SERVER + " is not the pre-walkover server"); process.exit(1); }
  const file = path.join(MS, "src", "wshub.js");
  const mod = new Module(file, module); mod.filename = file; mod.paths = Module._nodeModulePaths(path.dirname(file)); mod._compile(oldSrc, file);
  const makeOldHub = mod.exports.makeHub;

  const provider = new ethers.JsonRpcProvider(RPC);
  const owner = new ethers.NonceManager(new ethers.Wallet(K.owner, provider));
  const P = { p1: new ethers.Wallet(K.p1, provider), p2: new ethers.Wallet(K.p2, provider), p3: new ethers.Wallet(K.p3, provider), p4: new ethers.Wallet(K.p4, provider) };
  const referee = ethers.Wallet.createRandom();
  const dyc = await (new ethers.ContractFactory(art("MockDYC").abi, art("MockDYC").bytecode, owner)).deploy(); await dyc.waitForDeployment();
  const escC = await (new ethers.ContractFactory(art("StakeEscrow").abi, art("StakeEscrow").bytecode, owner)).deploy(await dyc.getAddress(), ethers.Wallet.createRandom().address, referee.address, 10n * DEC, 10000n * DEC, 24n * 3600n, await owner.getAddress());
  await escC.waitForDeployment();
  const escAddr = await escC.getAddress(), dycAddr = await dyc.getAddress();
  for (const w of Object.values(P)) await (await dyc.mint(w.address, 1000n * DEC)).wait();
  const esc = new ethers.Contract(escAddr, ["function matches(uint256) view returns (address,address,uint256,uint8,uint8,address,uint64,uint8)"], provider);

  const { makeServer } = require(path.join(MS, "src/server")); const { makeLobby } = require(path.join(MS, "src/lobby"));
  const { loadGuardedEngine } = require(path.join(MS, "src/engineguard")); const { createRoom } = require(path.join(MS, "src/match"));
  const { makeMatchStore } = require(path.join(MS, "src/matchstore")); const { makeEscrowReader } = require(path.join(MS, "src/escrow"));
  const { makeRefereeSigner } = require(path.join(MS, "src/signer")); const rng = require(path.join(MS, "src/rng"));
  const cfg = { PORT: 0, ALLOW_ORIGIN: "*", DEV_ADDRESS_MODE: false, NONCE_TTL_MS: 300000, TIERS: [0, 10, 50, 200, 1000], TIER_STAKES: { 10: S, 50: 50n * DEC, 200: 200n * DEC, 1000: 1000n * DEC },
    STAKE_MIN: 10n * DEC, STAKE_MAX: 10000n * DEC, MATCH_RPC_URL: RPC, STAKE_ESCROW_ADDRESS: escAddr, DYC_ADDRESS: dycAddr, STAKING_ENABLED: true,
    THINK_MS: 60000, THINK_WARN_MS: 50000, VANISH_MS: 3000, KEEPALIVE_MS: 25000 };
  const frames = [];
  const srv = makeServer(cfg);
  const hub = makeOldHub(srv, cfg, makeLobby(cfg.TIERS), () => {}, { E: loadGuardedEngine().engine, rng, createRoom, access: require(path.join(MS, "test/accessstub")).HOLDER_STUB,
    store: makeMatchStore({ file: path.join(os.tmpdir(), "dy_hallold_" + process.pid + ".jsonl") }), escrow: makeEscrowReader({ rpcUrl: RPC, escrowAddress: escAddr }),
    signer: makeRefereeSigner({ privateKey: referee.privateKey, escrowAddress: escAddr, chainId: 31337 }) });
  // record every frame the OLD server sends (to show what the Hall was fed)
  hub.wss.on("connection", (ws) => { const real = ws.send.bind(ws); ws.send = (d, ...r) => { try { frames.push(JSON.parse(String(d))); } catch (e) {} return real(d, ...r); }; });
  await new Promise((r) => srv.listen(0, r));
  const url = "ws://127.0.0.1:" + srv.address().port;
  global.WebSocket = function (u) { return new WS(u); }; global.WebSocket.prototype = WS.prototype;
  const st = (w) => w.DYHall._state();
  const pageErrors = [];
  async function hallFor(wallet) {
    const h = await H.hall(url, escAddr, dycAddr, wallet, provider, { ls: { "dyhall::wireReadyMs": "400" } });
    h.w.addEventListener("error", (e) => pageErrors.push(String(e && e.message)));
    await H.until(() => st(h.w).signedInAs && st(h.w).feedState === "live", 20000, "hall live");
    return h;
  }
  async function match(wa, wb, tier) {
    const A = await hallFor(wa), B = await hallFor(wb), staked = tier !== "free";
    H.click(A.w, '[data-act="open-sheet"]'); H.click(A.w, '[data-tier-row="' + tier + '"]'); H.click(A.w, '[data-faction="devas"]'); H.click(A.w, "[data-open-do]");
    await H.until(() => (st(B.w).tables || []).some((t) => !!t.staked === staked && String(t.opener).toLowerCase() === wa.address.toLowerCase()), 60000, "B sees the table");
    const t = (st(B.w).tables || []).filter((x) => !!x.staked === staked && String(x.opener).toLowerCase() === wa.address.toLowerCase())[0];
    B.w.document.querySelector('[data-act="seat"][data-tid="' + t.id + '"]').click(); await H.sleep(200);
    const f = B.w.document.querySelector('[data-faction="nagas"]'); if (f) f.click(); await H.sleep(120);
    B.w.document.querySelector("[data-join-do]").click();
    await H.until(() => st(A.w).matchView && st(B.w).matchView, 90000, "both seats in the match");
    await H.until(() => A.w.document.querySelector(".hall-mhead"), 20000, "the battle on screen");
    return { A, B, eid: t.escrowMatchId };
  }
  const gone = (h) => { h.net.block(); h.net.sever(); };

  console.log("\n── the new Hall on the OLD server (" + OLD_SERVER + "): the staked road ──");
  STEP = "staked";
  const m = await match(P.p1, P.p2, "bronze");
  gone(m.B);
  await H.until(() => /opponent reconnecting… \d+s left to reconnect/.test(body(m.A.w)), 8000, "the old countdown");
  const v = frames.filter((f) => f.type === "opponent-vanished").pop();
  ok("O1 · fed an opponent-vanished WITHOUT the walkover field, the Hall shows the OLD words (\"opponent reconnecting… Ns left to reconnect\") and never \"Opponent disconnected…\"",
     !!v && v.walkover === undefined && /opponent reconnecting… \d+s left to reconnect/.test(body(m.A.w)) && body(m.A.w).indexOf("Opponent disconnected") < 0, JSON.stringify(v));
  STEP = "forfeit";
  const FORFEIT = "Your opponent left the table. The pot is yours - collect 19 DYC.";
  await H.until(() => body(m.A.w).indexOf(FORFEIT) >= 0, 15000, "the old forfeit line");
  const res = frames.filter((f) => f.type === "result").pop(), sl = frames.filter((f) => f.type === "settlement").pop();
  const btn = m.A.w.document.querySelector("[data-settle]");
  ok("O2 · fed a forfeit result WITHOUT walkover or why, and a settlement WITHOUT keeperPays: the OLD forfeit line, today's COLLECT button at once, no \"Nothing to press\"",
     !!res && res.walkover === undefined && res.why === undefined && !!sl && sl.keeperPays === undefined &&
     body(m.A.w).indexOf(FORFEIT) >= 0 && !!btn && !btn.disabled && /COLLECT 19 DYC/.test(btn.textContent) && body(m.A.w).indexOf("Nothing to press") < 0 && body(m.A.w).indexOf("you win by walkover") < 0);
  STEP = "collect";
  btn.click();
  await H.until(async () => Number((await esc.matches(BigInt(m.eid)))[7]) === 3, 60000, "the winner's own collect");
  ok("O3 · the button collects: the winner's own wallet settled the escrow (no keeper involved)", Number((await esc.matches(BigInt(m.eid)))[7]) === 3);
  H.teardown(m.A); H.teardown(m.B);

  console.log("\n── the free road: {abandoned} ──");
  STEP = "free";
  const f = await match(P.p3, P.p4, "free");
  gone(f.B);
  await H.until(() => body(f.A.w).indexOf("match abandoned - opponent did not return") >= 0, 15000, "the old abandoned line");
  ok("O4 · fed {abandoned}, the Hall shows \"match abandoned - opponent did not return\"", frames.some((x) => x.type === "abandoned") && body(f.A.w).indexOf("match abandoned - opponent did not return") >= 0);
  const refused = [m.A, f.A].some((h) => /could not be read/.test(body(h.w)));
  ok("O5 · nothing crashed on the old frames: no refused frame, no page error", !refused && pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
  H.teardown(f.A); H.teardown(f.B);

  clearTimeout(WATCHDOG); srv.close();
  console.log("\n" + (fail === 0 ? "ALL GREEN" : "FAILURES") + " — " + pass + "/" + (pass + fail));
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.log("  ✖ HARNESS ERROR at [" + STEP + "]: " + (e && e.stack ? e.stack : e)); process.exit(1); });
