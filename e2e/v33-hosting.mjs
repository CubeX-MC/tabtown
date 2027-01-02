// v33：角色托管时能看到它的心智流；人类不能借它的名义在公屏发言。
import { serveDist, launch, openTown, mockLlm, connectModel, sleep, until, debug, createReport, OUTPUT } from './harness.mjs';

const r = createReport('v33 托管观测与发言');
const srv = await serveDist();
const browser = await launch();
const llm = await mockLlm('{"choice":0,"speech":"你好呀"}');
const chatTexts = async (w) => (await debug(w)).state.chat.map((c) => c.text);

try {
  const a = await openTown(browser, srv.url, { name: '甲' });
  await connectModel(a, llm);
  await a.page.evaluate(() => { window.__town.setCasting({ role: 'self' }); window.__town.setAfk(true); });
  await until(a, () => (window.__town.debug().state.thoughtTraces[window.__town.self.id]?.length ?? 0) > 0, null, 40_000);

  await a.page.evaluate(() => { window.__town.say('人类借身发言'); });
  await sleep(500);
  r.check('托管中人类不能在公屏发言', !(await chatTexts(a)).includes('人类借身发言'));
  r.check('托管中聊天输入框收起', (await a.page.getByLabel('聊天内容').count()) === 0);

  const card = a.page.getByRole('region', { name: '名片' });
  const { width, height } = a.page.viewportSize();
  // 镜头跟着自己，角色就在画面正中
  await a.page.mouse.click(width / 2, height / 2 + 8);
  // 名片是点击之后才渲染的，要等它出现
  await card.waitFor({ timeout: 3000 }).catch(() => {});
  r.check('点击自己的托管角色能打开名片', await card.isVisible().catch(() => false));
  if (await card.isVisible()) await card.getByRole('button', { name: '收起' }).click();

  const watch = a.page.getByRole('button', { name: '看它在想什么' });
  r.check('聊天栏提供查看心智流的入口', (await watch.count()) === 1);
  if (await watch.count()) {
    await watch.click();
    await card.locator('.mind-stream li').first().waitFor({ timeout: 5000 });
    r.check('直接看到心智流', (await card.locator('.mind-stream li').count()) > 0);
    r.check('查看不会打断托管', (await debug(a)).state.isAfk);
    await a.page.screenshot({ path: `${OUTPUT}/v33-mind.png` });
  }

  const back = a.page.getByRole('button', { name: '我来说话' });
  r.check('聊天栏可直接收回控制自己说话', (await back.count()) === 1);
  if (await back.count()) await back.click();
  else await a.page.evaluate(() => window.__town.setAfk(false));
  await until(a, () => !window.__town.debug().state.isAfk);
  // 手动托管结束会弹出“分身见闻”明信片，先收起
  const postcard = a.page.getByRole('dialog', { name: '分身见闻明信片' });
  await postcard.waitFor({ timeout: 8000 }).then(() => a.page.keyboard.press('Escape'), () => {});
  await a.page.getByLabel('聊天内容').fill('本人回来了');
  await a.page.getByRole('button', { name: '发送' }).click();
  await until(a, () => window.__town.debug().state.chat.some((c) => c.text === '本人回来了'), null, 5000).catch(() => {});
  r.check('收回控制后可以发言', (await chatTexts(a)).includes('本人回来了'));

  // 本机另起的居民：走到它身上再点画面正中
  const b = await openTown(browser, srv.url, { name: '乙' });
  // 居民要有独立密钥，开启后刷新才登场
  await b.page.evaluate(() => window.__town.setCasting({ role: 'resident' }));
  await sleep(1000);
  await b.page.reload();
  await b.page.waitForFunction(() => window.__town, null, { timeout: 20_000 });
  await connectModel(b, llm);
  await until(b, () => window.__town.debug().actors.some((x) => x.kind === 'agent'), null, 10_000);
  const npcCard = b.page.getByRole('region', { name: '名片' });
  // 居民会走动：每次重新走到它身上、等镜头跟上再点
  for (let i = 0; i < 8 && !(await npcCard.isVisible()); i += 1) {
    await b.page.evaluate(() => { const t = window.__town; const npc = t.debug().actors.find((x) => x.kind === 'agent'); t.self.pos.x = npc.pos.x; t.self.pos.z = npc.pos.z; });
    await sleep(700);
    await b.page.mouse.click(width / 2, height / 2 + 8);
    await npcCard.waitFor({ timeout: 1000 }).catch(() => {});
  }
  r.check('点击居民能打开名片', await npcCard.isVisible().catch(() => false));
} catch (err) {
  r.check('脚本跑完', false, err.message.split('\n')[0]);
} finally {
  await browser.close(); srv.close(); llm.close(); r.end();
}
