// 模型来扮演谁：临时居民、我自己的角色、收回、旁人看到的标签。用法：node e2e/v18.mjs
import { join } from 'node:path';
import { connectModel, createReport, debug, launch, mockLlm, openTown, OUTPUT, serveDist, sleep, until } from './harness.mjs';

const r = createReport('v1.8：模型来扮演谁');
const llm = await mockLlm('这把椅子的腿修好了。');
const [site, chrome, edge] = await Promise.all([serveDist(), launch(), launch('edge')]);
const kindOf = async (w, name) => (await debug(w)).actors.find((x) => x.name === name)?.kind;
const openAi = async (w) => {
  await w.page.getByRole('button', { name: '设置', exact: true }).click();
  await w.page.locator('.tabs').getByRole('button', { name: '智能体', exact: true }).click();
};
/** 两个开关：托管我的角色、部署独立公民 */
const ROLES = { '我自己的角色': [true, false], '我的主权公民': [false, true], '两个都要': [true, true], '都不扮演': [false, false] };
const pick = async (w, role) => {
  const [standIn, resident] = ROLES[role];
  // 勾选要等密钥存好才反映出来，所以只点一下，不用 setChecked
  for (const [name, wanted] of [['托管我的角色', standIn], ['部署我的独立 AI 公民', resident]]) {
    const box = w.page.getByRole('checkbox', { name });
    if (await box.isChecked() !== wanted) await box.click();
  }
};
const errors = [];
try {
  const [a, b] = await Promise.all([openTown(chrome, site.url, { name: '甲' }), openTown(edge, site.url, { name: '乙' })]);
  await b.page.getByRole('button', { name: '知道了' }).click();
  for (const w of [a, b]) w.page.on('pageerror', (e) => errors.push(e.message));
  await until(b, () => window.__town.debug().links.length === 1);

  await openAi(a);
  await pick(a, '我自己的角色');
  await sleep(2500);
  r.check('没接模型时选了也不会有人冒充', await kindOf(a, '甲') === 'human' && !(await debug(a)).actors.some((x) => x.kind === 'agent'));
  await pick(a, '我的主权公民');
  await until(a, () => !!window.__town.debug().state.sovereignPeerId);
  await a.page.reload(); // 独立密钥刷新后生效
  await until(a, () => !!window.__town, null, 30_000);
  await openAi(a);
  await a.page.getByLabel('居民的名字').fill('阿星');
  await a.page.getByLabel('居民的人设').fill('修表匠，说话慢，爱讲旧零件');
  await a.page.getByLabel('居民的形象').selectOption('ISTP');
  await a.page.getByRole('button', { name: '保存居民' }).click();
  await a.page.screenshot({ path: join(OUTPUT, 'v18-settings.png') });
  await a.page.keyboard.press('Escape');
  await connectModel(a, llm);
  await until(b, () => window.__town.debug().actors.some((x) => x.name === '阿星' && x.kind === 'agent'), null, 20_000);
  r.check('居民按我定的名字登场，邻居看得到', true);
  const card = await (await b.page.waitForFunction(() => Object.values(window.__town.debug().state.agentCards).find((c) => c.displayName === '阿星'), null, { timeout: 30_000, polling: 100 })).jsonValue();
  r.check('居民的名片到了邻居手里，上面没有人设', !JSON.stringify(card).includes('修表匠'), card.bio);
  // 形象编在种子里：一千万起，每一百万是一种类型，ISTP 排第 13
  const wearsIstp = await until(b, () => { const d = window.__town.debug(); return Math.floor(d.state.avatarSeeds[d.actors.find((x) => x.name === '阿星')?.id] / 1e6) === 22; }, null, 6000).then(() => true, () => false);
  r.check('居民穿着选的形象', wearsIstp);
  r.check('主人仍是真人', await kindOf(b, '甲') === 'human');
  await until(a, () => window.__town.debug().state.chat.some((c) => c.name === '阿星'), null, 60_000);
  r.check('居民说的话由模型写，提示词里有我写的人设', llm.prompts.some((p) => p.includes('修表匠')) && (await debug(a)).state.chat.find((c) => c.name === '阿星').text.includes('椅子'));

  await openAi(a);
  await pick(a, '我自己的角色');
  await a.page.keyboard.press('Escape');
  await until(b, () => { const x = window.__town.debug().actors; return x.some((n) => n.name === '甲' && n.kind === 'hybrid_afk') && !x.some((n) => n.kind === 'agent'); }, null, 25_000);
  r.check('换成我自己后模型接手我的角色，主权公民退场', true);

  await b.page.getByRole('button', { name: '设置', exact: true }).click();
  await b.page.locator('.tabs').getByRole('button', { name: '画面与操作' }).click();
  // 默认不隐藏身份：先开启图灵迷雾再关掉，才会记下 'off' 选择
  await b.page.getByLabel(/图灵迷雾/).check(); await b.page.getByLabel(/图灵迷雾/).uncheck();
  await b.page.keyboard.press('Escape');
  await b.page.evaluate(() => { const t = window.__town; const n = t.debug().actors.find((x) => x.name === '甲'); t.body.reset(); Object.assign(t.self.pos, { x: n.pos.x + 1.6, z: n.pos.z + 3.4 }); });
  await sleep(900);
  await b.page.screenshot({ path: join(OUTPUT, 'v18-label.png') });
  r.check('旁人的选择被记住', await b.page.evaluate(() => localStorage.getItem('tabtown-fog')) === 'off');

  await a.page.keyboard.down('w'); await sleep(250); await a.page.keyboard.up('w');
  await until(b, () => window.__town.debug().actors.some((n) => n.name === '甲' && n.kind === 'human'), null, 5000);
  r.check('我一动手就收回来，邻居看到变回真人', true, (await debug(a)).state.toast ?? '');
  await until(b, () => window.__town.debug().actors.some((n) => n.name === '甲' && n.kind === 'hybrid_afk'), null, 30_000);
  r.check('停手 20 秒后模型接着来', true);
  await a.page.getByRole('button', { name: '我来说话' }).click(); await sleep(600);
  r.check('托管中聊天框收起，点“我来说话”收回', await kindOf(a, '甲') === 'human' && await a.page.getByLabel('聊天内容').count() === 1);
  await a.page.keyboard.press('Escape');

  await openAi(a);
  await pick(a, '两个都要');
  await a.page.keyboard.press('Escape');
  await until(b, () => { const x = window.__town.debug().actors; return x.some((n) => n.name === '甲' && n.kind === 'hybrid_afk') && x.some((n) => n.name === '阿星' && n.kind === 'agent'); }, null, 30_000);
  r.check('两个都要：角色和居民同时由模型操作', true);
  await sleep(500); await b.page.screenshot({ path: join(OUTPUT, 'v18-both.png') });

  await openAi(a);
  await pick(a, '都不扮演');
  await until(b, () => { const x = window.__town.debug().actors; return x.some((n) => n.name === '甲' && n.kind === 'human') && !x.some((n) => n.kind === 'agent'); }, null, 25_000);
  r.check('都不扮演：角色归还，居民退场', true);
  r.check('网络里没有传出人设与选择', !JSON.stringify(await debug(b)).includes('修表匠'));
  r.check('没有报错', !errors.length, errors.join(' | '));
} catch (err) {
  r.check('流程走完', false, err.message.split('\n')[0]);
} finally {
  r.end();
  await Promise.all([chrome.close(), edge.close()]);
  site.close(); llm.close();
}
