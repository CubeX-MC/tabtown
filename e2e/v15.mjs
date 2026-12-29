// v1.4 续：承诺函的签发、转让、兑付与举证，以及没有模型时的小镇（休息态、小精灵、环境生物）。
import { connectResident, createReport, debug, frameStats, launch, mockLlm, openTown, OUTPUT, readKv, serveDist, sleep, until } from './harness.mjs';
const only = process.argv[2];
const r = createReport(`v1.4：交换与生态${only ? `（${only}）` : ''}`);
const [server, chrome, edge] = await Promise.all([serveDist(), launch(), launch('edge')]);
const state = async (w) => (await debug(w)).state;
const shot = (w, name) => w.page.screenshot({ path: `${OUTPUT}/v15-${name}.png` });
const stand = (w, x, z) => w.page.evaluate(([px, pz]) => { const { self } = window.__town; self.pos.x = px; self.pos.z = pz; }, [x, z]);
const enter = async (browser, name) => { const w = await openTown(browser, server.url, { name }); await w.page.getByRole('button', { name: '知道了' }).click({ timeout: 4000 }).catch(() => {}); return w; };
const meet = (w, n) => until(w, (k) => window.__town.debug().links.length === k, n, 40_000);
const button = (w, name) => w.page.getByRole('button', { name, exact: true });
const open = (w) => w.page.getByRole('button', { name: /^承诺函/ }).click();
const tab = (w, name) => w.page.locator('.tabs').getByRole('button', { name }).click();
const holdings = (w, n) => until(w, (k) => window.__town.debug().state.exchange.holdings.length === k, n, 8000);

const exchange = async () => {
  const [a, b, c] = await Promise.all([enter(chrome, '甲'), enter(edge, '乙'), enter(chrome, '丙')]); const all = [a, b, c];
  await Promise.all(all.map((w) => meet(w, 2))); await Promise.all(all.map((w, i) => stand(w, i * 2, 9)));
  const before = await Promise.all(all.map(async (w) => (await state(w)).blocks));
  await open(a); await shot(a, 'claims-empty'); await tab(a, '签发'); await a.page.getByLabel('给谁').selectOption({ label: '乙' }); await a.page.getByLabel('数量').fill('40'); await a.page.getByLabel('条款').fill('凭此函取砖'); await shot(a, 'claims-issue'); await button(a, '签发').last().click();
  await holdings(b, 1); r.check('乙收到甲签的建材函', true);
  await open(b); await button(b, '转让').click(); await shot(b, 'claims-transfer'); await button(b, '转给 丙').click(); await holdings(c, 1); await holdings(b, 0); r.check('乙转让给丙，自己手里不再有', true);
  await open(c); await shot(c, 'claims-held'); await button(c, '兑付').click(); await holdings(c, 0);
  const after = await Promise.all(all.map(async (w) => (await state(w)).blocks)); r.check('丙找甲兑到建材，总量不增不减', after[0] === before[0] - 40 && after[1] === before[1] && after[2] === before[2] + 40, `${before} → ${after}`);
  // 约定：要签发人点头；拒绝则可以举证
  await a.page.getByLabel('给谁').selectOption({ label: '乙' }); await a.page.getByLabel('承诺什么').selectOption('custom_pact'); await a.page.getByLabel('条款').fill('周五点亮灯塔'); await button(a, '签发').last().click(); await holdings(b, 1);
  await button(b, '兑付').click(); await button(a, '拒绝').click({ timeout: 8000 }); await b.page.getByText('上次没能兑付').waitFor({ timeout: 8000 }); r.check('签发人拒绝后，函仍在持有人手里', (await state(b)).exchange.holdings.length === 1);
  await button(b, '举证').click(); await b.page.getByLabel('经过').fill('说好了又反悔'); await button(b, '签发人不兑付').click();
  await until(c, () => window.__town.debug().state.exchange.disputes.length === 1, null, 10_000); const [dispute] = (await state(c)).exchange.disputes; r.check('举证传到旁人，由旁人的浏览器自行验签', dispute.verdict === 'authentic' && dispute.reason === 'breach_of_pact', dispute.verdict);
  await tab(c, /^纠纷/); await button(c, '我也认为此人失信').click(); await shot(c, 'claims-dispute'); const A = await debug(a); r.check('标记失信不等于拉黑', (await state(c)).credits[A.peerId] === 'defaulted' && (await state(c)).peers.some((p) => p.name === '甲' && !p.isHidden && !p.isMuted));
  await a.page.reload(); await a.page.waitForFunction(() => window.__town, null, { timeout: 20_000 }); await sleep(800); r.check('签发人刷新后仍记得哪张兑过', (await state(a)).exchange.issued.filter((i) => i.burned).length === 1);
  await meet(b, 2); await sleep(1500);
  // 推理券：没有模型兑不了，接上模型后由居民作答
  const llm = await mockLlm('茶馆在喷泉东边。'); await a.page.evaluate((to) => window.__town.exchange.issue({ to, kind: 'proxy_inference', amount: 1, description: '', isTransferable: true, isOneTime: true, days: 7 }), (await debug(b)).peerId); await holdings(b, 2);
  const id = (await state(b)).exchange.holdings.at(-1).claim.signature; const ask = () => b.page.evaluate((x) => window.__town.exchange.redeem(x, '茶馆在哪？'), id);
  await ask(); await until(b, () => window.__town.debug().state.exchange.holdings.at(-1).rejected === 'unavailable', null, 8000); r.check('甲没有模型：如实说办不到，函不作废', true);
  await connectResident(a, llm); await until(a, () => window.__town.debug().actors.some((x) => x.kind === 'agent'), null, 15_000); await meet(a, 2); await meet(b, 2); await ask(); await holdings(b, 1); r.check('甲的居民到场：作答后函即作废', llm.prompts.some((p) => p.includes('茶馆在哪'))); llm.close();
  const saved = await readKv(b, 'claims'); r.check('账簿只存本机', saved.holdings.length === 1); return all;
};

const life = async () => {
  const a = await enter(chrome, '甲'); await stand(a, 0, 9); await sleep(9000);
  const d = await debug(a); r.check('没有模型的小镇没有人形居民，只有两只小精灵', d.actors.filter((x) => x.kind === 'agent').length === 0 && d.actors.filter((x) => x.kind === 'sprite').length === 2, d.actors.map((x) => `${x.kind}:${x.name}`).join(' '));
  const sprite = d.actors.find((x) => x.id.endsWith(':tidier')); await stand(a, sprite.pos.x + 1.6, sprite.pos.z + 1.6); await sleep(700); await shot(a, 'tidier');
  const lamp = (await debug(a)).actors.find((x) => x.id.endsWith(':lantern')); await stand(a, lamp.pos.x + 1.6, lamp.pos.z + 1.6); await sleep(700); await shot(a, 'lantern');
  const b = await enter(edge, '乙'); await meet(a, 1); await stand(a, 2, 9); await stand(b, 4, 9); await until(a, () => window.__town.debug().actors.filter((x) => x.kind === 'sprite').length === 2, null, 15_000);
  // 报时人换手要几拍心跳，等两边看法一致再比；始终不一致才算失败
  const ids = (x) => x.actors.filter((y) => y.kind === 'sprite').map((y) => y.id).sort().join(); let [da, dba] = await Promise.all([debug(a), debug(b)]);
  for (let i = 0; i < 20 && !(ids(da) === ids(dba) && ids(da).split(',').length === 2); i += 1) { await sleep(500); [da, dba] = await Promise.all([debug(a), debug(b)]); }
  r.check('多人在场仍是同一对小精灵', ids(da) === ids(dba) && da.actors.filter((y) => y.kind === 'sprite').length === 2, ids(da));
  await b.page.getByRole('button', { name: '托管给分身' }).click(); await until(a, () => window.__town.debug().actors.some((x) => x.name === '乙' && x.anim === 'sit' && x.restingSince), null, 25_000); await sleep(1200);
  const seat = (await debug(a)).actors.find((x) => x.name === '乙').pos; await stand(a, seat.x * 0.75, seat.z * 0.75); await a.page.evaluate(() => window.__town.say('乙，在吗？', 'proximity')); await sleep(6000); await shot(a, 'rest');
  const end = (await debug(a)).actors.find((x) => x.name === '乙'); r.check('离开的人坐着不动、不说话', Math.hypot(end.pos.x - seat.x, end.pos.z - seat.z) < 0.1 && !(await state(a)).chat.some((m) => m.peerId === dba.peerId));
  await b.page.getByRole('button', { name: '收回控制' }).click(); await sleep(1500); r.check('没有见闻就不编明信片', !(await state(b)).postcard && (await b.page.getByRole('heading', { name: '分身见闻明信片' }).count()) === 0);
  await stand(a, 0, 9); await sleep(1200); await shot(a, 'plaza'); const f = await frameStats(a, 4000); r.check('生物齐上仍保持 60 FPS', f.fps >= 58, JSON.stringify(f));
  return [a, b];
};

const PARTS = { exchange, life };
try {
  for (const [name, run] of Object.entries(PARTS)) {
    if (only && only !== name) continue;
    r.info(`-- ${name}`);
    const windows = await run(); const bad = windows.flatMap((w) => w.logs).filter((l) => /^pageerror|shader|WebGL.*error/i.test(l));
    r.check('无未捕获异常', bad.length === 0, bad.slice(0, 3).join(' | ')); await Promise.all(windows.map((w) => w.ctx.close()));
  }
} catch (e) { let i = 0; for (const w of [chrome, edge].flatMap((x) => x.contexts()).flatMap((x) => x.pages())) await w.screenshot({ path: `${OUTPUT}/v15-failure-${i += 1}.png` }).catch(() => {}); r.check('流程异常', false, e.stack.split('\n').filter((l) => /Error|waiting|v15\.mjs/.test(l)).slice(0, 5).join(' ')); } finally {
  r.end(); await Promise.all([chrome.close(), edge.close()]); server.close();
}
