// v1.6 验收：锁定鼠标的视角、跑跳蹲、姿势、坐下、方块攀爬、告示牌、切磋。用法：node e2e/v16.mjs [body|pair]
import { join } from 'node:path';
import { createReport, debug, frameStats, launch, openTown, OUTPUT, serveDist, sleep, until } from './harness.mjs';

const part = process.argv[2];
const site = await serveDist();
const report = createReport(`v1.6 ${part ?? ''}`);
const { check } = report;
const browser = await launch();
const me = async (w) => { const d = await debug(w); return d.actors.find((a) => a.id === d.selfId); };
const shot = (w, name) => w.page.screenshot({ path: join(OUTPUT, `v16-${name}.png`) });
const state = async (w) => (await debug(w)).state;
const mc = () => { localStorage.setItem('tabtown-controls', 'mc'); localStorage.setItem('tabtown-onboarded-v2', '1'); };
const goto = (w, x, z, y = 0) => w.page.evaluate(([a, b, c]) => { window.__town.body.reset(); Object.assign(window.__town.self.pos, { x: a, z: b, y: c }); }, [x, z, y]);
const errorsOf = (w) => w.logs.filter((l) => /^(error|pageerror)/.test(l) && !/WebSocket|ERR_|Failed to load/.test(l));

const bodyChecks = async () => {
  const w = await openTown(browser, site.url, { name: '甲', init: mc });
  const { page } = w;
  await sleep(2500);
  await page.mouse.click(640, 420);
  await until(w, () => window.__town.debug().state.isLocked);
  check('点一下画面就锁定鼠标', true);
  await shot(w, 'locked');
  await goto(w, 0, 26); await sleep(200);
  const before = await me(w);
  await page.keyboard.down('w'); await sleep(700);
  const walked = await me(w);
  await page.keyboard.up('w'); await sleep(60);
  await page.keyboard.down('w'); await sleep(700);
  const ran = await me(w);
  await shot(w, 'run');
  await page.keyboard.up('w');
  const gap = (a, b) => Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z);
  check('连按两下前进会奔跑', ran.pose === 'run' && gap(ran, walked) > gap(walked, before) * 1.2, `走 ${gap(walked, before).toFixed(1)} m，跑 ${gap(ran, walked).toFixed(1)} m`);
  await page.keyboard.press('Space'); await sleep(230);
  const high = await me(w);
  await shot(w, 'jump');
  await sleep(700);
  check('空格起跳再落地', high.pos.y > 0.8 && (await me(w)).pos.y === 0, `最高 ${high.pos.y.toFixed(2)} m`);
  await page.keyboard.down('Shift'); await sleep(200);
  check('按住 Shift 蹲下', (await me(w)).pose === 'crouch');
  await shot(w, 'crouch');
  await page.keyboard.up('Shift');
  const turn = () => page.evaluate(() => window.__town.self.rotY);
  const yaw = await turn();
  await page.keyboard.press('v'); await sleep(300);
  await page.mouse.move(640, 420); await page.mouse.move(900, 420, { steps: 8 }); await sleep(200);
  const turned = await turn();
  check('第一人称下移动鼠标就能转身', (await state(w)).isFirstPerson && Math.abs(turned - yaw) > 0.2, `${yaw.toFixed(2)} → ${turned.toFixed(2)}`);
  await shot(w, 'first-person');
  await page.keyboard.press('v');
  await page.keyboard.press('x'); await sleep(300);
  check('打开动作菜单时还回鼠标', !(await state(w)).isLocked);
  for (const [name, pose] of [['躺下', 'lie'], ['跳舞', 'dance'], ['席地而坐', 'lounge'], ['趴着', 'belly']]) {
    if (!(await state(w)).isPoseMenuOpen) await page.keyboard.press('x');
    await page.getByRole('button', { name }).click(); await sleep(450);
    check(`动作：${name}`, (await me(w)).pose === pose);
    await shot(w, `pose-${pose}`);
  }
  await page.keyboard.down('w'); await sleep(150); await page.keyboard.up('w');
  check('一走动就结束动作', (await me(w)).pose !== 'belly');

  // 屋里坐下
  const seat = await page.evaluate(() => {
    const t = window.__town;
    Object.assign(t.self.pos, { x: -19, z: -16.6 });
    return true;
  });
  await until(w, () => window.__town.debug().state.nearby === 'seat');
  await page.keyboard.press('e'); await sleep(600);
  check('走进图书馆在凳子上坐下', seat && (await me(w)).pose === 'sit');
  await shot(w, 'indoors');

  // 踩着方块往上跳
  await goto(w, 13, 14);
  await sleep(300);
  await page.evaluate(() => { const t = window.__town; t.mason.begin('0_0', { solid: null, empty: { x: 4, y: 0, z: 4 }, normal: { x: 0, y: 1, z: 0 } }, 1); t.mason.end(); });
  await goto(w, 15.5, 16.2);
  await page.evaluate(() => { const b = window.__town.body; b.jump(); setTimeout(() => b.moveTo({ x: 15.5, z: 14.5 }), 180); });
  await sleep(1200);
  check('能跳上一格方块站住', Math.abs((await me(w)).pos.y - 1) < 0.01, JSON.stringify((await me(w)).pos));
  // 准星搭方块
  await goto(w, 19, 24);
  await page.evaluate(() => window.__patch?.());
  await page.keyboard.press('b');
  await page.getByRole('button', { name: '搭方块' }).click();
  await page.mouse.click(640, 420); await until(w, () => window.__town.debug().state.isLocked);
  await page.mouse.move(640, 420); await page.mouse.move(640, 560, { steps: 4 }); await sleep(200);
  const count = async () => page.evaluate(() => Object.values(window.__town.debug().state.plots['0_0']?.cells ?? {}).filter(Boolean).length);
  const start = await count();
  await page.mouse.down({ button: 'right' }); await sleep(80); await page.mouse.up({ button: 'right' }); await sleep(200);
  const placed = await count();
  await shot(w, 'mason');
  await page.mouse.down(); await sleep(80); await page.mouse.up(); await sleep(200);
  check('锁定鼠标时右键搭、左键拆', placed === start + 1 && (await count()) === start, `${start} → ${placed} → ${await count()}`);
  const stats = await frameStats(w, 2500);
  check('帧率不低于 60', stats.fps >= 59 && stats.p95 < 18, JSON.stringify(stats));
  check('没有报错', !errorsOf(w).length, errorsOf(w).slice(0, 2).join(' | '));
  await w.ctx.close();
};

const pairChecks = async () => {
  const [a, b] = await Promise.all([openTown(browser, site.url, { name: '甲', init: mc }), openTown(browser, site.url, { name: '乙', init: mc })]);
  await Promise.all([a, b].map((w) => until(w, () => window.__town.debug().links.length === 1, null, 60_000)));
  await goto(a, 0, 9); await goto(b, 1.6, 9);
  await until(a, () => window.__town.debug().actors.some((x) => x.name === '乙'));
  await b.page.evaluate(() => window.__town.body.strike('dance'));
  await until(a, () => window.__town.debug().actors.some((x) => x.name === '乙' && x.pose === 'dance'));
  check('对方的动作能看到', true);
  await b.page.evaluate(() => window.__town.body.jump());
  await until(a, () => window.__town.debug().actors.some((x) => x.name === '乙' && x.pos.y > 0.5), null, 4000);
  check('对方起跳能看到', true);

  // 只有一方亮出架势时打不到
  const swing = () => a.page.evaluate(() => { window.__town.self.rotY = Math.PI / 2; return window.__town.spar.swing(); });
  await a.page.evaluate(() => window.__town.spar.toggle());
  await until(b, () => window.__town.debug().state.challenger === '甲');
  check('对方没应战就打不到', !(await swing()));
  await b.page.keyboard.press('f');
  await until(a, () => window.__town.debug().actors.some((x) => x.name === '乙' && x.hearts === 10));
  check('应战后双方看到体力', true);
  let hits = 0;
  for (let i = 0; i < 40 && (await me(b)).hearts > 0; i += 1) {
    await goto(b, 1.6, 9); await sleep(420);
    hits += Number(await swing());
    if (i === 1) { await sleep(150); await shot(a, 'spar'); }
    await sleep(120);
  }
  const down = await me(b);
  check('打满十下对方倒下', down.hearts === 0 && down.pose === 'down', `出手 ${hits} 次，剩 ${down.hearts}`);
  await sleep(300); await shot(a, 'down');
  await until(b, () => window.__town.self.hearts === 10, null, 8000);
  check('歇一会儿就恢复', true);

  // 告示牌
  await goto(b, 22, 6);
  await b.page.evaluate(() => { const t = window.__town; t.spar.stop(); t.builder.place(t.self, { prefabId: 'signpost', colorHex: '#b98a52', rotY: 0 }, 22, 4.2); });
  await until(b, () => window.__town.debug().state.nearby === 'sign');
  await b.page.keyboard.press('e');
  await b.page.locator('textarea[name=sign]').fill('欢迎光临，往前走是喷泉');
  await b.page.getByRole('button', { name: '写上去' }).click();
  await until(a, () => window.__town.debug().state.props.some((p) => p.text === '欢迎光临，往前走是喷泉'));
  check('告示牌写的字对方看得到', true);
  await goto(b, 28, 5); await goto(a, 20.8, 6); await a.page.evaluate(() => window.__town.spar.stop()); await a.page.mouse.move(640, 300); for (let i = 0; i < 6; i += 1) await a.page.mouse.wheel(0, -200); await sleep(900); await shot(a, 'sign');
  const denied = await a.page.evaluate(() => { const t = window.__town; return t.builder.writeSign(t.debug().state.props.find((p) => p.text).id, '改掉'); });
  check('别人改不了我的告示牌', typeof denied === 'string');
  // MBTI
  await b.page.evaluate(() => window.__town.updateProfile({ avatarSeed: 10_000_000 + 7 * 1_000_000 + 42 }));
  await until(a, () => Object.values(window.__town.debug().state.avatarSeeds).includes(17_000_042));
  check('换了形象对方看得到', true);
  const all = [...errorsOf(a), ...errorsOf(b)];
  check('没有报错', !all.length, all.slice(0, 2).join(' | '));
  // 脚本把人直接挪来挪去，会被对方按超速拒收几次，其余种类一个都不该有
  const { speed: _moved, ...rejected } = { ...(await state(a)).network.rejected, ...(await state(b)).network.rejected };
  check('没有违规包', !Object.keys(rejected).length, JSON.stringify(rejected));
};

try {
  await Promise.all([part !== 'pair' && bodyChecks(), part !== 'body' && pairChecks()].filter(Boolean));
} finally {
  await browser.close();
  site.close();
}
report.end();
