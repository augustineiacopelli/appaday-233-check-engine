// node test.js : reads the code out of index.html and checks it.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const part = id => new RegExp('<script id="' + id + '">\\n([\\s\\S]*?)\\n</script>').exec(html)[1];
const os = require('os'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-'));
['core', 'sim', 'ble', 'codes', 'health', 'util'].forEach(n => fs.writeFileSync(path.join(dir, n + '.js'), part('ce-' + n)));
const load = n => require(path.join(dir, n + '.js'));
global.Health = load('health');
const Health = global.Health, Core = load('core'), Sim = load('sim'), Util = load('util'), CODES = load('codes');
let n = 0, bad = 0;
async function t(name, f) { try { await f(); n++; } catch (e) { bad++; console.log('FAIL ' + name + '\n  ' + e.message.split('\n').slice(0, 5).join('\n  ')); } }
const quick = () => Promise.resolve();
async function scanOf(id) {
  const log = [], s = new Core.Session(Sim.connect(id, { wait: quick, rand: () => .5 }), { log: e => log.push(e) });
  await s.probe(); await s.start(); return { scan: await s.scan(), log };
}
(async () => {
  await t('every note has six fields and a real verdict', () => {
    for (const c in CODES) { const x = CODES[c]; for (const k of ['name', 'verdict', 'why', 'now', 'cost', 'script']) assert(x[k], c + ' ' + k); assert(/^(stop|week|go)$/.test(x.verdict), c); }
  });
  await t('nothing says safe to drive', () => assert(!/safe to drive/i.test(html)));
  await t('misfire notes name the flashing light', () => { for (const c of Object.keys(CODES).filter(c => /^P030/.test(c))) assert(/flash/i.test(CODES[c].now), c); });
  await t('every code a simulated car lists has notes', () => { for (const id in Sim.CARS) for (const k of Util.LISTS) Sim.CARS[id][k].forEach(c => assert(CODES[c], c)); });
  await t('report text with and without VIN, and SIMULATED', async () => {
    const { scan } = await scanOf('converter');
    const r = Util.record(scan, { car: '2016 Honda CR-V', sim: true }); r.flashing = 'no';
    const a = Util.reportText(r, CODES, 'week', false), b = Util.reportText(r, CODES, 'week', true);
    assert(a.startsWith('SIMULATED CAR')); assert(!a.includes(r.vin)); assert(b.includes('VIN: ' + r.vin));
    assert(a.includes('P0420') && a.includes('[Stored, Permanent]') && a.includes('Read with Check Engine'));
  });
  await t('one card per code, worst first', async () => {
    const r = Util.record((await scanOf('misfire')).scan, {});
    const c = Util.cards(r, CODES);
    assert.equal(c.length, 5); assert.deepEqual(c.find(x => x.code === 'P0300').lists, ['stored', 'permanent']);
    const rank = c.map(x => Util.RANK[x.note.verdict]); assert.deepEqual(rank, rank.slice().sort((a, b) => b - a));
  });
  await t('typed codes and unknown code', () => {
    const r = Util.typedRecord(['P1234'], { at: 1, car: '' }); r.flashing = 'no';
    assert.equal(Core.overall(Util.asScan(r), 'no', CODES), 'unknown');
    assert(Util.script(Util.cards(r, CODES)[0], '').startsWith('My car shows code P1234.'));
  });
  await t('unit conversion', () => {
    assert.deepEqual(Util.convert(100, 'C', 'us'), { v: 212, unit: 'F' }); assert.equal(Util.convert(100, 'km/h', 'us').unit, 'mph');
    assert.deepEqual(Util.convert(100, 'C', 'metric'), { v: 100, unit: 'C' }); assert.equal(Util.convert(null, 'C', 'us').v, null);
  });
  await t('log of a full scan never holds the VIN', async () => {
    const { scan, log } = await scanOf('converter');
    const text = Util.logText(log, { at: 0, ua: 'x', reader: 'r' }).replace(/ /g, '');
    const hex = Array.from(scan.vin, c => c.charCodeAt(0).toString(16).toUpperCase()).join('');
    assert(!text.includes(scan.vin)); for (let i = 0; i + 6 <= hex.length; i += 2) assert(!text.includes(hex.slice(i, i + 6)), hex.slice(i, i + 6));
  });
  const check = async (id, running, earlier) => {
    const s = new Core.Session(Sim.connect(id, { wait: quick, rand: () => .5, running }), {});
    await s.probe(); await s.start();
    const r = Util.record(await s.scan(), {}), data = await s.health();
    return { h: Health.assess(data, r, earlier), data, r };
  };
  const titles = x => x.h.items.map(i => i.level + ' ' + i.title).join(' | ');
  await t('healthy car raises nothing', async () => { const x = await check('healthy'); assert.equal(x.h.items.length, 0, titles(x)); assert(x.data.mode06); });
  await t('light off, trouble building', async () => {
    const x = await check('early'), s = titles(x);
    assert(/watch Pending code: P0302/.test(s), s); assert(/watch Fuel trim drifting/.test(s), s);
    assert(/watch Catalytic converter, bank 1: close/.test(s), s); assert(/watch Cylinder 2 is misfiring/.test(s), s);
    assert(x.h.items.every(i => i.level === 'watch'), s);
  });
  await t('failed self test and hot engine are failing', async () => {
    assert(/fail Catalytic converter, bank 1: self test failed/.test(titles(await check('converter'))));
    assert(/fail Engine too hot/.test(titles(await check('hot'))));
  });
  await t('older car and engine off say what was not checked', async () => {
    const o = await check('older'); assert(!o.data.mode06); assert(o.h.skipped.some(x => /own test results/.test(x)));
    const off = await check('healthy', false); assert(off.h.skipped.some(x => /Fuel trim/.test(x))); assert.equal(off.h.items.length, 0, titles(off));
  });
  await t('self test limits', () => {
    const j = (value, min, max, signed) => Health.judge({ value, min, max, signed }).state;
    assert.equal(j(0, 0, 0), 'none'); assert.equal(j(0, 0, 65535), 'ok'); assert.equal(j(101, 0, 100), 'fail'); assert.equal(j(90, 0, 100), 'near'); assert.equal(j(40, 0, 100), 'ok');
    assert.equal(j(50, 20, 80), 'ok'); assert.equal(j(78, 20, 80), 'near'); assert.equal(j(200, 100, 65535), 'ok'); assert.equal(j(105, 100, 65535), 'near'); assert.equal(j(-5, -100, 100, true), 'ok');
  });
  await t('change since last scan', async () => {
    const x = await check('early'); const old = { at: 1, trim: 4, used: { '33.128': 0.6 } };
    const s = titles(await check('early', true, [old])); assert(/Fuel trim has moved/.test(s), s); assert(/closer to its limit/.test(s), s);
    assert(Health.lines(x.h).join('\n').includes('brake pads'));
  });
  await t('where the page is open', () => {
    const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)', droid = 'Mozilla/5.0 (Linux; Android 14)';
    assert.equal(Util.platform(ios, 5, false), 'ios'); assert.equal(Util.platform(ios, 5, true), 'ready');
    assert.equal(Util.platform('Macintosh', 5, false), 'ios'); assert.equal(Util.platform(droid, 5, false), 'android');
    assert.equal(Util.platform('Windows NT', 0, false), 'desktop');
  });
  await t('switch links', () => {
    const u = 'https://example.io/app/';
    const b = Util.switchLink('ios', u, '2016 CR-V');
    assert(b.startsWith('bluefy://open?url=')); assert.equal(decodeURIComponent(b.split('url=')[1]), u + '#go=connect&car=2016%20CR-V');
    assert.equal(Util.switchLink('android', u, ''), 'intent://example.io/app/?go=connect#Intent;scheme=https;package=com.android.chrome;end');
    assert.equal(Util.switchLink('desktop', u, ''), ''); assert.equal(Util.switchLink('ready', u, ''), '');
  });
  console.log(n + ' app checks passed, ' + bad + ' failed');
  // Session, simulated cars and Bluetooth layer.
  coreChecks(Core, Sim, load('ble'), more => process.exit(bad || more ? 1 : 0));
})();
function coreChecks(Core, Sim, Ble, done) {
// node CheckEngine_Day233_CoreCheck.js (or pass "" when the files are named core.js, sim.js, ble.js)
var assert = require("assert"), n = 0, list = [];
function t(name, f) { list.push([name, f]); }
var R = function (s, c) { return Core.cleanReply(s, c); };
var codes = function (s, m) { var d = Core.decodeCodes(R(s), m || 3); return d.status + " " + d.codes.map(function (c) { return c.code; }).join(","); };

t("CAN single frame with count", function () { assert.equal(codes("7E8 04 43 01 04 20 00 00 00"), "ok P0420"); });
t("CAN no codes", function () { assert.equal(codes("7E8 02 43 00 00 00 00 00 00"), "none "); });
t("29-bit CAN, no spaces", function () { assert.equal(codes("18DAF110044301042000000"+"0"), "ok P0420"); });
t("two computers", function () { assert.equal(codes("7E8 04 43 01 04 20\r7E9 04 43 01 07 00"), "ok P0420,P0700"); });
t("one clean computer, one with codes", function () { assert.equal(codes("7E9 02 43 00\r7E8 04 43 01 01 71"), "ok P0171"); });
t("multi-frame, two computers interleaved", function () {
  assert.equal(codes("7E8 10 0A 43 04 03 00 03 02\r7E9 10 08 43 03 07 00 07 15\r7E8 21 01 71 01 74 00 00 00\r7E9 21 07 40 00 00 00 00 00"), "ok P0300,P0302,P0171,P0174,P0700,P0715,P0740"); });
t("multi-frame missing a part is failed, not none", function () { assert.equal(codes("7E8 10 10 43 07 03 00 03 02\r7E8 22 01 71 01 74 00 00 00"), "failed "); });
t("headers off, multi-frame", function () { assert.equal(codes("00A\r0:430403000302\r1:01710174000000"), "ok P0300,P0302,P0171,P0174"); });
t("headers off, CAN count", function () { assert.equal(codes("43 01 01 33"), "ok P0133"); });
t("headers off, older car, no count", function () { assert.equal(codes("43 01 33 00 00 00 00"), "ok P0133"); });
t("older car with headers", function () { assert.equal(codes("48 6B 10 43 04 55 01 28 00 00 C5"), "ok P0455,P0128"); });
t("older car, two lines", function () { assert.equal(codes("48 6B 10 43 03 00 03 01 03 02 AA\r48 6B 10 43 03 03 00 00 00 00 AA"), "ok P0300,P0301,P0302,P0303"); });
t("KWP header", function () { assert.equal(codes("87 F1 10 43 01 71 00 00 00 00 3D"), "ok P0171"); });
t("older car, zeros mean none", function () { assert.equal(codes("48 6B 10 43 00 00 00 00 00 00 06"), "none "); });
t("hex letters and other systems", function () { assert.equal(codes("43 03 0A 80 C1 00 41 23"), "ok P0A80,U0100,C0123"); });
t("pending and permanent modes", function () { assert.equal(codes("7E8 04 47 01 04 42", 7), "ok P0442"); assert.equal(codes("7E8 04 4A 01 03 00", 10), "ok P0300"); });
t("refused, silent and errors never read as none", function () {
  assert.equal(codes("7E8 03 7F 0A 11", 10), "refused "); assert.equal(codes("NO DATA", 10), "silent ");
  ["CAN ERROR", "BUS BUSY", "UNABLE TO CONNECT", "STOPPED", "<DATA ERROR", "BUFFER FULL", "7E8 0", "43 0", "GARBAGE"].forEach(function (s) { assert.equal(codes(s), "failed ", s); }); });
t("busy reply then the real one", function () { assert.equal(codes("7E8 03 7F 03 78\r7E8 04 43 01 04 20"), "ok P0420"); });
t("codes with trouble are partial", function () { assert.equal(Core.decodeCodes(R("7E8 04 43 01 04 20\rBUFFER FULL"), 3).partial, true); });
t("answer to a different mode is not none", function () { assert.equal(codes("7E8 02 47 00"), "failed "); });
t("noise: nulls, echo, SEARCHING glued on", function () { assert.equal(codes("\0SEARCHING...7E8 04 43 01 04 20\r\r"), "ok P0420"); assert.deepEqual(R("03\r43 00", "03").lines, ["43 00"]); });
t("light and count", function () { var s = Core.decodeStatus(R("7E8 06 41 01 81 07 65 04\r7E9 06 41 01 00 04 00 00")); assert.equal(s.lit, true); assert.equal(s.count, 1); assert.equal(s.monitors.length, 7); assert.equal(s.monitors.filter(function (m) { return !m.done; })[0].name, "Fuel vapor system"); });
t("VIN on CAN, older car, bad VIN", function () {
  assert.equal(Core.decodeVin(R("7E8 10 14 49 02 01 31 5A 5A\r7E8 21 53 4D 30 30 54 34 41\r7E8 22 41 30 30 30 32 33 33")), "1ZZSM00T4AA000233");
  assert.equal(Core.decodeVin(R("48 6B 10 49 02 01 00 00 00 31 FF\r48 6B 10 49 02 02 5A 5A 53 4D FF\r48 6B 10 49 02 03 30 30 54 34 FF\r48 6B 10 49 02 04 41 41 30 30 FF\r48 6B 10 49 02 05 30 32 33 33 FF")), "1ZZSM00T4AA000233");
  assert.equal(Core.decodeVin(R("NO DATA")), null); });
t("log hides the VIN and keeps framing", function () {
  ["7E8 10 14 49 02 01 31 5A 5A\r7E8 21 53 4D 30 30 54 34 41\r>", "014\r0:490201315A5A\r1:534D3030543441\r", "18DAF1101014490201315A5A\r18DAF11021534D3030543441", "48 6B 10 49 02 01 00 00 00 31 FF", "49 02 02 5A 5A 53 4D", "315A5A534D"].forEach(function (s) {
    var m = Core.maskVin(s); assert(!/315A|5A5A|534D|00000031/.test(m.replace(/ /g, "")), m); });
  assert.equal(Core.maskVin("7E8 21 53 4D 30 30 54 34 41"), "7E821xxxxxxxxxxxxxx"); });
t("gauge maths", function () { var g = function (p) { return Core.PIDS.filter(function (x) { return x.pid === p; })[0]; };
  assert.equal(g("0C").f([0x1A, 0xF8]), 1726); assert.equal(g("05").f([0x7B]), 83); assert.equal(g("06").f([128]), 0); assert.equal(g("42").f([0x36, 0xB0]), 14); });
t("typed codes", function () { assert.equal(Core.normalizeCode(" p0a80 "), "P0A80"); assert.equal(Core.normalizeCode("PO420"), "P0420"); assert.equal(Core.normalizeCode("P9999"), null); assert.equal(Core.normalizeCode("0420"), null); });
t("code shape", function () { assert.equal(Core.describeCode("P1345").maker, "maker"); assert.equal(Core.describeCode("P0A80").area, "hybrid or electric drive"); assert.equal(Core.describeCode("P3400").maker, "standard"); assert.equal(Core.describeCode("C1201").maker, "maker"); });
t("stored settles against the car's count", function () {
  var mk = function (st, cs, count, lit) { var s = { stored: { status: st, codes: cs }, light: { ok: true, count: count, lit: lit } }; Core.settleStored(s); return s; };
  assert.equal(mk("silent", [], 0, false).stored.status, "none"); assert.equal(mk("silent", [], 0, true).stored.status, "failed");
  assert.equal(mk("none", [], 2, true).stored.status, "failed"); assert.equal(mk("ok", [{ code: "P0420" }], 3, true).missing, 2); });
t("overall verdict", function () {
  var T = { A: { verdict: "go" }, B: { verdict: "week" }, C: { verdict: "stop" } };
  var s = function (c, st, lit) { return { stored: { status: st || (c.length ? "ok" : "none"), codes: c.map(function (x) { return { code: x }; }) }, pending: { codes: [] }, permanent: { codes: [] }, light: { ok: true, lit: !!lit } }; };
  assert.equal(Core.overall(s(["A", "B"]), "no", T), "week"); assert.equal(Core.overall(s(["B", "C"]), "no", T), "stop"); assert.equal(Core.overall(s([]), "yes", T), "stop");
  assert.equal(Core.overall(s(["A", "X"]), "no", T), "unknown"); assert.equal(Core.overall(s([], "failed"), "no", T), "failed"); assert.equal(Core.overall(s([]), "no", T), "clear"); assert.equal(Core.overall(s([], "none", true), "no", T), "unknown"); });

var quick = function () { return Promise.resolve(); };
async function sess(id, o) { var log = [], tr = Sim.connect(id, Object.assign({ wait: quick, rand: function () { return .5; } }, o)); var s = new Core.Session(tr, { log: function (e) { log.push(e); } }); s.log = log; s.tr = tr; await s.probe(); await s.start(); return s; }
var got = function (x) { return x.codes.map(function (c) { return c.code; }).join(","); };
t("sim healthy", async function () { var s = await sess("healthy"), r = await s.scan(); assert.equal(r.stored.status, "none"); assert.equal(r.light.lit, false); assert.equal(r.vin, "1ZZSM00T4AA000233"); assert(!JSON.stringify(s.log).includes("5A5A")); assert(s.supported["42"] && s.supported["0C"]); });
t("sim converter", async function () { var r = await (await sess("converter")).scan(); assert.equal(got(r.stored), "P0420"); assert.equal(got(r.permanent), "P0420"); });
t("sim misfire, 29-bit multi-frame", async function () { var r = await (await sess("misfire")).scan(); assert.equal(got(r.stored), "P0300,P0302,P0171,P0174"); assert.equal(got(r.pending), "P0316"); });
t("sim older car, noisy clone that ignores ATH1", async function () { var r = await (await sess("older")).scan(); assert.equal(got(r.stored), "P0455,P0128"); assert.equal(got(r.pending), "P0442"); assert.equal(r.permanent.status, "silent"); assert.equal(r.vin, null); });
t("sim dropout", async function () { var s = await sess("dropout"); await assert.rejects(s.scan(), { kind: "dropped" }); await assert.rejects(s.cmd("03"), { kind: "dropped" }); });
t("every supported gauge reads", async function () { var s = await sess("healthy"), c = 0; for (var g of Core.PIDS) if (s.supported[g.pid]) { assert.equal(typeof await s.gauge(g), "number", g.pid); c++; } assert(c >= 10, "gauges " + c); });
t("clear: running, then off, permanent stays", async function () {
  var s = await sess("converter"); assert.equal(await s.clearCodes("I_UNDERSTAND"), "running"); assert(!s.log.some(function (e) { return e.cmd === "04"; }));
  s.tr.state.running = false; assert.equal(await s.clearCodes("I_UNDERSTAND"), "cleared"); var r = await s.scan(); assert.equal(r.stored.status, "none"); assert.equal(got(r.permanent), "P0420"); assert(r.light.monitors.some(function (m) { return !m.done; })); });
t("only reading commands pass", async function () { var s = await sess("healthy"); for (var c of ["04", "ATMA", "ATPP", "0800", "2F", "", "03\r04"]) await assert.rejects(s.cmd(c), { kind: "blocked" }); await assert.rejects(s.clearCodes(), { kind: "blocked" }); });
t("commands queue one at a time", async function () { var s = await sess("healthy"); var a = await Promise.all([s.cmd("03"), s.cmd("07"), s.cmd("0101")]); assert(/43/.test(a[0].lines[0]) && /47/.test(a[1].lines[0]) && /4101/.test(a[2].lines[0])); });
t("timeout kills the link and late text is ignored", async function () { var tr = { send: quick, close: function () {} }, s = new Core.Session(tr); await assert.rejects(s.cmd("03", 10), { kind: "timeout" }); tr.onData("43 00\r>"); await assert.rejects(s.cmd("07"), { kind: "timeout" }); });
t("prompt before the write resolves", async function () { var go, tr = { send: function () { return new Promise(function (r) { go = r; }); }, close: function () {} }, s = new Core.Session(tr); var p = s.cmd("ATI"), done = false; p.then(function () { done = true; }); await new Promise(setImmediate); tr.onData("ELM327\r>"); await new Promise(setImmediate); assert(!done); go(); await p; });

t("a cut-off scan keeps what was read and is never clear", async function () {
  var s = await sess("dropout"), e = await s.scan().then(null, function (x) { return x; });
  assert.equal(got(e.partial.stored), "P0420"); assert.equal(e.partial.pending.status, "failed"); assert(e.partial.incomplete);
  assert.equal(Core.overall(e.partial, "no", { P0420: { verdict: "go" } }), "failed");
  assert.equal(Core.overall(e.partial, "no", { P0420: { verdict: "week" } }), "week"); });

// Fake Web Bluetooth around the simulator
function fakeDevice(services, talks, mode) {
  var dev = new EventTarget(), tr = Sim.connect("converter", { wait: quick });
  dev.gatt = { connected: false, connect: async function () { dev.gatt.connected = true; return dev.gatt; }, disconnect: function () { dev.gatt.connected = false; dev.dispatchEvent(new Event("gattserverdisconnected")); },
    getPrimaryService: async function (u) { if (!services[u]) throw new Error("no"); return mk(u); },
    getPrimaryServices: function () { return mode === "hang" ? new Promise(function () {}) : Promise.resolve(Object.keys(services).map(mk)); } };
  var cache = {};
  function mk(u) { return cache[u] = cache[u] || { uuid: u, getCharacteristic: async function (c) { var x = services[u][c]; if (!x) throw new Error("no"); return chr(u, c); }, getCharacteristics: async function () { return Object.keys(services[u]).map(function (c) { return chr(u, c); }); } }; }
  var cc = {};
  function chr(u, c) { if (cc[u + c]) return cc[u + c]; var x = new EventTarget(); cc[u + c] = x; x.uuid = c; x.properties = services[u][c]; x.startNotifications = async function () { x.on = true; };
    var wr = async function (b) { assert(b.length <= 20); if (u !== talks) return; await tr.send(new TextDecoder().decode(b)); };
    if (mode === "old") x.writeValue = wr; else { x.writeValueWithResponse = wr; x.writeValueWithoutResponse = wr; }
    return x; }
  tr.onData = function (s) { Object.keys(cc).forEach(function (k) { if (k.indexOf(talks) === 0 && cc[k].on) { var b = new TextEncoder().encode(s); cc[k].value = new DataView(b.buffer); cc[k].dispatchEvent(new Event("characteristicvaluechanged")); } }); };
  return dev;
}
var P = Ble.PROFILES, N = { notify: true }, W = { write: true }, B = { notify: true, writeWithoutResponse: true };
var svc = function (i) { var o = {}; o[P[i].n] = P[i].n === P[i].w ? B : N; if (P[i].n !== P[i].w) o[P[i].w] = W; return o; };
var mkS = function (tr) { return new Core.Session(tr); }, times = { times: { connect: 50, service: 50, services: 50, notify: 50, probe: 60 } };
for (var i = 0; i < 4; i++) (function (i) { t("ble profile " + P[i].id, async function () { var o = {}; o[P[i].s] = svc(i); var r = await Ble.open(fakeDevice(o, P[i].s), mkS, times); assert.equal(r.profile, P[i].id); await r.session.start(); assert.equal(got((await r.session.scan()).stored), "P0420"); }); })(i);
t("ble: two services, only the second talks", async function () { var o = {}; o[P[1].s] = svc(1); o[P[2].s] = svc(2); assert.equal((await Ble.open(fakeDevice(o, P[2].s), mkS, times)).profile, "18F0"); });
t("ble: unknown service found by shape", async function () { var o = {}, u = Ble.ALL[4]; o[u] = { a: N, b: W }; assert(/^auto/.test((await Ble.open(fakeDevice(o, u), mkS, times)).profile)); });
t("ble: old writeValue only", async function () { var o = {}; o[P[0].s] = svc(0); await Ble.open(fakeDevice(o, P[0].s, "old"), mkS, times); });
t("ble: service list hangs", async function () { await assert.rejects(Ble.open(fakeDevice({}, "x", "hang"), mkS, times), { kind: "noservice" }); });
t("ble: silent reader", async function () { var o = {}; o[P[0].s] = svc(0); await assert.rejects(Ble.open(fakeDevice(o, "none"), mkS, times), { kind: "notreader" }); });
t("ble: dropped mid-session", async function () { var o = {}; o[P[0].s] = svc(0); var d = fakeDevice(o, P[0].s), r = await Ble.open(d, mkS, times); d.gatt.disconnect(); await assert.rejects(r.session.cmd("03"), { kind: "dropped" }); });

(async function () { var bad = 0; for (var x of list) try { await x[1](); n++; } catch (e) { bad++; console.log("FAIL " + x[0] + "\n  " + e.message.split("\n").slice(0, 6).join("\n  ")); } console.log(n + " passed, " + bad + " failed"); done(bad); })();
}
