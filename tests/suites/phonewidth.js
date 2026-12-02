"use strict";
// PHONE-WIDTH-1 (2026-12-02) — THE DASHBOARD IS AS WIDE AS THE PHONE. On a 390-wide phone the dashboard measured 588: the shell's
// grid item (.dash-main) kept its automatic minimum (its min-content width), and that included the Transaction Feed's table,
// so the whole page grew past the screen and every fixed pop-up (the confirm, "Nothing was sent", pending, toasts) sat
// off-centre with its right side off the screen. The fix: .dash-main { min-width: 0 } — the feed's table scrolls inside
// .tx-wrap, as that wrapper intends.
//
// jsdom has no layout engine, so this suite measures in REAL headless Chrome (the Chrome the owner's Mac has; the path is a
// named dependency). The site is served locally; every outside request is refused (no wallet, no chain, no robot: layout
// only). The feed is filled with rows in the page's own row markup (js/dashboard.js renderFeed), widest real values.
//   PW1–PW3 · at 360, 390 and 430 wide the page's scroll width equals the screen (no sideways page scroll)
//   PW4 · at 390 the feed's table scrolls sideways INSIDE .tx-wrap
//   PW5 · at 390 the confirm box is centred and fully on screen
//   PW6–PW7 · at 1280 and 1440 the main column is unchanged (984 / 1144 wide, its left edge at 282)
//   B1 · the planted bug: the stylesheet served without the fix — the page is wider than the screen at 390 (PW2 bites)
const fs = require("fs");
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");
const H = require("../lib");
const WS = require(path.join(H.SITE, "tests", "node_modules", "ws"));

const SITE = H.SITE;
const CHROME = process.env.DY_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const FIX = "  min-width: 0;\n";
let pass = 0, fail = 0;
function ok(name, cond, detail) { if (cond) { pass++; console.log("  ✓ " + name); } else { fail++; console.log("  ✖ " + name + (detail ? "\n      " + detail : "")); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".json": "application/json", ".ico": "image/x-icon" };
function serve(cssOverride) {
  return new Promise((res) => {
    const srv = http.createServer((req, rsp) => {
      const u = decodeURIComponent(new URL(req.url, "http://x").pathname);
      const f = path.join(SITE, u === "/" ? "/index.html" : u);
      if (!f.startsWith(SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { rsp.writeHead(404); return rsp.end(); }
      let body = fs.readFileSync(f);
      if (cssOverride && u === "/css/dashboard.css") body = Buffer.from(cssOverride(body.toString("utf8")));
      rsp.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" });
      rsp.end(body);
    });
    srv.listen(0, "127.0.0.1", () => res(srv));
  });
}

async function chrome() {
  const prof = fs.mkdtempSync(path.join(require("os").tmpdir(), "dy-pw-"));
  const port = 9600 + Math.floor(Math.random() * 300);
  const ch = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=" + port, "--user-data-dir=" + prof, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  let up = false; ch.stderr.on("data", (d) => { if (/ws:\/\//.test(String(d))) up = true; });
  for (let i = 0; i < 75 && !up; i++) await sleep(200);
  if (!up) { ch.kill(); throw new Error("headless Chrome did not start (" + CHROME + ")"); }
  const pg = (await (await fetch("http://127.0.0.1:" + port + "/json/list")).json()).find((t) => t.type === "page");
  const ws = new WS(pg.webSocketDebuggerUrl); await new Promise((r) => ws.on("open", r));
  let id = 0; const pend = {};
  const send = (method, params) => new Promise((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  ws.on("message", (m) => {
    const j = JSON.parse(m); if (j.id && pend[j.id]) { pend[j.id](j.result || j); delete pend[j.id]; return; }
    if (j.method === "Fetch.requestPaused") {   // layout only: every outside request is refused
      const u = new URL(j.params.request.url);
      if (u.hostname === "127.0.0.1") send("Fetch.continueRequest", { requestId: j.params.requestId });
      else send("Fetch.failRequest", { requestId: j.params.requestId, errorReason: "BlockedByClient" });
    }
  });
  await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  await send("Page.enable"); await send("Runtime.enable");
  const ev = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true })).result.value;
  return { send, ev, close: () => { try { ws.close(); } catch (e) {} ch.kill(); } };
}

// rows in the page's own markup (renderFeed), widest real values
const ROWS = `(()=>{const body=document.getElementById("tx-body"); body.innerHTML="";
  const rows=[["rewards","Cashed Out","Cash out to USDT","5,268.20 DYC → 52.680000 USDT"],["vesting","Locker","Received 10.00 DYC into your locker","10.00 DYC"],["staked","Activated","Vesting activated to staked","10,625.00 DYC"],["liquid","Purchase","Bought DYC","12,500.00 DYC"]];
  for (const r of rows) { const tr=document.createElement("tr");
    tr.innerHTML="<td><div class='type'><img class='ic' src='assets/brand/mf/icon_"+r[0]+".png?v=mf1c' alt=''>"+r[1]+"</div></td><td>"+r[2]+"</td><td>"+r[3]+"</td><td class='tx-status'>Success</td><td style='white-space:nowrap'>Dec 01, 2026, 05:00 PM</td><td><a class='txlink' href='#'>0x550ab1…↗</a></td>";
    body.appendChild(tr); }
  return document.querySelectorAll("#tx-body tr").length;})()`;
const MEASURE = `(()=>{const m=document.querySelector(".dash-main"), tw=document.querySelector(".tx-wrap"), r=m.getBoundingClientRect();
  return {screen:window.visualViewport.width, page:document.documentElement.scrollWidth, mainW:Math.round(r.width), mainLeft:Math.round(r.left), wrapW:tw.clientWidth, wrapScrollW:tw.scrollWidth};})()`;
const CONFIRM = `(()=>{document.getElementById("ov-confirm-title").textContent="Withdraw";
  document.getElementById("ov-confirm-body").innerHTML="Withdraw <b>324.00</b> DYC and receive <b>2.592000</b> USDT. The DYC returns to the treasury.";
  document.getElementById("ov-confirm").classList.add("show");
  const c=document.querySelector("#ov-confirm .overlay-card").getBoundingClientRect(), vw=window.visualViewport.width;
  const out={left:Math.round(c.left), right:Math.round(c.right), off:Math.round((c.left+c.right)/2-vw/2), vw:vw};
  document.getElementById("ov-confirm").classList.remove("show"); return out;})()`;

async function measureAt(c, port, width) {
  await c.send("Emulation.setDeviceMetricsOverride", { width: width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  await c.send("Page.navigate", { url: "http://127.0.0.1:" + port + "/dashboard.html?pw=" + Date.now() });
  for (let i = 0; i < 60; i++) { await sleep(250); if (await c.ev("!!document.getElementById('tx-body') && document.readyState === 'complete'")) break; }
  await sleep(1500);
  const rows = await c.ev(ROWS);
  await sleep(400);
  const m = await c.ev(MEASURE);
  m.rows = rows;
  return m;
}

async function run() {
  console.log("\n── PHONE-WIDTH-1 · the dashboard is as wide as the phone ──");
  if (!fs.existsSync(CHROME)) throw new Error("MISSING Google Chrome at " + CHROME + " (set DY_CHROME) — NOTHING WAS PROVEN");
  const css = fs.readFileSync(path.join(SITE, "css", "dashboard.css"), "utf8");
  ok("PW0 · the fix is in the stylesheet: .dash-main carries min-width: 0", /\.dash-main \{[^}]*min-width: 0;[^}]*\}/.test(css));

  const srv = await serve(null), port = srv.address().port;
  const c = await chrome();
  try {
    for (const [tag, w] of [["PW1", 360], ["PW2", 390], ["PW3", 430]]) {
      const m = await measureAt(c, port, w);
      ok(tag + " · at " + w + " wide, with " + m.rows + " feed rows, the page is " + m.page + " wide — exactly the screen (no sideways page scroll)", m.page === w && m.mainW === w && m.rows === 4, JSON.stringify(m));
      if (w === 390) {
        ok("PW4 · at 390 the feed's table scrolls sideways inside its wrapper (" + m.wrapScrollW + " in " + m.wrapW + ")", m.wrapScrollW > m.wrapW && m.wrapW < 390, JSON.stringify(m));
        const b = await c.ev(CONFIRM);
        ok("PW5 · at 390 the confirm box is centred (" + b.off + " px off) and fully on screen (" + b.left + "→" + b.right + ")", Math.abs(b.off) <= 1 && b.left >= 0 && b.right <= b.vw, JSON.stringify(b));
      }
    }
    for (const [tag, w, mw] of [["PW6", 1280, 984], ["PW7", 1440, 1144]]) {
      const m = await measureAt(c, port, w);
      ok(tag + " · at " + w + " the main column is unchanged: " + m.mainW + " wide from " + m.mainLeft + " (was " + mw + " from 282), the page " + m.page, m.mainW === mw && m.mainLeft === 282 && m.page === w, JSON.stringify(m));
    }
  } finally { c.close(); srv.close(); }

  // ═══ B · the planted bug ═══
  console.log("\n── B · the fix removed turns the check red ──");
  const srvB = await serve((s) => { if (s.indexOf(FIX) < 0) throw new Error("the planted bug's anchor is gone"); return s.replace(FIX, ""); }), portB = srvB.address().port;
  const cB = await chrome();
  try {
    const m = await measureAt(cB, portB, 390);
    ok("B1 · the stylesheet without the fix: the page is " + m.page + " wide on a 390 screen (PW2 bites)", m.page > 390, JSON.stringify(m));
  } finally { cB.close(); srvB.close(); }

  console.log("\n" + (fail === 0 ? "ALL GREEN" : "FAILURES") + " — " + pass + "/" + (pass + fail));
  process.exit(fail === 0 ? 0 : 1);
}
run().catch((e) => { console.error("✖ phonewidth crashed:", e && e.stack || e); process.exit(1); });
