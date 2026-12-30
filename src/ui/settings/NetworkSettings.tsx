import { useEffect, useRef, useState } from 'react';
import { useTown } from '../../app/context';
import { DEFAULT_RELAYS, isValidRelayUrl, loadRelayConfig, saveRelayConfig, type RelayConfig } from '../../net/relays';
import { formatTurnLines, isValidEndpoint, loadCustomIceJson, parseCustomIceJson, parseTurnLines, saveCustomIceJson } from '../../net/turn';
import { ConnectionDiagnostics } from './ConnectionDiagnostics';
import { ReachHelp } from './ReachHelp';
import { downloadText } from '../download';
import { showToast, useTownStore } from '../../state/useTownStore';
import { wipeLocalWorld } from '../../state/yjsWorld';
import { t } from '../../i18n';

const FIELDS = [
  { key: 'nostr', label: t('Nostr 中继') },
  { key: 'torrent', label: 'WebTorrent Tracker' },
  { key: 'mqtt', label: t('MQTT 服务器（WebSocket）') },
  { key: 'stun', label: t('STUN 服务器') },
] as const;
type Drafts = Record<keyof RelayConfig, string>;

const toDrafts = (c: RelayConfig): Drafts => ({ nostr: c.nostr.join('\n'), torrent: c.torrent.join('\n'), mqtt: c.mqtt.join('\n'), stun: c.stun.join('\n'), turn: formatTurnLines(c.turn), turnEndpoint: c.turnEndpoint });
const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);
const fromDrafts = (d: Drafts): RelayConfig => {
  const turnEndpoint = d.turnEndpoint.trim();
  if (turnEndpoint && !isValidEndpoint(turnEndpoint)) throw new Error(t('临时凭证地址需要以 https:// 开头'));
  return { nostr: lines(d.nostr), torrent: lines(d.torrent), mqtt: lines(d.mqtt), stun: lines(d.stun), turn: parseTurnLines(d.turn), turnEndpoint };
};
const reportError = (err: unknown) => showToast(err instanceof Error ? err.message : t('操作失败'));

export const NetworkSettings = () => {
  const town = useTown();
  const relays = useTownStore((s) => s.network.relays);
  const isSeeding = useTownStore((s) => s.isSeeding);
  const turnServers = useTownStore((s) => s.turnServers);
  const trouble = useTownStore((s) => s.network.trouble);
  const file = useRef<HTMLInputElement>(null);
  const [drafts, setDrafts] = useState<Drafts>(toDrafts(DEFAULT_RELAYS));
  const [customIceJson, setCustomIceJson] = useState<string>(() => loadCustomIceJson());

  useEffect(() => {
    loadRelayConfig().then((c) => setDrafts(toDrafts(c)), reportError);
  }, []);

  const save = async (config: RelayConfig, nextCustomIceJson: string) => {
    const invalid = [...config.nostr, ...config.torrent, ...config.mqtt].find((url) => !isValidRelayUrl(url));
    if (invalid) throw new Error(t('地址无效，需要以 wss:// 开头：{0}', invalid));
    parseCustomIceJson(nextCustomIceJson);
    saveCustomIceJson(nextCustomIceJson);
    await saveRelayConfig(config);
    window.location.reload();
  };
  const exportMemory = async () => {
    const { json, count } = await town.packMemory();
    if (!count) return showToast(t('这台设备上还没有街区记忆'));
    downloadText(json, t('小镇记忆切片-{0}.json', new Date().toISOString().slice(0, 10)));
    showToast(t('已封装 {0} 个区块的记忆', count));
  };
  const importMemory = async (selected: File | undefined) => {
    if (!selected) return;
    const count = await town.absorbMemory(await selected.text());
    showToast(t('已载入 {0} 个区块的记忆', count));
  };
  const resetWorld = async () => {
    if (!window.confirm(t('清空这台设备上保存的小镇副本？你的身份会保留；如果附近还有人在线，内容会从他们那里重新同步。'))) return;
    await town.close();
    await wipeLocalWorld();
    window.location.reload();
  };

  return (
    <div className="stack">
      <ConnectionDiagnostics />
      {(trouble === 'hidden' || trouble === 'local') && <ReachHelp trouble={trouble} hasTurn={turnServers > 0} />}
      <ul className="relays">
        {relays.map((r) => <li key={r.url} className={r.alive ? 'up' : 'down'}>{r.url.replace('wss://', '')}<span>{r.alive ? t('在线') : t('离线')}</span></li>)}
      </ul>
      <p className="hint">{t('这些公开服务只用来帮助浏览器互相找到对方。连上之后，聊天和移动都直接在浏览器之间传输。每行填一个地址。')}</p>
      {FIELDS.map(({ key, label }) => (
        <label key={key}>{label}
          <textarea rows={3} value={drafts[key]} spellCheck={false} onChange={(e) => setDrafts({ ...drafts, [key]: e.target.value })} />
        </label>
      ))}
      <details>
        <summary>{t('TURN 中继（可选，当前')}{turnServers ? t('可用 {0} 个', turnServers) : t('未启用')}{t('）')}</summary>
        <div className="stack">
          <p className="hint">{t('两边的网络都不允许直连时，才需要由 TURN 服务器转发。小镇不提供公用的 TURN；可以填自己租用或搭建的。凭证只存在这台设备上。')}</p>
          <label>{t('服务器，每行“地址 用户名 密码”')}
            <textarea rows={2} value={drafts.turn} spellCheck={false} placeholder={t('turns:turn.example.com:443?transport=tcp 用户名 密码')} onChange={(e) => setDrafts({ ...drafts, turn: e.target.value })} />
          </label>
          <label>{t('或：换取临时凭证的地址')}
            <input value={drafts.turnEndpoint} spellCheck={false} placeholder="https://" onChange={(e) => setDrafts({ ...drafts, turnEndpoint: e.target.value })} />
          </label>
          <label>{t('自定义 TURN / ICE 服务器（JSON，仅存本机）')}
            <textarea
              rows={3}
              value={customIceJson}
              spellCheck={false}
              data-testid="custom-ice-json"
              placeholder='[{"urls":"turns:turn.example.com:443?transport=tcp","username":"u","credential":"p"}]'
              onChange={(e) => setCustomIceJson(e.target.value)}
            />
          </label>
        </div>
      </details>
      <div className="row wrap">
        <button type="button" className="primary" onClick={() => void (async () => save(fromDrafts(drafts), customIceJson))().catch(reportError)}>{t('保存并重连')}</button>
        <button type="button" onClick={() => save(DEFAULT_RELAYS, '').catch(reportError)}>{t('恢复默认')}</button>
      </div>
      <h3>{t('街区记忆')}</h3>
      <label className="check">
        <input type="checkbox" checked={isSeeding} onChange={(e) => town.setSeeding(e.target.checked)} />
        {t('为荒野区块保存备份：旅人带回见闻时，拉取并替大家保管')}
      </label>
      <p className="hint">{t('记忆切片包含这台设备上所有区块的建筑、留言与知识，不含你的身份和私钥。载入时与现有内容合并，不会覆盖。')}</p>
      <div className="row wrap">
        <button type="button" onClick={() => void exportMemory().catch(reportError)}>{t('封装世界记忆切片')}</button>
        <button type="button" onClick={() => file.current?.click()}>{t('载入记忆切片')}</button>
        <input ref={file} type="file" accept="application/json" hidden data-testid="memory-file" onChange={(e) => {
          importMemory(e.target.files?.[0]).catch(reportError);
          e.target.value = '';
        }} />
      </div>
      <button type="button" onClick={() => void resetWorld().catch(reportError)}>{t('重置世界状态')}</button>
    </div>
  );
};
