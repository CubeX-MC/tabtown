// P7 发布闸门（一）：两个浏览器在线时，连点箱子、等待期刷新、背包塞满都不能丢东西或多东西。
import { randomUUID } from 'node:crypto';
import { createReport, debug, launch, openTown, serveDist, sleep, until } from './harness.mjs';
import { signaling } from './local-signaling.mjs';

const ROOM = `e2e-v400-${randomUUID().slice(0, 8)}`;
const KINDS = ['timber', 'stone', 'wheat', 'bread'];
const LABELS = { timber: '木材', stone: '石料', wheat: '小麦', bread: '热面包' };
const SETTLE_MS = 700;
const report = createReport(`v4.00 shared settlement (room=${ROOM})`);

const totals = (state, boxId) => {
  const box = state.containers.find((c) => c.id === boxId);
  const slots = [...state.inventory.slots, ...(box?.slots ?? []), ...(state.groundItems ?? []).map((g) => g.slot)];
  return Object.fromEntries(KINDS.map((kind) => [kind, slots.reduce((n, s) => n + (s?.kind === 'item' && s.itemId === kind ? s.qty : 0), 0)]));
};
const same = (a, b) => KINDS.every((kind) => a[kind] === b[kind]);
const ready = async (w, boxId) => {
  await until(w, (id) => window.__town?.debug().state.containers.some((c) => c.id === id), boxId);
  await until(w, () => window.__town.debug().links.length > 0, null, 30_000);
};
const clickAll = (w, side, gap) => w.page.evaluate(async ({ side: pane, gap: ms }) => {
  const pause = (t) => new Promise((ok) => setTimeout(ok, t));
  const count = document.querySelectorAll(`[data-testid^="container-${pane}-slot-"]`).length;
  for (let i = 0; i < count; i += 1) {
    const button = document.querySelector(`[data-testid="container-${pane}-slot-${i}"]`);
    if (!button || button.disabled) continue;
    button.click();
    await pause(ms);
  }
}, { side, gap });

const discovery = await signaling(true);
let server;
let browser;
try {
  server = await serveDist({ isolateAppId: false });
  browser = await launch('chromium');
  const url = `${server.url}?room=${ROOM}`;
  const [a, b] = await Promise.all(['阿甲', '阿乙'].map((name) => openTown(browser, url, { relays: discovery.relays, name })));
  await until(a, () => window.__town.debug().links.length > 0, null, 45_000);

  const boxId = await a.page.evaluate(() => {
    const town = window.__town;
    town.debug().state.inventory.slots.forEach((slot, i) => { if (slot) town.dropItem(i, slot.qty); });
    town.debugGive('crate', 1);
    const before = new Set(town.debug().state.containers.map((c) => c.id));
    const index = town.debug().state.inventory.slots.findIndex((s) => s?.itemId === 'crate');
    const err = town.placeContainer(index);
    if (err) throw new Error(err);
    return town.debug().state.containers.find((c) => !before.has(c.id)).id;
  });
  await ready(b, boxId);
  await a.page.evaluate((kinds) => kinds.forEach((kind, i) => window.__town.debugGive(kind, 3 + i)), KINDS);
  await sleep(300);
  const expected = totals((await debug(a)).state, boxId);
  report.check('准备：四种物品都在', KINDS.every((kind) => expected[kind] > 0), JSON.stringify(expected));

  // 出生点带随机偏移，附近的长椅可能抢走 F 的目标：站到箱子背对最近长椅的一侧
  await a.page.evaluate((id) => {
    const town = window.__town;
    const { containers, artifacts } = town.debug().state;
    const box = containers.find((c) => c.id === id).pos;
    const gap = (p) => Math.hypot(box.x - p.x, box.z - p.z);
    const bench = artifacts.filter((x) => x.propKind === 'bench' && x.pos).map((x) => x.pos).sort((p, q) => gap(p) - gap(q))[0];
    town.self.pos.x = box.x + ((box.x - bench.x) / gap(bench)) * 0.6;
    town.self.pos.z = box.z + ((box.z - bench.z) / gap(bench)) * 0.6;
  }, boxId);
  await until(a, () => window.__town.debug().state.nearby === 'container', null, 5000).catch(() => {});
  const { nearby } = (await debug(a)).state;
  report.check('准备：F 的目标是箱子', nearby === 'container', String(nearby));

  await a.page.keyboard.press('f');
  await a.page.waitForSelector('[data-testid="container-modal"]', { timeout: 10_000 });
  for (const gap of [80, 130, 200, 280]) {
    await clickAll(a, 'backpack', gap);
    await sleep(SETTLE_MS);
    const stored = (await debug(a)).state;
    const isStored = same(totals(stored, boxId), expected) && stored.inventory.slots.every((s) => !s);
    await clickAll(a, 'storage', gap);
    await sleep(SETTLE_MS);
    const taken = (await debug(a)).state;
    const isTaken = same(totals(taken, boxId), expected) && taken.containers.find((c) => c.id === boxId).slots.every((s) => !s);
    report.check(`间隔 ${gap} 毫秒连存、连取，一件不多一件不少`, isStored && isTaken, JSON.stringify([totals(stored, boxId), totals(taken, boxId)]));
  }

  for (const action of ['containerDeposit', 'containerWithdraw']) {
    for (const delay of [0, 30, 120]) {
      await a.page.evaluate(({ id, verb }) => {
        const town = window.__town;
        const { inventory, containers } = town.debug().state;
        const slots = verb === 'containerDeposit' ? inventory.slots : containers.find((c) => c.id === id).slots;
        const index = slots.findIndex((s) => s?.kind === 'item');
        const err = town[verb](id, index);
        if (err) throw new Error(err);
      }, { id: boxId, verb: action });
      await sleep(delay);
      await a.page.reload();
      await a.page.waitForFunction(() => window.__town, null, { timeout: 20_000 });
      await ready(a, boxId);
      await sleep(SETTLE_MS);
      const mine = totals((await debug(a)).state, boxId);
      report.check(`${action === 'containerDeposit' ? '存入' : '取出'}后 ${delay} 毫秒刷新，总数不变`, same(mine, expected), JSON.stringify(mine));
    }
  }

  const full = await a.page.evaluate(async (id) => {
    const town = window.__town;
    const pause = (t) => new Promise((ok) => setTimeout(ok, t));
    const held = town.debug().state.inventory.slots.findIndex((s) => s?.kind === 'item' && s.itemId === 'wheat');
    if (held >= 0) { town.containerDeposit(id, held); await pause(700); }
    const box = town.debug().state.containers.find((c) => c.id === id);
    const err = town.containerWithdraw(id, box.slots.findIndex((s) => s?.itemId === 'wheat'));
    for (const kind of ['hammer', 'crowbar', 'lantern', 'berry', 'herb', 'egg', 'wool', 'flour']) town.debugGive(kind, 1);
    await pause(900);
    return { err, free: town.debug().state.inventory.slots.filter((s) => !s).length };
  }, boxId);
  const afterFull = totals((await debug(a)).state, boxId);
  report.check('取出等待期间背包被塞满，小麦没有消失', !full.err && full.free === 0 && afterFull.wheat === expected.wheat, JSON.stringify({ ...full, wheat: afterFull.wheat }));

  await sleep(500);
  const [boxA, boxB] = (await Promise.all([a, b].map(debug))).map((d) => JSON.stringify(d.state.containers.find((c) => c.id === boxId).slots));
  report.check('两端看到的箱子内容一致', boxA === boxB);
  const errors = [...a.logs, ...b.logs].filter((line) => line.startsWith('pageerror'));
  report.check('没有页面错误', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (err) {
  report.check('脚本跑完', false, err.stack ?? String(err));
} finally {
  await browser?.close();
  server?.close();
  discovery.close();
  report.end();
}
