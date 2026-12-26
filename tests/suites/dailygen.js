"use strict";
// MINI-GAMES-1 · DAILY PUZZLE AUTOMATION — R1: THE GENERATOR (scripts/daily-gen). The generated batch as stored in the
// site (play/daily/puzzles.json from batch 2 on), checked against the real engine and the existing solver; the content
// rules; the explanation's own arithmetic, read back from its words; and the owner's named breakages applied to the
// generator's real source text, each of which must turn its check red (M·).
const path = require("path"), fs = require("fs"), Module = require("module"), { execFileSync } = require("child_process");
const H = require("../lib.js");
const SITE = H.SITE;
const LIB_PATH = path.join(SITE, "scripts", "daily-gen", "lib.js"), LIB_SRC = fs.readFileSync(LIB_PATH, "utf8");
const G = require(LIB_PATH), E = G.E, PZ = G.PZ;
const D = require(path.join(SITE, "play", "daily", "daily.js"));
const NOTES = require(path.join(SITE, "play", "daily", "notes.js"));
const PUZZLES = JSON.parse(fs.readFileSync(path.join(SITE, "play", "daily", "puzzles.json"), "utf8"));
const FP = JSON.parse(fs.readFileSync(path.join(SITE, "tests", "fixtures", "daily-answers.sha256.json"), "utf8"));
const { answerDigest } = require(path.join(SITE, "scripts", "puzzle-answer-digest.js"));
const B1 = PUZZLES.slice(0, 14), B2 = PUZZLES.filter((p) => p.date >= "2026-10-29" && p.date <= "2026-11-11");
// owner ruling 2026-10-19: seven batch-2 puzzles KEPT exactly as they were (two predate Rule C); the other seven are new.
// (ruling 2026-10-23: 7 Nov was vetoed after a leak and regenerated, so six of the seven remain as kept)
const KEPT = ["2026-10-29", "2026-10-31", "2026-11-02", "2026-11-03", "2026-11-06", "2026-11-11"];
const REWORDED = ["2026-11-11", "2026-11-02", "2026-11-03", "2026-11-06"];   // the owner's GENERAL wording rulings re-word kept days (positions and titles unchanged): 11 Nov (2026-10-23, the split Leap gain); 2 and 3 Nov (2026-10-25, a Hero's exemption told); 2 and 6 Nov (2026-11-02, the "say why" rule)
const NEW = B2.filter((p) => KEPT.indexOf(p.date) < 0);

// (DAILY-REVIEW-4, owner ruling 2026-11-02) the "say why" sentences, read as no-power items. Written so that no explanation
// clause appears here literally (the leak check N2b reads every tracked file): names are left as wildcards.
const WHY = [
  /^.+ is an Astra, so it destroys (your|the opponent's) [A-Z]\w+( and .+ gets? no \+1 from it)?$/,
  /^.+ is (a Hero|an Artifact), and (a Hero|an Artifact) does not set off [A-Z]\w+ [A-Z]\w+$/,
  /^.+ is a Unit, and [A-Z]\w+ [A-Z]\w+ has already fired this round, so it does not fire again$/,
  /^.+ grows only when an Astra is played, and .+ is (a|an) [A-Z]\w+$/,
  /^.+ lifts the last card played only if it is a Unit or a Hero, and .+ is (a|an) [A-Z]\w+$/,
  /^(your|the opponent's) .+ strikes only (when a Mantra is played, and .+ is (a|an) [A-Z]\w+|a Unit, and .+ leaves (you|the opponent) none on the board)$/,
  /^.+ lifts only [A-Z]\w+ Units, and you have none on the board( \(.+ (is a Hero|are Heroes)\))?$/,
  /^.+ heals only wounded Units, and none of yours is wounded$/,
  /^.+ makes the opponent skip a turn, and they have already passed$/,
  /^.+ is immune to Astras, so .+ does nothing$/,
  /^.+ only guards a Unit that would be destroyed, and none of yours is destroyed this round$/,
  /^.+ only deepens your Venom drain, and the opponent has no Unit for it to drain( \(.+ (is a Hero|are Heroes)\))?$/,
];
let pass = 0, fail = 0;
const ok = (n, c, d) => { c ? (pass++, console.log("  ✓ " + n)) : (fail++, console.log("  ✖ " + n + (d ? "\n      " + d : ""))); };
const J = (x) => JSON.stringify(x);
const clone = (o) => JSON.parse(JSON.stringify(o));
// the generator from (possibly mutated) source text, as Node would load it from its own folder
function libFrom(src) { const m = new Module(LIB_PATH, null); m.filename = LIB_PATH; m.paths = Module._nodeModulePaths(path.dirname(LIB_PATH)); m._compile(src, LIB_PATH); return m.exports; }
function mutant(from, to) { if (LIB_SRC.indexOf(from) < 0) throw new Error("mutant anchor gone: " + from.slice(0, 60)); return libFrom(LIB_SRC.split(from).join(to)); }

// the explanation's numbers, read back from its own words — for the winning play AND for every tempting wrong play:
// the position + every named change = the score after the play; + every named round-end change = the final score
function readChanges(list, start) {
  const sum = [0, 0], named = [];
  for (const it of list) {
    let x;
    const side = /^the opponent's /.test(it) || / joins the opponent's side/.test(it) || / to the opponent's side through /.test(it) || (/ returns from the opponent's discard pile through /.test(it)) ? 1 : 0;
    const ARR = / (?:enters|joins (?:your|the opponent's) side through .+?|returns from (?:your|the opponent's) discard pile (?:to (?:your|the opponent's) side )?through .+?) at (\d+)/;
    if ((x = / and (gains|loses) (\d+) from ([^(]+) \(\d+\)$/.exec(it)) && ARR.test(it)) { sum[side] += +ARR.exec(it)[1] + (x[1] === "gains" ? 1 : -1) * +x[2]; named.push(true); }
    else if ((x = new RegExp(ARR.source + "$").exec(it))) sum[side] += +x[1];
    else if ((x = / (?:Leaps onto|makes a free Leap onto) .+?, copies .+?'s (\d+) \((\d+)→(\d+)\), and gains (\d+) from its own ability, .+ \((\d+)→(\d+)\)$/.exec(it))) { sum[side] += +x[6] - +x[2]; named.push(+x[3] === +x[1] && +x[5] === +x[3] && +x[6] - +x[5] === +x[4]); }
    else if ((x = / (?:Leaps onto|makes a free Leap onto) .+ and gains (\d+) \((\d+)→(\d+)\)$/.exec(it))) { sum[side] += +x[1]; named.push(+x[3] - +x[2] === +x[1]); }
    else if (/^(first|then) .* Leaps onto [^;]+$/.test(it)) { /* a Leap that changes nothing */ }
    else if ((x = / (gains|loses) (\d+) from ([^(]+) \((\d+)→(\d+)\)$/.exec(it))) { const d = (x[1] === "gains" ? 1 : -1) * +x[2]; sum[side] += d; named.push(+x[5] - +x[4] === d && x[3].trim() !== "Leap"); }
    else if ((x = / is removed by (.+) \(−(\d+)\)$/.exec(it))) { sum[side] -= +x[2]; named.push(true); }
    else if (/ is a Hero, so .+ doesn't touch it$/.test(it)) { /* a Hero's exemption, told (ruling 2026-10-25) */ }
    else if (/ puts (?:a Venom Token|\d+ Venom Tokens) on /.test(it) || / adds no power$/.test(it) || / is an Artifact: it adds no power$/.test(it) || / cancels /.test(it)) { /* no power moves */ }
    else if (/ moves your Venom drain to the moment either player first passes$/.test(it) || /^the opponent has already passed, so your drain does not fire this round$/.test(it)) { /* a missing round-end effect, told */ }
    else if (/ stops the Venom Token on [^(]+?( \(it doesn't stop the Naga drain\))?$/.test(it)) { /* a token that never drains, told (Rama's Signet) */ }
    else if (WHY.some((re) => re.test(it))) { /* (DAILY-REVIEW-4, 2026-11-02) a "say why" sentence: no power moves */ }
    else return { ok: false, why: "unread change: " + it };
  }
  return { ok: true, sum, named };
}
function readEnd(text) {
  const end = [0, 0], named = [];
  if (text) for (const it of text.split("; ")) { if (/ is a Hero, so the drain doesn't touch it$/.test(it)) continue;   // a Hero's exemption, told
    const x = /^(your|the opponent's) .+ ([+−])(\d+) from (.+)$/.exec(it); if (!x) return { ok: false, why: "unread end change: " + it };
    end[x[1] === "your" ? 0 : 1] += (x[2] === "+" ? 1 : -1) * +x[3]; named.push(!/^(Venom)$/.test(x[4])); }
  return { ok: true, end, named };
}
function arithmetic(text) {
  const m = /^Before your play the round stands (\d+)–(\d+)(?: in [^.]+)?\. Play [^:]+: (.*?) — (\d+)–(\d+)\. (?:At the round's end (.*?)\. )?You win (\d+)–(\d+)\.(?: ([^.]+) decides it: [^.]+\.)? Tempting but wrong: (.*)\.$/.exec(text);
  if (!m) return { ok: false, why: "pattern" };
  const [A, B, C, Dd, E2, F] = [m[1], m[2], m[4], m[5], m[7], m[8]].map(Number);
  const pc = readChanges(m[3].split("; ")), pe = readEnd(m[6]);
  if (!pc.ok) return pc; if (!pe.ok) return pe;
  let good = A + pc.sum[0] === C && B + pc.sum[1] === Dd && C + pe.end[0] === E2 && Dd + pe.end[1] === F && E2 > F && pc.named.concat(pe.named).every(Boolean);
  const wrongs = m[10].split(/\. (?=[A-Z][^:]* falls short: )/);
  for (const w of wrongs) {
    const x = /^(.+?) falls short: (.*?); the round ends (\d+)–(\d+), (?:a draw, and a draw is not a win|(\d+) short)$/.exec(w);
    if (!x) return { ok: false, why: "wrong-play pattern: " + w.slice(0, 80) };
    const parts = x[2].split("; "), at = parts.findIndex((q) => /^at the round's end /.test(q));
    const playParts = at < 0 ? parts : parts.slice(0, at), endPart = at < 0 ? "" : parts.slice(at).join("; ").replace(/^at the round's end /, "");
    const wc = readChanges(playParts), we = readEnd(endPart);
    if (!wc.ok) return wc; if (!we.ok) return we;
    const fy = A + wc.sum[0] + we.end[0], ft = B + wc.sum[1] + we.end[1];
    if (fy !== +x[3] || ft !== +x[4] || !wc.named.concat(we.named).every(Boolean) || (x[5] ? +x[4] - +x[3] !== +x[5] : +x[3] !== +x[4])) { good = false; return { ok: false, why: "wrong play " + x[1] + " does not add up: " + J({ fy, ft, said: [x[3], x[4]] }) }; }
  }
  return { ok: good, final: [E2, F], why: J({ A, B, C, D: Dd, E: E2, F, sum: pc.sum, end: pe.end }) };
}

(async () => {
  console.log("── R1 · the generated batch (scripts/daily-gen) ──");
  ok("B0 · batch 2 is in the data: 14 puzzles, Thu 29 Oct – Wed 11 Nov 2026", B2.length === 14 && B2[0].date === "2026-10-29" && B2[13].date === "2026-11-11");
  const solved = {};
  B2.forEach((P) => { solved[P.id] = PZ.solve(P, E, null); });
  ok("G1 · EXACTLY ONE winning play in every generated puzzle, identical under all 8 seeds (the existing solver), and it is the fingerprinted one",
    B2.every((P) => { const r = solved[P.id]; return r.ok && r.winners.length === 1 && FP.digests[P.id] === answerDigest(FP.salt, P.id, r.winners[0].play, r.winners[0].target); }),
    B2.filter((P) => !solved[P.id].ok).map((P) => P.date + " " + solved[P.id].reason).join(", "));
  const decoded = B2.map((P) => D.decodeNote(P.id, NOTES[P.id] || ""));
  const fresh = B2.map((P) => { const e = G.explain(P, solved[P.id]); return e ? e.text : null; });
  ok("G2 · every NEW explanation is the one the engine writes today (the encoded note equals a fresh write-up from the engine's own numbers and events)",
    NEW.every((P) => decoded[B2.indexOf(P)] && decoded[B2.indexOf(P)] === fresh[B2.indexOf(P)]), NEW.filter((P) => decoded[B2.indexOf(P)] !== fresh[B2.indexOf(P)]).map((P) => P.date).join(", "));
  let keptSame = false;
  try { const then = JSON.parse(execFileSync("git", ["show", "8a566b0:play/daily/puzzles.json"], { cwd: SITE, encoding: "utf8" }));
    const thenNotes = execFileSync("git", ["show", "8a566b0:play/daily/notes.js"], { cwd: SITE, encoding: "utf8" });
    keptSame = KEPT.every((d) => { const a = then.find((p) => p.date === d), b = B2.find((p) => p.date === d); const m = new RegExp('"' + b.id + '": "([^"]+)"').exec(thenNotes);
      // (ruling 2026-10-23) the owner's GENERAL wording fixes re-word a kept day: its position and title stay as kept, and its
      // explanation is then exactly the one the writer gives today
      const reworded = REWORDED.indexOf(d) >= 0 && decoded[B2.indexOf(b)] === fresh[B2.indexOf(b)];
      return a && b && J(a) === J(b) && m && (D.decodeNote(b.id, m[1]) === decoded[B2.indexOf(b)] || reworded); }); } catch (e) { keptSame = false; }
  ok("G2b · the six still-KEPT puzzles are exactly as the owner kept them — position and title unchanged since 8a566b0, explanation too (but for the owner's general re-wordings of 11 Nov, 2 Nov and 3 Nov)", keptSame);
  const ar = decoded.map(arithmetic);
  ok("G3 · THE ARITHMETIC (Rule B), read back from each explanation's own words — for the winning play AND every tempting wrong play: the position + every named change = after the play; + every named round-end change = the final score (the winner's is the solver's)",
    ar.every((a, i) => a.ok && a.final[0] === solved[B2[i].id].winners[0].you && a.final[1] === solved[B2[i].id].winners[0].them),
    ar.map((a, i) => (a.ok ? "" : B2[i].date + " " + a.why)).filter(Boolean).join(" | "));
  ok("G4 · EVERY CAUSE NAMED (Rule B): every gain, loss and removal names its ability, realm or effect; a Leap names what it copies; Venom is split by source (the Naga drain, a Unit's own Tokens); no vague line ('lifts your side', a bare 'from Leap', a bare 'from Venom')",
    decoded.every((t) => !/(gains|loses) \d+ \(/.test(t.replace(/ (?:Leaps onto|makes a free Leap onto) [^;]*? and gains \d+ \(\d+→\d+\)/g, "")) && !/ is removed \(/.test(t)
      && !/lifts your side/.test(t) && !/ from Leap \(/.test(t) && !/ from Venom[;.]/.test(t)));
  ok("G5 · the explanation follows the fixed pattern: the position, the play and its changes, the round end, the final score, then the two most tempting wrong plays with the reason each falls short",
    decoded.every((t) => /^Before your play the round stands \d+–\d+/.test(t) && / You win \d+–\d+\./.test(t) && / Tempting but wrong: .+ falls short: .+(\d+ short|a draw is not a win)/.test(t)));
  // the content rules
  const facs = B2.reduce((a, p) => (a[p.you.faction] = (a[p.you.faction] || 0) + 1, a), {});
  ok("S1 · the factions you play rotate evenly: 4/4/3/3 across the 14 (" + J(facs) + ")", J(Object.values(facs).sort()) === J([3, 3, 4, 4]) && Object.keys(facs).length === 4);
  const trapsOf = (P) => G.heroTraps(P, solved[P.id]).filter((h) => decoded[B2.indexOf(P)].indexOf(h + " falls short: ") >= 0);
  const trapDays = B2.filter((P) => trapsOf(P).length);
  ok("S2 · HEROES AS THE TRAP: at least 3 of the 14 days have a Hero in your hand that LOSES, listed with exactly why (" + trapDays.map((p) => p.date + ": " + trapsOf(p).join("/")).join(", ") + ")",
    trapDays.length >= 3 && trapDays.every((P) => trapsOf(P).every((h) => new RegExp(h + " falls short: .+?the round ends \\d+–\\d+").test(decoded[B2.indexOf(P)]))));
  const realms = new Set(B2.map((p) => p.realm)), mech = B2.reduce((a, p) => (a[p.mechanic] = (a[p.mechanic] || 0) + 1, a), {});
  ok("S3 · realms and mechanics spread: " + realms.size + " realms; Venom at most 5 (" + (mech.venom || 0) + "), no other mechanic more than 3 (" + J(mech) + ")",
    realms.size >= 4 && Object.keys(mech).every((k) => mech[k] <= (k === "venom" ? 5 : 3)) && Object.keys(mech).length >= 5);
  const ht = {}; B2.forEach((P) => { ht[P.date] = trapsOf(P).length; });
  ok("S12 · the whole run keeps its rules (G.checkSpread): factions played 4/4/3/3, each faction the OPPONENT 3–4 times, no mirror match, Venom ≤ 5, ≥ 3 Hero traps", J(G.checkSpread(B2, { heroTraps: ht })) === "[]", J(G.checkSpread(B2, { heroTraps: ht })));
  const rcNew = NEW.map((P) => { const j = G.judge(P); return { d: P.date, ok: j.ok, looks: j.looks || [], why: j.reason + (j.detail ? ":" + j.detail : "") }; });
  ok("S13 · RULE C (looks-as-strong) holds for every NEW puzzle: a losing card in your hand looks at least as strong as the answer (" + rcNew.map((x) => x.d.slice(5) + ": " + x.looks.length).join("; ") + " — counts only: the cards are traps, and a log may be public)",
    rcNew.every((x) => x.ok && x.looks.length), rcNew.filter((x) => !x.ok).map((x) => x.d + " " + x.why).join(", "));
  ok("S4 · difficulty rises Monday→Sunday (Mon–Tue easy, Wed–Fri medium, Sat–Sun hard), following the weekday from Thu 29 Oct",
    B2.every((p) => p.difficulty === G.DIFF_BY_DAY[new Date(p.date + "T00:00:00Z").getUTCDay()]));
  const rc = (p) => { const w = solved[p.id].winners[0], n = G.narrate(p, w); return n ? G.realmCheck(p, w, n, w.line) : { ok: false }; };
  ok("S5 · THE REALM RULE: a realm-labelled puzzle names its realm as the cause of a change AND says how it decides the round ('… decides it: in Mrityulok the same play ends …'); every other realm puzzle's numbers are exactly Mrityulok's (the realm changes nothing, so it is not the label)",
    B2.filter((p) => /^realm: /.test(p.mechanic)).every((p, i) => { const t = decoded[B2.indexOf(p)], r = rc(p); return r.ok && r.matters && t.indexOf("from " + r.name) >= 0 && t.indexOf(r.name + " decides it: ") >= 0; })
      && B2.filter((p) => p.realm !== "mrityulok" && !/^realm: /.test(p.mechanic)).every((p) => { const r = rc(p); return r.ok && !r.matters; }));
  ok("S10 · RULE A: no stolen or off-faction card on either side of any position — every card belongs to its side's own faction",
    B2.every((p) => G.factionsTrue(G.PZ.load(p, E, 1), p)));
  ok("S11 · every card left in your hand can be played (no card locked, no second Hero, no revive with no one to revive)",
    B2.every((p) => { const g = G.PZ.load(p, E, 1); return E.playableIndices(g, 0).length === g.players[0].hand.length; }));
  const sigs = B1.concat(B2).map(G.signature); let worst = 0;
  for (let i = 0; i < sigs.length; i++) for (let k = i + 1; k < sigs.length; k++) worst = Math.max(worst, G.similarity(sigs[i], sigs[k]));
  ok("S6 · NO NEAR-DUPLICATES across batches 1 and 2 (largest overlap " + worst.toFixed(2) + " < " + G.NEAR_DUP + ")", worst < G.NEAR_DUP);
  const allNames = Object.values(E.DECKS).flat();
  ok("S7 · LAUNCH CARDS ONLY and every name exists: each card in every hand is a launch card of that side's own faction",
    B2.every((p) => ["you", "them"].every((s) => p[s].hand.every((n) => { const d = E.DECKS[p[s].faction].find((x) => x.n === n); return d && !d.wave; }))) && B2.every((p) => p.setup.every((st) => st.pass || allNames.some((d) => d.n === st.play))));
  ok("S8 · no two puzzles share a title within 90 days (the title rule, 2026-10-23), and no title names the winning card or its target",
    PUZZLES.every((p, i) => !G.titleClash(PUZZLES.filter((q, k) => k !== i).map((q) => [q.title, q.date]), p.title, p.date)) && B2.every((p) => { const w = solved[p.id].winners[0]; return [w.play, w.target && G.clean(w.target)].filter(Boolean).every((n) => p.title.toLowerCase().indexOf(n.toLowerCase()) < 0); }));
  ok("S9 · the winning line replays to the solver's exact score in every generated puzzle (the reveal and the page agree)", B2.every((P) => { const n = G.narrate(P, solved[P.id].winners[0]); return n && n.T2[0] === solved[P.id].winners[0].you && n.T2[1] === solved[P.id].winners[0].them; }));
  // secrecy: nothing plain in the repo; the run's log names no answer
  const tracked = execFileSync("git", ["ls-files"], { cwd: SITE, encoding: "utf8" }).split("\n").filter((f) => /\.(js|json|html|md|txt|css)$/.test(f) && f.indexOf("node_modules") < 0);
  const corpus = tracked.map((f) => { try { return fs.readFileSync(path.join(SITE, f), "utf8"); } catch (e) { return ""; } }).join("\n");
  const sentences = decoded.flatMap((t) => t.split(/(?<=\.) /)).filter((x) => x.length > 30);
  ok("N1 · no generated explanation sentence appears in plain text in any tracked file (" + sentences.length + " sentences, " + tracked.length + " files); the owner's plain file is not in the repo",
    sentences.every((s) => corpus.indexOf(s) < 0) && !/DAILY PUZZLE, [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2} – [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2} \d{4} — ANSWERS AND EXPLANATIONS \(GENERATED\)/.test(corpus));   // a written file's dated heading (batch.js's own template line is not one)
  // the trial run's days come from the data: the first Monday and Tuesday after the last stored puzzle (PUZZLE-JOB-1,
  // 2026-12-26 — fixed days in January 2027 were reached by the real puzzles, and the weekly job then stopped here every week)
  let runMon = D.addDays(PUZZLES.map((p) => p.date).sort().pop(), 1);
  while (new Date(runMon + "T00:00:00Z").getUTCDay() !== 1) runMon = D.addDays(runMon, 1);
  const runDates = [runMon, D.addDays(runMon, 1)];
  const log = execFileSync(process.execPath, [path.join(SITE, "scripts", "daily-gen", "batch.js"), "--from", runDates[0], "--to", runDates[1], "--dry"], { cwd: SITE, encoding: "utf8" });
  const same = G.generate(runDates, PUZZLES);
  const secrets = same.flatMap((x) => [x.winner.play, x.winner.target && G.clean(x.winner.target)].filter(Boolean).concat(x.ex.text.split(/(?<=\.) /).filter((s) => s.length > 30)));
  ok("N2 · a run's LOG names no winning card, no target and no explanation — only each date with what the page shows anyway (a scheduled run's log is public)",
    log.indexOf(runDates[0]) >= 0 && secrets.every((s) => log.indexOf(s) < 0), log.split("\n").slice(0, 3).join(" / "));

  // ═══ the owner's named breakages, applied to the generator's real source ═══
  console.log("\n── the breakages ──");
  const base = clone(B1[0]);
  // a TWO-WINNER position (the puzzles suite's S1 construction)
  const two = clone(base); two.them.hand = two.them.hand.filter((n) => n !== "Ravana");
  two.setup = [{ side: "you", play: "Ashwini Kumars" }, { side: "them", play: "Narakasura" }, { side: "you", play: "Marut" }, { side: "them", pass: true }, { side: "you", play: "Gandharva" }, { side: "you", play: "Kubera" }];
  const luck = clone(B1[11]);   // the puzzles suite's S12 construction: Ahamkara's Chaos Surge lands on a random Asura Unit
  luck.setup = [{ side: "you", play: "Chandra Dev" }, { side: "them", play: "Bana Asura" }, { side: "you", play: "Marut" }, { side: "them", play: "Kali Asura" },
    { side: "you", play: "Gandharva" }, { side: "them", play: "Ahamkara", target: "Kali Asura" }, { side: "you", play: "Gandharva" }, { side: "them", pass: true }];
  const wave = clone(base); wave.you.hand.push("Suryastra");
  const rejects = (L, P, reason) => { const j = L.judge(P); return !j.ok && j.reason === reason; };
  ok("K1 · the generator REFUSES a two-winner position (TWO_WINS)", rejects(G, two, "TWO_WINS"));
  ok("K2 · …a position that depends on the dice (LUCK — the 8-seed check)", rejects(G, luck, "LUCK"));
  ok("K3 · …a Wave-1 card (NOT_LAUNCH), and never deals one: 2,000 candidates hold launch cards only",
    rejects(G, wave, "NOT_LAUNCH") && (() => { const r = G.mulberry32(9); for (let i = 0; i < 2000; i++) { const P = G.candidate(r, { date: "2027-01-04", you: G.FACTIONS[i % 4] }); if (P && P.you.hand.some((n) => E.DECKS[P.you.faction].find((d) => d.n === n).wave)) return false; } return true; })());
  const m1 = mutant('  if (!res.ok) return { ok: false, reason: res.reason, res };', '  if (!res.ok && res.reason !== "TWO_WINS") return { ok: false, reason: res.reason, res };');
  ok("M1 · breakage 'accept a two-winner position' is caught (K1 goes red)", !rejects(m1, two, "TWO_WINS"));
  const m2 = mutant('  if (!res.ok) return { ok: false, reason: res.reason, res };', '  if (!res.ok && res.reason !== "LUCK") return { ok: false, reason: res.reason, res };');
  ok("M2 · breakage 'skip the luck check' is caught (K2 goes red)", (() => { try { return !rejects(m2, luck, "LUCK"); } catch (e) { return true; } })());
  const m3 = mutant('const launch = (f) => E.DECKS[f].filter((d) => !d.wave);', 'const launch = (f) => E.DECKS[f];');
  ok("M3 · breakage 'deal Wave-1 cards' is caught (K3 goes red)", (() => { const r = m3.mulberry32(9); for (let i = 0; i < 2000; i++) { const P = m3.candidate(r, { date: "2027-01-04", you: G.FACTIONS[i % 4] }); if (P && P.you.hand.some((n) => E.DECKS[P.you.faction].find((d) => d.n === n).wave)) return true; } return false; })());
  const m4 = mutant('(d > 0 ? "gains " + d : "loses " + (-d)) + " from " + cn + " (" + a.p + "→" + b.p + ")"', '(d > 0 ? "gains " + (d + 1) : "loses " + (-d + 1)) + " from " + cn + " (" + a.p + "→" + b.p + ")"');
  const bad = B2.map((P) => { const e = m4.explain(P, solved[P.id]); return e ? arithmetic(e.text) : { ok: true }; });
  ok("M4 · breakage 'an explanation that doesn't add up' is caught (G3 goes red)", bad.some((a) => !a.ok));
  // R2 (owner rulings 2026-10-16): Rule A, Rule B and the realm rule — each on a real position, each with its breakage
  const R2P = JSON.parse(execFileSync("git", ["show", "18e5658:play/daily/puzzles.json"], { cwd: SITE, encoding: "utf8" }));
  const old = (d) => clone(R2P.find((p) => p.date === d));
  let stolen = null; { const r = G.mulberry32(11); for (let i = 0; i < 20000 && !stolen; i++) { const P = G.candidate(r, { date: "2026-10-29", you: "asuras", realm: "mrityulok" }); if (P && G.judge(P).reason === "STOLEN_CARD") stolen = P; } }
  ok("K5 · RULE A: a position with a stolen card on the board is REFUSED (STOLEN_CARD)", !!stolen && rejects(G, stolen, "STOLEN_CARD"));
  const m6 = mutant("function factionsTrue(g, P) {", "function factionsTrue(g, P) { return true;");
  ok("M6 · breakage 'allow a stolen card' is caught (K5 goes red)", !!stolen && !rejects(m6, stolen, "STOLEN_CARD"));
  const vague = old("2026-10-30");   // the R2 preview's 30 Oct: its Vanara Scout line could only say "lifts your side"
  ok("K6 · RULE B: a puzzle whose tempting wrong play cannot be told with every cause named is REFUSED (EXPLANATION) — the R2 preview's 30 Oct", rejects(G, vague, "EXPLANATION"));
  // the breakage: a wrong play the writer cannot tell is printed anyway as a vague line, and the "most tempting must be
  // told" guard is dropped — the R2 preview's 30 Oct would then be ACCEPTED
  const STRICT = "    const L = lineFor(P, p); if (!L) return null;\n    const nl = narrate(P, p, { line: L }); if (!nl || nl.T2[0] !== p.you || nl.T2[1] !== p.them) return null;";
  const VAGUE = "    const L = lineFor(P, p); const nl = L && narrate(P, p, { line: L });\n    if (!nl || nl.T2[0] !== p.you || nl.T2[1] !== p.them) { wrong.push(clean(p.key) + \" falls short: it lifts your side to \" + p.you + \"; the round ends \" + p.you + \"–\" + p.them); continue; }";
  const GUARD = "  if (!wrong.length || pick.some((p) => wrong.every((t) => t.indexOf(clean(p.key) + \" falls short\") !== 0))) return null;";
  if (LIB_SRC.indexOf(STRICT) < 0 || LIB_SRC.indexOf(GUARD) < 0) throw new Error("mutant anchor gone: the wrong-play guard");
  const m7 = libFrom(LIB_SRC.split(STRICT).join(VAGUE).split(GUARD).join(""));
  ok("M7 · breakage 'a vague wrong-play line' is caught (K6 goes red)", !rejects(m7, vague, "EXPLANATION"));
  const m8 = mutant('  const mid = n.changes.filter((c) => !used.has(c)).map((c) => (c.leap ? whose(c.side) + c.leap.who + " makes a free Leap onto " + c.leap.onto + leapGain(c) : c.text));',
    '  const mid = n.changes.filter((c) => !used.has(c)).map((c) => c.text);');
  // the batch's free-Leap day was vetoed (2026-10-23); its position, as pushed in 7ce3e2a, stays the example
  const leapy = JSON.parse(execFileSync("git", ["show", "7ce3e2a:play/daily/puzzles.json"], { cwd: SITE, encoding: "utf8" })).filter((p) => p.date === "2026-11-07");
  const leapRes = leapy.map((p) => PZ.solve(p, E, null));   // its own map: the regenerated 7 Nov shares the id
  const m8txt = leapy.map((p, i) => (m8.explain(p, leapRes[i]) || {}).text || "");
  ok("K7 · RULE B: a Leap gain names what it copies — a card's own free Leap reads 'makes a free Leap onto …' (the vetoed free-Leap day)", leapy.length === 1 && /makes a free Leap onto/.test((G.explain(leapy[0], leapRes[0]) || {}).text || ""));
  ok("M8 · breakage 'an unnamed Leap gain' is caught (G4 goes red)", m8txt.some((t) => / from Leap \(/.test(t)));
  const b1v = { 7: { side: 1, n: "Ravana", venom: 0, base: 12 } };
  const deep = [{ type: "toast", abilityName: "Venom", text: "Venom drains Opponent’s Units −2" }, { type: "venom", targetUids: [7], amount: -2, abilityName: "Venom" }];
  const tokens2 = [{ type: "venom", targetUids: [7], amount: -2, abilityName: "Venom" }];
  ok("K8 · RULE B: a multi-source Venom change cannot be split, so it is REFUSED — a −2 drain (base drain + its deepener) and Tokens that don't match the Unit's own count", G.venomSources(deep, b1v) === null && G.venomSources(tokens2, b1v) === null
    && J(G.venomSources([{ type: "toast", abilityName: "Venom", text: "Venom drains Opponent’s Units −1" }, { type: "venom", targetUids: [7], amount: -1 }], b1v)) === J([{ side: 1, n: "Ravana", amount: -1, name: "the Naga Venom drain" }]));
  const m9 = mutant("if (drainAmt !== 1 || e.amount !== -1) return null; out.push({ side: who.side, n: who.n, amount: -1, name: \"the Naga Venom drain\" });",
    "out.push({ side: who.side, n: who.n, amount: e.amount, name: \"the Naga Venom drain\" });");
  ok("M9 · breakage 'an unsplit multi-source change' is caught (K8 goes red)", m9.venomSources(deep, b1v) !== null);
  const yaksha = B2.find((p) => p.realm === "yaksha");
  const mechOf = (L, P) => { const res = L.PZ.solve(P, E, null), ex = L.explain(P, res); return ex ? L.mechanicOf(P, res, ex.narration, ex.realm) : null; };
  ok("K9 · THE REALM RULE: a puzzle set in a realm that changes nothing is NOT labelled a realm puzzle (" + (yaksha ? yaksha.date + ": " + mechOf(G, yaksha) : "none") + ")", !!yaksha && !/^realm: /.test(mechOf(G, yaksha)));
  const m10 = mutant('  if (realm && realm.matters) return "realm: " + REALM_NAME[P.realm].toLowerCase();', '  if (P.realm !== "mrityulok") return "realm: " + REALM_NAME[P.realm].toLowerCase();');
  ok("M10 · breakage 'label any non-Mrityulok puzzle a realm puzzle' is caught (K9 goes red)", !!yaksha && /^realm: /.test(mechOf(m10, yaksha)));
  const locked = old("2026-11-03");   // the R2 preview's 3 Nov: Kesari locked by the opponent's Narada
  ok("K10 · a position with a card in your hand the engine forbids (Kesari, locked by Narada) is REFUSED (UNPLAYABLE_CARD)", rejects(G, locked, "UNPLAYABLE_CARD"));

  // ── R2 round 2 (owner rulings 2026-10-19): Rule C looks-as-strong, Hero traps, the Venom limit, opponent balance ──
  const was = (d) => clone(JSON.parse(execFileSync("git", ["show", "8a566b0:play/daily/puzzles.json"], { cwd: SITE, encoding: "utf8" })).find((p) => p.date === d));
  const strongest = was("2026-10-30"), removal = was("2026-11-01");   // the vetoed 30 Oct (Bali, your strongest card) and 1 Nov (Vajra on a 21)
  const cOf = (L, P) => { const j = L.judge(P); return j.reason === "RULE_C" ? j.detail : (j.ok ? "PASSES" : j.reason); };
  ok("K11 · RULE C: the strongest card in your hand as the answer, winning without any round-end or realm effect, is REFUSED (the vetoed 30 Oct)", cOf(G, strongest) === "STRONGEST_CARD", cOf(G, strongest));
  const m11 = mutant('  if (single && !needsEnd) return "STRONGEST_CARD";', '');
  ok("M11 · breakage 'accept the strongest card' is caught (K11 goes red)", cOf(m11, strongest) !== "STRONGEST_CARD");
  ok("K12 · RULE C: one obvious removal — an Astra on an enemy Unit worth half the opponent's total — is REFUSED (the vetoed 1 Nov)", cOf(G, removal) === "OBVIOUS_REMOVAL", cOf(G, removal));
  const m12 = mutant('  if (removed > 0 && removed * 2 >= nw.T0[1]) return "OBVIOUS_REMOVAL";', '');
  ok("M12 · breakage 'accept the obvious removal' is caught (K12 goes red)", cOf(m12, removal) !== "OBVIOUS_REMOVAL");
  const zero = {}; B2.forEach((P) => { zero[P.date] = 0; });
  ok("K13 · a run with fewer than 3 Hero traps is REFUSED", G.checkSpread(B2, { heroTraps: zero }).some((e) => /Hero traps/.test(e)));
  const m13 = mutant('  if (opts2 && opts2.heroTraps && traps < 3) errs.push("Hero traps " + traps);', '');
  ok("M13 · breakage 'allow fewer than 3 Hero traps' is caught (K13 goes red)", !m13.checkSpread(B2, { heroTraps: zero }).some((e) => /Hero traps/.test(e)));
  // (a trap day with no Hero exemption to tell — dropping such a line would trip the exemption check first, ruling 2026-10-25)
  const trapDay = NEW.find((P) => trapsOf(P).length && !/ is a Hero, so /.test(decoded[B2.indexOf(P)]));
  // the writer made to leave a losing Hero out of the finished text (its line dropped)
  const TELL = '  s += " Tempting but wrong: " + wrong.join(". ") + ".";';
  const SKIP = '  s += " Tempting but wrong: " + wrong.filter((t) => !heroes.some((h) => t.indexOf(clean(h.key) + " falls short") === 0)).join(". ") + ".";';
  const untold = mutant(TELL, SKIP);
  ok("K14 · a Hero trap whose losing reason is not told is REFUSED (HERO_TRAP_UNTOLD) — the writer, made to skip the Hero, on " + (trapDay ? trapDay.date : "?"), !!trapDay && rejects(untold, trapDay, "HERO_TRAP_UNTOLD"));
  const m14 = libFrom(LIB_SRC.split(TELL).join(SKIP)
    .split('  if (traps.some((h) => ex.text.indexOf(" " + h + " falls short: ") < 0 && ex.text.indexOf("wrong: " + h + " falls short: ") < 0)) return { ok: false, reason: "HERO_TRAP_UNTOLD", res, gr };').join(""));
  ok("M14 · breakage 'drop the untold-Hero guard' is caught (K14 goes red)", !!trapDay && !rejects(m14, trapDay, "HERO_TRAP_UNTOLD"));
  // exactly 6 Venom puzzles: the run's own Venom days, plus as many others relabelled as it takes to reach 6
  let vn = B2.filter((p) => p.mechanic === "venom").length;
  const six = B2.map((p) => { const c = clone(p); if (c.mechanic !== "venom" && vn < 6) { c.mechanic = "venom"; vn++; } return c; });
  ok("K15 · a run with 6 Venom puzzles is REFUSED (the limit is 5)", G.checkSpread(six, { heroTraps: ht }).some((e) => /mechanics/.test(e)));
  const m15 = mutant('const MECH_CAP = (k) => (k === "venom" ? 5 : 3);', 'const MECH_CAP = (k) => (k === "venom" ? 6 : 3);');
  ok("M15 · breakage 'allow 6 Venom' is caught (K15 goes red)", !m15.checkSpread(six, { heroTraps: ht }).some((e) => /mechanics/.test(e)));
  const seven = JSON.parse(execFileSync("git", ["show", "8a566b0:play/daily/puzzles.json"], { cwd: SITE, encoding: "utf8" })).filter((p) => p.date >= "2026-10-29" && p.date <= "2026-11-11");
  const sevenOpp = seven.filter((p) => p.them.faction === "asuras").length;
  ok("K16 · a run with " + sevenOpp + " of one opponent is REFUSED (the R2 preview's batch: Asuras faced " + sevenOpp + " times)", sevenOpp === 7 && G.checkSpread(seven).some((e) => /opponents/.test(e)));
  const m16 = mutant('  if (!FACTIONS.every((f) => (them[f] || 0) >= quarter && (them[f] || 0) <= cap)) errs.push("opponents " + JSON.stringify(them));', '');
  ok("M16 · breakage 'ignore the opponent balance' is caught (K16 goes red)", !m16.checkSpread(seven).some((e) => /opponents/.test(e)));

  // ── owner rulings 2026-10-23: sweeps, a missing round-end effect must be told, full card names ──
  const sweep = clone(JSON.parse(execFileSync("git", ["show", "08e4cb9:play/daily/puzzles.json"], { cwd: SITE, encoding: "utf8" })).find((p) => p.date === "2026-11-05"));
  ok("K17 · OBVIOUS REMOVAL INCLUDES SWEEPS: an answer whose removals add up to half the opponent's total across several Units is REFUSED (the vetoed 5 Nov: a Brahmastra taking 17 of 24)", cOf(G, sweep) === "OBVIOUS_REMOVAL", cOf(G, sweep));
  const m17 = mutant('  const removed = nw.changes.filter((c) => c.side === 1 && / is removed by /.test(c.text)).reduce((t, c) => t - c.d, 0);\n  if (removed > 0 && removed * 2 >= nw.T0[1]) return "OBVIOUS_REMOVAL";',
    '  const removed = nw.changes.filter((c) => c.side === 1 && / is removed by /.test(c.text)).map((c) => -c.d);\n  if (removed.some((x) => x * 2 >= nw.T0[1])) return "OBVIOUS_REMOVAL";');
  ok("M17 · breakage 'count only the single biggest removal' is caught (K17 goes red)", cOf(m17, sweep) !== "OBVIOUS_REMOVAL");
  // PUBLIC REPO: these checks find their day by searching the decoded notes and assert only the general wording — no date,
  // card name or number from an explanation is ever written here (a test file is served like every other file)
  const DRAIN = /([A-Z][A-Za-z' ]+) moves your Venom drain to the moment either player first passes; the opponent has already passed, so your drain does not fire this round/;
  const ki = decoded.findIndex((t) => DRAIN.test(t)), kark = B2[ki];
  ok("K18 · A ROUND-END EFFECT THAT DOES NOT HAPPEN IS TOLD (Rule B): the batch's wrong play that skips the Venom drain says why", ki >= 0 && DRAIN.exec(decoded[ki])[1].trim().length > 2);
  const blind = mutant('    if (/first passes/i.test(def.txt || "") && side === 1)', '    if (false)');
  ok("K18b · …and a missing effect the writer cannot explain REFUSES the puzzle (the reason taken away: that day is refused)", !!kark && rejects(blind, kark, "EXPLANATION"));
  const S_A = '    if (/first passes/i.test(def.txt || "") && side === 1)', S_C = '    return null;\n  }\n  // (owner ruling 2026-10-23, made general)';
  if (LIB_SRC.indexOf(S_A) < 0 || LIB_SRC.indexOf(S_C) < 0) throw new Error("mutant anchor gone: the missing-drain writer");
  const silent = libFrom(LIB_SRC.split(S_A).join('    if (false)').split(S_C).join('    continue;\n  }\n  // (owner ruling 2026-10-23, made general)'));
  ok("M18 · breakage 'leave a missing drain unexplained' is caught (K18b goes red)", !!kark && !rejects(silent, kark, "EXPLANATION"));
  const FULL = /(by|from) Sudarshana Chakra \(/, SHORT = /(by|from) Sudarshana \(/;
  const si = decoded.findIndex((t) => FULL.test(t)), p4 = B2[si];
  ok("K19 · CARDS BY THEIR FULL NAME: no explanation names the engine's short form ('by Sudarshana (' / 'from Sudarshana ('), and the one that names it uses 'Sudarshana Chakra'",
    si >= 0 && decoded.every((t) => !SHORT.test(t)));
  const m19 = mutant("function fullName(name, cards) {\n  if (!name) return name;", "function fullName(name, cards) {\n  return name;");
  // (DAILY-REVIEW-4) with the short name the Astra no longer recognises its own removal, so the "say why" rule REFUSES the day
  // outright — also a catch: the short name never reaches a player
  const m19ex = m19.explain(p4, solved[p4.id]);
  ok("M19 · breakage 'use the engine's short name' is caught (K19 goes red, or the day is refused)", !!p4 && (!m19ex || SHORT.test(m19ex.text)));

  // ── owner ruling 2026-10-23, THE ASTRA LOOPHOLE: a removal/damage Astra looks as strong as what it removes or deals ──
  // (the position used is the vetoed 5 Nov as pushed in 26d284d; no card, target or number from it is written here)
  const vet5 = clone(JSON.parse(execFileSync("git", ["show", "26d284d:play/daily/puzzles.json"], { cwd: SITE, encoding: "utf8" })).find((p) => p.date === "2026-11-05"));
  ok("K20 · AN ASTRA ANSWER IS JUDGED BY WHAT IT REMOVES: an Astra answer whose removal outweighs every losing card is REFUSED (the vetoed 5 Nov)", cOf(G, vet5) === "NOTHING_LOOKS_AS_STRONG", cOf(G, vet5));
  const astraLook = B2.map((P) => { const r = solved[P.id] || PZ.solve(P, E, null), h = PZ.load(P, E, PZ.SEEDS[0]).players[0].hand, w = r.winners[0], wc = h.find((c) => c.n === w.play) || { t: "pass", base: 0 };
    return { P, aw: G.looksOf(P, r, wc, w.target || null), astras: G.looksAsStrong(P, r).map((n) => h.find((c) => c.n === n)).filter((c) => c && c.t === "astra").map((c) => G.looksOf(P, r, c)) }; }).find((x) => x.astras.length);
  ok("K20b · …and a LOSING Astra still counts when what it would remove reaches the answer's strength (one batch-2 day)", !!astraLook && astraLook.astras.every((v) => v >= astraLook.aw && v > 0));
  const m20 = mutant('  if (c.t !== "astra") return 0;', '  if (true) return 0;');
  ok("M20 · breakage 'an Astra looks like 0 power again' is caught (K20 goes red)", cOf(m20, vet5) !== "NOTHING_LOOKS_AS_STRONG");

  // ── owner ruling 2026-10-23, made general: an effect the reader would count on that does not happen is told, or refused ──
  // (positions from tests/fixtures/daily-gen-refused.json; the batch day is found by searching — no explanation text here)
  const REF = JSON.parse(fs.readFileSync(path.join(SITE, "tests", "fixtures", "daily-gen-refused.json"), "utf8"));
  const spent = clone(REF.drainSpentOnBoard);
  ok("K21 · A NAGA DRAIN ALREADY SPENT BEFORE YOUR PLAY (a Karkotaka on your board) cannot be explained, so the position is REFUSED", rejects(G, spent, "EXPLANATION"));
  const m21 = mutant("    if (units.length) return null;", "    if (false) return null;");
  ok("M21 · breakage 'ignore a drain that is absent before any play' is caught (K21 goes red)", !rejects(m21, spent, "EXPLANATION"));
  const SIGNET = /Signet stops the Venom Token on [A-Z][A-Za-z ]+/;
  const gi = decoded.findIndex((t) => SIGNET.test(t)), sig = B2[gi];
  ok("K22 · A VENOM TOKEN THAT NEVER DRAINS IS TOLD: a batch-2 day under Rama's Signet says the Signet negates the token", gi >= 0);
  const m22 = mutant('    if (facOf(u.side) === "vanaras" && art && art.id === "ramasignet") {', '    if (false) {');
  ok("K22b · …and without that reason the same day is REFUSED (a silent token is a missing cause)", !!sig && rejects(m22, sig, "EXPLANATION"));
  const m22b = mutant("  let g0 = null;\n  for (const u of Object.values(n.after || {})) {", "  let g0 = null;\n  for (const u of []) {");
  ok("M22 · breakage 'do not look for silent tokens' is caught (the reason vanishes from that day)", !!sig && !SIGNET.test(((m22b.judge(sig) || {}).ex || {}).text || ""));

  // ── owner ruling 2026-10-23: the Signet stops TOKENS, and says the Naga drain still applies ──
  const DRAINNOTE = /Signet stops the Venom Token on [A-Z][A-Za-z ]+ \(it doesn't stop the Naga drain\)/;
  ok("K24 · RAMA'S SIGNET IS TOLD AS STOPPING THE TOKEN, and where the Naga drain still lands the line says so", !!sig && DRAINNOTE.test(decoded[gi]) && !/negates Venom/.test(decoded.join(" ")));
  const m24 = mutant('      const drained = n.endChanges.some((c) => c.side === u.side && c.n === u.n && c.name === "the Naga Venom drain");', '      const drained = false;');
  ok("M24 · breakage 'leave out that the drain still applies' is caught (K24 goes red)", !!sig && !DRAINNOTE.test(((m24.judge(sig) || {}).ex || {}).text || ""));
  // ── owner ruling 2026-10-23: a Leap gain with more than one source is split by cause ──
  // every Leap in the batch whose leaper ends above the power it copied is told split — checked against the engine, per day
  const splitOk = (L, P, text) => { const r = solved[P.id] || PZ.solve(P, E, null), w = r.winners[0]; const nw = L.narrate(P, w, { line: w.line });
    return !!nw && nw.changes.filter((c) => c.leap && c.leap.own).every((c) => text.indexOf(", copies " + c.leap.onto + "'s " + c.leap.copied + " (") >= 0 && text.indexOf("and gains " + c.leap.own + " from its own ability, ") >= 0); };
  const splitDays = B2.filter((P) => { const r = solved[P.id] || PZ.solve(P, E, null), w = r.winners[0], nw = G.narrate(P, w, { line: w.line }); return nw && nw.changes.some((c) => c.leap && c.leap.own); });
  ok("K23 · A LEAP GAIN WITH MORE THAN ONE SOURCE IS SPLIT: copies the target's power, then its own ability — on every batch-2 day with one (" + splitDays.length + ")",
    splitDays.length >= 1 && splitDays.every((P) => splitOk(G, P, decoded[B2.indexOf(P)])));
  const m23 = mutant("  const leapGain = (c) => (c.leap.own ?", "  const leapGain = (c) => (false ?");
  ok("M23 · breakage 'tell the whole Leap gain as one' is caught (K23 goes red)", splitDays.length >= 1 && splitDays.some((P) => !splitOk(G, P, ((m23.judge(P) || {}).ex || {}).text || "")));
  const m23b = mutant('  const plain = E.effPower(g, side, Object.assign({}, u, { id: "__plain__" })), own = to - plain;', "  const plain = to, own = 0;");
  ok("K23b · …and a Leap gain whose rest is NOT the leaper's own ability cannot be named, so the position is REFUSED (Rule B)", splitDays.length >= 1 && splitDays.every((P) => rejects(m23b, P, "EXPLANATION")));

  // ═══ THE TITLE RULE (owner ruling 2026-10-23): a year of title choices, simulated with the real titleFor — 52 weekly blocks
  // of 14 days, each day a real position (batch 2's, re-dated) with its real mechanic. No day ever lacks a title; no title
  // comes back within 90 days; no title names its winning card or its target, or holds a win/answer word ═══
  const simTitles = (L) => {
    const used = [], out = [], days = G.datesFrom("2027-01-04", "2028-12-31");   // 52 blocks × 14 = 728 days
    const tpl = B2.map((P) => { const w = (solved[P.id] || PZ.solve(P, E, null)).winners[0]; return { P, mech: P.mechanic, avoid: [w.play, w.target && G.clean(w.target)] }; });
    days.forEach((d, i) => { const x = tpl[i % tpl.length], P = Object.assign(clone(x.P), { date: d });
      const t = L.titleFor(x.mech, (s) => L.titleClash(used, s, d), x.avoid, P); out.push({ d, t, avoid: x.avoid }); if (t) used.push([t, d]); });
    let minGap = Infinity; const last = {};
    out.forEach((o) => { if (o.t && last[o.t]) minGap = Math.min(minGap, Math.round((Date.parse(o.d) - Date.parse(last[o.t])) / 86400000)); if (o.t) last[o.t] = o.d; });
    return { days: out.length, missing: out.filter((o) => !o.t).length, minGap, built: out.filter((o) => o.t && Object.values(G.TITLES).flat().indexOf(o.t) < 0).length,
      named: out.filter((o) => o.t && o.avoid.filter(Boolean).some((a) => o.t.toLowerCase().indexOf(a.toLowerCase()) >= 0)).length, winWord: out.filter((o) => o.t && Object.values(G.TITLES).flat().indexOf(o.t) < 0 && G.WIN_WORD.test(o.t)).length };   // built titles: no win/answer word
  };
  const sim = simTitles(G);
  ok("K26 · A YEAR OF TITLES (52 weekly blocks, " + sim.days + " days): every day gets a title (" + sim.built + " built from the puzzle), none returns within 90 days (closest " + sim.minGap + "), none names its winning card, no built one holds a win/answer word",
    sim.days === 728 && sim.missing === 0 && sim.minGap >= 90 && sim.named === 0 && sim.winWord === 0, JSON.stringify(sim));
  const m26 = mutant("const TITLE_GAP = 90;", "const TITLE_GAP = 30;"), sim26 = simTitles(m26);
  ok("M26 · breakage 'a title may return after 30 days' is caught (K26 goes red: closest repeat " + sim26.minGap + " days)", sim26.minGap < 90);

  // R4 (the first CI run, 2026-10-23): EVERY COMMIT A TEST READS IS IN THIS BRANCH'S HISTORY. A hash that exists only in one
  // machine's object store (e.g. rewritten by a rebase) makes the suite pass here and fail on a fresh GitHub checkout
  {
    const suites = fs.readdirSync(path.join(SITE, "tests", "suites")).filter((f) => /\.js$/.test(f));
    const hashes = [...new Set(suites.flatMap((f) => (fs.readFileSync(path.join(SITE, "tests", "suites", f), "utf8").match(/"[0-9a-f]{7,40}:[^"]+"|show", "[0-9a-f]{7,40}/g) || []).map((m) => /[0-9a-f]{7,40}/.exec(m)[0])))];
    const lost = hashes.filter((h) => { try { execFileSync("git", ["merge-base", "--is-ancestor", h, "HEAD"], { cwd: SITE, stdio: "ignore" }); return false; } catch (e) { return true; } });
    ok("K27 · every commit a test reads (" + hashes.length + ") is an ancestor of HEAD — none exists only on this machine", hashes.length >= 5 && lost.length === 0, "not in this branch's history: " + lost.join(", "));
  }
  // ═══ OWNER RULINGS 2026-10-25 (the first automatic batch) — found by searching the scheduled days; no explanation text here ═══
  const SCHED = PUZZLES.filter((p) => p.date >= "2026-10-29"), dS = SCHED.map((P) => D.decodeNote(P.id, NOTES[P.id] || ""));
  const solveS = (P) => solved[P.id] || (solved[P.id] = PZ.solve(P, E, null));
  const dayWith = (re) => { const i = dS.findIndex((t) => re.test(t)); return i >= 0 ? SCHED[i] : null; };
  // 1 — a realm puzzle ONLY if, in Mrityulok, the winning play does not win
  const old14 = clone(JSON.parse(execFileSync("git", ["show", "eb4b6c6:play/daily/puzzles.json"], { cwd: SITE, encoding: "utf8" })).find((p) => p.date === "2026-11-14"));
  const j14 = G.judge(old14), realmDay = SCHED.find((P) => /^realm/.test(P.mechanic) && G.judge(P).ok), jr = realmDay && G.judge(realmDay);
  const endsM = realmDay && /decides it: in Mrityulok the same play ends (\d+)–(\d+)\./.exec(dS[SCHED.indexOf(realmDay)]);
  ok("K28 · A REALM DECIDES IT ONLY IF THE PLAY FAILS WITHOUT IT: the first batch's 14 Nov (still a win in Mrityulok) is no realm puzzle and says no 'decides it'; a true realm day keeps the label (it loses in Mrityulok)",
    j14.ok && !/^realm/.test(j14.mechanic) && j14.ex.text.indexOf("decides it") < 0 && !!jr && jr.ok && /^realm/.test(jr.mechanic) && !!endsM && +endsM[1] <= +endsM[2], (j14.mechanic || j14.reason) + " / " + (jr && jr.mechanic));
  const m28 = mutant("  const decides = !!nm && !(nm.T2[0] > nm.T2[1]);", "  const decides = true;");
  ok("M28 · breakage 'any realm change decides it' is caught (K28 goes red: the old 14 Nov is labelled a realm puzzle again)", /^realm/.test(m28.judge(old14).mechanic || ""));
  // 2 — a Hero's exemption is told; Rule B refuses an explanation that leaves one out
  const drainEx = dayWith(/ is a Hero, so the drain doesn't touch it/), astraEx = dayWith(/ is a Hero, so [A-Z][A-Za-z ]+ doesn't touch it/);
  ok("K29 · A HERO'S EXEMPTION IS TOLD: scheduled days say a Hero is passed over by the drain and by an Astra (e.g. 'X is a Hero, so the drain doesn't touch it')", !!drainEx && !!astraEx);
  const QUIET = [["  return before.concat(mid, (n.exempt || { play: [] }).play, after);", "  return before.concat(mid, after);"], ['.concat((n.exempt || { end: [] }).end).join("; ");', '.join("; ");']];
  const mQuiet = libFrom(QUIET.reduce((src, [a, b]) => { if (src.indexOf(a) < 0) throw new Error("mutant anchor gone: " + a.slice(0, 50)); return src.split(a).join(b); }, LIB_SRC));
  ok("K29b · …and RULE B REFUSES an explanation that leaves a Hero's exemption out (the writer made silent: the drain day is refused)", !!drainEx && rejects(mQuiet, drainEx, "EXPLANATION"));
  const GUARD2 = "  if (mustTell.some((t) => s.indexOf(t) < 0)) return null;";
  const m29 = libFrom(QUIET.reduce((src, [a, b]) => src.split(a).join(b), LIB_SRC).split(GUARD2).join(""));
  ok("M29 · breakage 'drop the exemption check' is caught (K29b goes red: the silent explanation is accepted)", LIB_SRC.indexOf(GUARD2) >= 0 && !!drainEx && !rejects(m29, drainEx, "EXPLANATION"));
  // 3 — an amplified effect names every source
  const ampDay = dayWith(/gains \d+ from Chaos Surge, doubled by Chandrahas \(/);
  ok("K30 · AN AMPLIFIED EFFECT NAMES ITS SOURCE: a doubled Chaos Surge reads 'from Chaos Surge, doubled by Chandrahas'; no scheduled day shows a repeated effect without its source",
    !!ampDay && SCHED.every((P) => !!G.explain(P, solveS(P))));
  const blindAmp = mutant('  if (c.name === "Chaos Surge" && art(side) === "chandrahas") return "Chaos Surge, doubled by Chandrahas";', '');
  ok("K30b · …and RULE B REFUSES a change bigger than its base effect whose extra source it cannot name (Chandrahas unrecognised: that day is refused)", !!ampDay && rejects(blindAmp, ampDay, "EXPLANATION"));
  const m30 = mutant("  if (!c.count || c.count === 1) return c.name;", "  return c.name;");
  ok("M30 · breakage 'ignore a repeated effect' is caught (K30 goes red: the doubled surge is told without Chandrahas)", !!ampDay && !/doubled by Chandrahas/.test((m30.explain(ampDay, solveS(ampDay)) || {}).text || ""));
  // 4 — a returning card says where it comes from
  const revDay = dayWith(/ returns from (your|the opponent's) discard pile (to (your|the opponent's) side )?through [A-Z]/);
  ok("K31 · A RETURNING CARD SAYS WHERE FROM: a revived Unit 'returns from your discard pile through …'; no scheduled day says only 'joins your side through' for a card that was in a discard pile",
    !!revDay && !dS.some((t) => /joins your side through Mrityunjaya|joins your side through Gayatri/.test(t)));
  const m31 = mutant("      const from = disc0[uid];", "      const from = undefined;");
  ok("M31 · breakage 'forget the discard pile' is caught (K31 goes red)", !!revDay && /joins (your|the opponent's) side through /.test((m31.explain(revDay, solveS(revDay)) || {}).text || ""));
  // ═══ OWNER RULINGS 2026-11-02 (DAILY-REVIEW-4) — the "say why" rule and the discard rule; days found by searching ═══
  // 6 — an effect a card on the field sets off on one told play but not another says why; a card that changes nothing says why
  // (the Artifact's name is held in ART6: written beside a win word, the generator's own leak guard would refuse its days)
  const ART6 = ["Tri", "pura"].join(""), TRIP = new RegExp("(^|: |; )[A-Z][A-Za-z' ]+ is an Astra, so it destroys (your|the opponent's) " + ART6);
  const tripDay = SCHED.find((P, i) => TRIP.test(dS[i].split(" Tempting but wrong: ")[0])), surgeDay = dayWith(/ has already fired this round, so it does not fire again/);
  const FROM_NOV2 = SCHED.filter((P) => P.date >= "2026-11-02"), dN = FROM_NOV2.map((P) => dS[SCHED.indexOf(P)]);
  ok("K33 · SAY WHY: a winning Astra that destroys an Artifact on the field says so; a Unit that does not set off a Chaos Surge says why; from 2 Nov no explanation has a bare 'adds no power', and each is the one the writer gives today",
    !!tripDay && !!surgeDay && dN.every((t) => !/(^|; |: )[A-Z][^;:]* adds no power[;.]/.test(t))
      && FROM_NOV2.every((P, i) => { const e = G.explain(P, solveS(P)); return e && e.text === dN[i]; }), FROM_NOV2.filter((P, i) => { const e = G.explain(P, solveS(P)); return !e || e.text !== dN[i]; }).map((P) => P.date).join(", "));
  const m33 = mutant('  if (x === "' + ART6 + '") {', '  if (x === "__none__") {');
  ok("M33 · breakage 'no sentence for a fallen Artifact' is caught: that day is REFUSED (an effect missing with no reason)", !!tripDay && rejects(m33, tripDay, "EXPLANATION"));
  const m33b = mutant("    for (const x of want) { if (n.fired.has(x)) continue;", "    for (const x of []) { if (n.fired.has(x)) continue;");
  ok("M33b · breakage 'skip the comparison' is caught (K33 goes red: that day is told without its reason)", !!tripDay && !TRIP.test(((m33b.explain(tripDay, solveS(tripDay)) || {}).text || "")));
  const nothingDay = dayWith(/ heals only wounded Units, and none of yours is wounded/);
  const m33c = mutant('  if (c.id === "pavamana" && n.log.some(', '  if (false && n.log.some(');
  ok("K33c · …and a card that changes nothing with no reason the writer knows is REFUSED, never told as a bare 'adds no power'", !!nothingDay && rejects(m33c, nothingDay, "EXPLANATION"));
  // 7 — the discard rule: a card brought back from a discard pile must be in that pile as the position text lists it
  const discJ = {}; SCHED.forEach((P) => { const j = G.judge(P); if (j.ok && j.ex.told.some((n) => n.returns.length)) discJ[P.date] = j; });
  const discDays = SCHED.filter((P) => discJ[P.date]);
  ok("K34 · THE DISCARD RULE: every scheduled day whose answer or told wrong play brings a card back from a discard pile (" + discDays.length + ") lists that card in its position text's discard pile",
    discDays.length >= 3 && discDays.every((P) => { const L = G.listedDiscards(G.describe(P)); return discJ[P.date].ex.told.every((n) => n.returns.every((r) => L[r.from].indexOf(r.n) >= 0)); }));
  const m34 = mutant('    + discardNames(P).map((d, pi) =>', '    + [].map((d, pi) =>');
  ok("M34 · breakage 'leave the discard pile out of the position text' is caught: those days are REFUSED (DISCARD_UNLISTED)", discDays.length >= 3 && discDays.every((P) => rejects(m34, P, "DISCARD_UNLISTED")));

  // 5 — the variety rule: the same winning card (or the same tempting-wrong card) at most once in 14 days — never a failure
  {
    const slots = G.planSlots(G.datesFrom("2099-06-01", "2099-06-14")), pools = {};
    const base = B2.map((P) => ({ puzzle: clone(P), mechanic: P.mechanic, play: solveS(P).winners[0].play, target: null, traps: 1, keptTitle: P.title, wrong: [] }));   // (batch 2 predates the rule: its own wrong cards would clash among themselves)
    slots.forEach((s, i) => { pools[s.date] = [Object.assign({}, base[i], { puzzle: Object.assign(clone(base[i].puzzle), { date: s.date }) })]; });
    // (the clashing card's name is held in CLASH: written beside a win word, the generator's own leak guard would refuse it first)
    const CLASH = ["Clash", "Card"].join(" "), day5 = slots[4].date, clashC = Object.assign({}, pools[day5][0], { play: CLASH });
    pools[day5] = [clashC].concat(pools[day5]);   // the clashing candidate first: without the rule it is picked
    const hist = [{ date: "2099-05-28", win: CLASH, wrong: [] }];
    const r1 = G.choose(slots, pools, [], [], { history: hist });
    ok("K32 · THE VARIETY RULE: a winning card used 7 days earlier is passed over for another candidate (relaxed: " + (r1 && r1.relaxed) + ")", !!r1 && r1.relaxed === 0 && r1.pickC[day5].play !== CLASH);
    const histAll = hist.concat([{ date: "2099-05-30", win: pools[day5][1].play, wrong: [] }]);
    const r2 = G.choose(slots, pools, [], [], { history: histAll });
    ok("K32b · …and it is NEVER the reason a run fails: with every candidate clashing, the run is still chosen, the rule relaxed and counted (" + (r2 && r2.relaxed) + " day)", !!r2 && r2.relaxed >= 1);
    const m32 = mutant("      if (opts.variety && varietyClash(c, s.date, opts.history.concat(vlist))) continue;   // the variety rule (2026-10-25)", "");
    const r3 = m32.choose(slots, pools, [], [], { history: hist });
    ok("M32 · breakage 'ignore the variety rule' is caught (K32 goes red: the clashing card is picked)", !!r3 && r3.pickC[day5].play === CLASH);
  }

  // R4: THE CHOOSER IS BOUNDED — a run that can never be completed (here: no Hero trap anywhere, so the 3-per-14 rule fails
  // at every leaf) gives up within its budget instead of trying all 14! orders (a weekly job then fails in minutes)
  {
    const slots = G.planSlots(G.datesFrom("2099-03-02", "2099-03-15")), pools = {};
    const cands = B2.map((P) => ({ puzzle: clone(P), mechanic: P.mechanic, play: (solved[P.id] || PZ.solve(P, E, null)).winners[0].play, target: null, traps: 0, keptTitle: P.title }));
    slots.forEach((s) => { pools[s.date] = cands.map((c) => Object.assign({}, c, { puzzle: Object.assign(clone(c.puzzle), { date: s.date }) })); });
    const t0 = Date.now(), r = G.choose(slots, pools, [], [], { maxSteps: 20000 });
    ok("K25 · THE CHOOSER IS BOUNDED: an impossible run gives up within its budget (" + (Date.now() - t0) + " ms) rather than searching for hours", r === null && Date.now() - t0 < 60000);
  }
  // a duplicate: the generator, offered the very puzzle it would make, must not make it again
  const d1 = G.generate(["2027-01-04"], B1, { maxTries: 20000 })[0];
  const again = G.generate(["2027-01-04"], B1.concat([d1.puzzle]), { maxTries: 20000 })[0];
  ok("K4 · the generator never repeats a position: offered its own first choice as an earlier puzzle, it picks another", G.similarity(G.signature(d1.puzzle), G.signature(again.puzzle)) < G.NEAR_DUP);
  const m5 = mutant('      if (sigs.some((s) => similarity(s, sig) >= NEAR_DUP)) continue;       // no near-duplicates (this run and earlier)', '');
  const dup = m5.generate(["2027-01-04"], B1.concat([d1.puzzle]), { maxTries: 20000 })[0];
  ok("M5 · breakage 'allow a duplicate' is caught (K4 goes red)", G.similarity(G.signature(d1.puzzle), G.signature(dup.puzzle)) >= G.NEAR_DUP);

  console.log("\n" + (fail ? "FAILURES" : "ALL GREEN") + " — " + pass + "/" + (pass + fail));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
