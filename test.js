// 規則引擎測試 + 電腦對電腦模擬：node test.js
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf-8');
const src = html.match(/<script id="engine">([\s\S]*?)<\/script>/)[1];
const E = new Function(`${src}; return E;`)();

const M = { x: 300, y: 300 };
const dart = (team, x, y, more = {}) => ({ team, x, y, state: 'live', top: false, on: null, angle: 0, ...more });

// 最近 3 分、其他 1 分、兩隊相抵（官方例子：5 對 2 → 贏家得 3）
let r = E.score([dart(0, 300, 360), dart(0, 300, 400), dart(1, 420, 300)], M);
assert.deepEqual(r.pts, [3, 1, 1]);
assert.equal(r.winner, 0);
assert.equal(r.gain, 3);

// 碰到靶標 +1
r = E.score([dart(0, 300 + E.RM + E.RD, 300), dart(1, 300, 450)], M);
assert.deepEqual(r.pts, [4, 1]);

// 蓋靶 10 分，此時沒有 3 分鏢
r = E.score([dart(0, 300, 300, { top: true }), dart(1, 300, 360), dart(1, 300, 420)], M);
assert.deepEqual(r.pts, [10, 1, 1]);
assert.equal(r.gain, 8);

// 疊鏢：拿底下那支分數的兩倍，即使底下是對手的
r = E.score([dart(0, 300, 360), dart(1, 300, 360, { on: 0 })], M);
assert.deepEqual(r.pts, [3, 6]);
assert.equal(r.winner, 1);

// 倒掉的鏢 0 分，也不能當「最近」
r = E.score([dart(0, 300, 310, { state: 'dead' }), dart(1, 300, 450)], M);
assert.deepEqual(r.pts, [0, 3]);

// 全倒 → 沒人得分，先手換人
r = E.score([dart(0, 1, 1, { state: 'dead' })], M);
assert.equal(r.winner, null);
assert.equal(E.nextHonors(0, r.winner), 1);
assert.equal(E.nextHonors(0, 1), 1);
assert.equal(E.nextHonors(1, 1), 1);

// 落點解析（rng 固定 → 高斯雜訊可控）
// 呼叫順序：高斯 x(2 次)、高斯 y(2 次)、倒鏢角度、吸住判定
const zeroNoise = () => { const q = [0.5, 0.25, 0.5, 0.25, 0, 0]; let i = 0; return () => q[i++] ?? 0.99; };
// cos(2π·0.25)=0 → 落點 = 瞄準點
let d = E.land([], M, M, 0, 0, zeroNoise());
assert.equal(d.top, true);
d = E.land([dart(1, 300, 450)], M, { x: 300, y: 450 }, 0, 0, zeroNoise());
assert.equal(d.on, 0);
d = E.land([], M, { x: 0, y: 0 }, 0, 0, zeroNoise());
assert.equal(d.state, 'dead');

// 手感：一按就放不能拿到好角度（曾經的漏洞：sin 起手 = 完美）
for (const [name, f] of Object.entries(E.FEEL)) {
  assert.equal(E.tilt(0, f.period, f.dwell), 1, `${name}: 起手要在邊緣`);
  assert.ok(Math.abs(E.tilt(80, f.period, f.dwell)) > E.GREEN, `${name}: 80ms 快甩不能進綠區`);
  assert.ok(Math.abs(E.tilt(f.period / 4, f.period, f.dwell)) < 1e-9);
  // 公式算的甜蜜區要和逐毫秒數出來的一致
  let n = 0;
  for (let t = 0; t < f.period / 2; t += 0.1) if (Math.abs(E.tilt(t, f.period, f.dwell)) <= E.GREEN) n++;
  assert.ok(Math.abs(n * 0.1 - E.windowMs(f.period, f.dwell)) < 1, `${name}: window`);
}
const w = k => E.windowMs(E.FEEL[k].period, E.FEEL[k].dwell);
assert.ok(w('easy') > w('std') && w('std') > w('hard'), '三檔要由寬到窄');
console.log('甜蜜區(ms):', Object.keys(E.FEEL).map(k => `${k} ${w(k).toFixed(0)}`).join('、'));

// 彈道：反函數要對得回來
for (const R of [220, 500, 780]) for (const a of [20, 45, 60]) {
  assert.ok(Math.abs(E.flight(E.speedFor(R, a), a).range - R) < 1e-6);
}
// 靶標可放的範圍，任何仰角都丟得到
for (const x of [90, 300, 510]) for (const y of [100, 500]) for (const a of [E.B.ELEV_MIN, E.B.ELEV_MAX]) {
  const v = E.speedFor(E.dist({ x, y }, E.ANCHOR), a);
  assert.ok(v >= E.B.VMIN && v <= E.B.VMAX, `打不到 (${x},${y}) 仰角 ${a}: v=${v.toFixed(0)}`);
}
// 仰角要有取捨：遠靶平射容易彈掉；最佳仰角隨距離改變且不在兩端
const gripAt = (R, a) => E.grip(E.flight(E.speedFor(R, a), a).impact);
assert.ok(gripAt(750, 20) < gripAt(750, 45));
const near = E.bestElev(340), far = E.bestElev(750);
assert.ok(near < far, `near ${near} far ${far}`);
assert.ok(far > E.B.ELEV_MIN && far < E.B.ELEV_MAX);
console.log('最佳仰角(度):', [340, 450, 600, 750].map(R => `距離${R}→${E.bestElev(R)}`).join('、'));
// 投影：每一種鏡頭，桌面點 → 螢幕 → 桌面要對得回來；靶標可放的範圍一定看得到（不然點不到）
const onScreen = p => p.x >= 0 && p.x <= 600 && p.y >= 0 && p.y <= 900;
for (const name of Object.keys(E.VIEWS)) {
  E.CAM = E.viewCam(name);
  for (const x of [30, 300, 570]) for (const y of [40, 300, 640]) {
    const p = E.project(x, y), q = E.unproject(p.x, p.y);
    assert.ok(Math.abs(q.x - x) < 1e-6 && Math.abs(q.y - y) < 1e-6, `${name} 往返 (${x},${y})`);
    if (name !== 'low') assert.ok(onScreen(p), `${name}: 桌面出框 (${x},${y}) → ${p.x.toFixed(0)},${p.y.toFixed(0)}`);
  }
  for (const x of [90, 510]) for (const y of [100, 500]) assert.ok(onScreen(E.project(x, y)), `${name}: 靶區出框`);
  assert.ok(E.project(300, 100).s < E.project(300, 600).s, `${name}: 遠的要比較小`);
  if (name === 'side') assert.ok(onScreen(E.project(E.ANCHOR.x, E.ANCHOR.y, E.B.H0)), '斜側要看得到出手點');
}
E.CAM = E.viewCam('std');
assert.equal(E.unproject(300, -2000), null);

// 慢動作只改播放速度：單調往前、剛好在 SLOW_END 落地，不影響原速
assert.equal(E.slowmo(0, true), 0);
assert.ok(Math.abs(E.slowmo(E.SLOW_END, true) - 1) < 1e-9);
assert.ok(E.slowmo(E.SLOW_END - 0.05, true) < 1, '落地前不能提早到位');
for (let u = 0.01; u <= E.SLOW_END; u += 0.01) assert.ok(E.slowmo(u, true) >= E.slowmo(u - 0.01, true));
assert.equal(E.slowmo(0.5, false), 0.5);

// 隨機測試：活著且沒疊上去的鏢互不重疊、不壓進靶標、都在桌內
let seed = 1;
const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for (let n = 0; n < 20000; n++) {
  const m = E.randomMarker(rng), darts = [];
  for (let i = 0; i < 6; i++) darts.push(E.aiThrow(darts, m, i % 2, 'hard', rng).dart);
  const flat = darts.filter(x => x.state === 'live' && x.on === null);
  for (const a of flat) {
    assert.ok(a.x >= E.TABLE.x0 && a.x <= E.TABLE.x1 && a.y >= E.TABLE.y0 && a.y <= E.TABLE.y1);
    if (!a.top) assert.ok(E.dist(a, m) >= E.RM + E.RD - 1e-3, 'overlaps marker');
    for (const b of flat) if (a !== b && !a.top && !b.top) assert.ok(E.dist(a, b) >= 2 * E.RD - 1e-3, 'overlaps dart');
  }
  assert.ok(darts.filter(x => x.top).length <= 1);
}
console.log('規則測試全部通過');

// 電腦對電腦：檢查難度有沒有拉開、特殊分出現頻率
function game(a, b, first) {
  const score = [0, 0], stat = { rounds: 0, top: 0, stack: 0, dead: 0, darts: 0 };
  let honors = first;
  while (Math.max(...score) < E.TARGET) {
    const m = E.randomMarker(rng), darts = [];
    for (let i = 0; i < 6; i++) {
      const team = (honors + i) % 2;
      darts.push(E.aiThrow(darts, m, team, team === 0 ? a : b, rng).dart);
    }
    const res = E.score(darts, m);
    if (res.winner !== null) score[res.winner] += res.gain;
    honors = E.nextHonors(honors, res.winner);
    stat.rounds++; stat.darts += 6;
    for (const x of darts) { stat.top += x.top; stat.stack += x.on !== null; stat.dead += x.state === 'dead'; }
  }
  return { win0: score[0] > score[1] ? 1 : 0, ...stat };
}
const N = 4000;
for (const [a, b] of [['normal', 'normal'], ['normal', 'easy'], ['hard', 'normal'], ['hard', 'easy']]) {
  const t = { win0: 0, rounds: 0, top: 0, stack: 0, dead: 0, darts: 0 };
  for (let i = 0; i < N; i++) { const g = game(a, b, i % 2); for (const k in t) t[k] += g[k]; }
  const pct = x => (100 * x / t.darts).toFixed(1) + '%';
  console.log(`${a} vs ${b}: 前者勝率 ${(100 * t.win0 / N).toFixed(1)}%，平均 ${(t.rounds / N).toFixed(1)} 回合，` +
    `蓋靶 ${pct(t.top)}、疊鏢 ${pct(t.stack)}、倒鏢 ${pct(t.dead)}（每鏢）`);
}
