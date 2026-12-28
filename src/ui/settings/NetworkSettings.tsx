import { useEffect, useRef, useState } from 'react';
import { useTown } from '../../app/context';
import { DEFAULT_RELAYS, isValidRelayUrl, loadRelayConfig, saveRelayConfig, type RelayConfig } from '../../net/relays';
import { downloadText } from '../download';
import { showToast, useTownStore } from '../../state/useTownStore';
import { wipeLocalWorld } from '../../state/yjsWorld';

const FIELDS = [
  { key: 'nostr', label: 'Nostr 中继' },
  { key: 'torrent', label: 'WebTorrent Tracker' },
  { key: 'stun', label: 'STUN 服务器' },
] as const;
type Drafts = Record<keyof RelayConfig, string>;

const toDrafts = (c: RelayConfig): Drafts => ({ nostr: c.nostr.join('\n'), torrent: c.torrent.join('\n'), stun: c.stun.join('\n') });
const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);
const reportError = (err: unknown) => showToast(err instanceof Error ? err.message : '操作失败');

export const NetworkSettings = () => {
  const town = useTown();
  const relays = useTownStore((s) => s.network.relays);
  const isSeeding = useTownStore((s) => s.isSeeding);
  const file = useRef<HTMLInputElement>(null);
  const [drafts, setDrafts] = useState<Drafts>(toDrafts(DEFAULT_RELAYS));

  useEffect(() => {
    loadRelayConfig().then((c) => setDrafts(toDrafts(c)), reportError);
  }, []);

  const save = async (config: RelayConfig) => {
    const invalid = [...config.nostr, ...config.torrent].find((url) => !isValidRelayUrl(url));
    if (invalid) throw new Error(`地址无效，需要以 wss:// 开头：${invalid}`);
    await saveRelayConfig(config);
    window.location.reload();
  };
  const exportMemory = async () => {
    const { json, count } = await town.packMemory();
    if (!count) return showToast('这台设备上还没有街区记忆');
    downloadText(json, `小镇记忆切片-${new Date().toISOString().slice(0, 10)}.json`);
    showToast(`已封装 ${count} 个区块的记忆`);
  };
  const importMemory = async (selected: File | undefined) => {
    if (!selected) return;
    const count = await town.absorbMemory(await selected.text());
    showToast(`已载入 ${count} 个区块的记忆`);
  };
  const resetWorld = async () => {
    if (!window.confirm('清空这台设备上保存的小镇副本？你的身份会保留；如果附近还有人在线，内容会从他们那里重新同步。')) return;
    await town.close();
    await wipeLocalWorld();
    window.location.reload();
  };

  return (
    <div className="stack">
      <ul className="relays">
        {relays.map((r) => <li key={r.url} className={r.alive ? 'up' : 'down'}>{r.url.replace('wss://', '')}<span>{r.alive ? '在线' : '离线'}</span></li>)}
      </ul>
      <p className="hint">这些公开服务只用来帮助浏览器互相找到对方。连上之后，聊天和移动都直接在浏览器之间传输。每行填一个地址。</p>
      {FIELDS.map(({ key, label }) => (
        <label key={key}>{label}
          <textarea rows={3} value={drafts[key]} spellCheck={false} onChange={(e) => setDrafts({ ...drafts, [key]: e.target.value })} />
        </label>
      ))}
      <div className="row wrap">
        <button type="button" className="primary" onClick={() => save({ nostr: lines(drafts.nostr), torrent: lines(drafts.torrent), stun: lines(drafts.stun) }).catch(reportError)}>保存并重连</button>
        <button type="button" onClick={() => save(DEFAULT_RELAYS).catch(reportError)}>恢复默认</button>
      </div>
      <h3>街区记忆</h3>
      <label className="check">
        <input type="checkbox" checked={isSeeding} onChange={(e) => town.setSeeding(e.target.checked)} />
        为荒野区块保存备份：旅人带回见闻时，拉取并替大家保管
      </label>
      <p className="hint">记忆切片包含这台设备上所有区块的建筑、留言与知识，不含你的身份和私钥。载入时与现有内容合并，不会覆盖。</p>
      <div className="row wrap">
        <button type="button" onClick={() => void exportMemory().catch(reportError)}>封装世界记忆切片</button>
        <button type="button" onClick={() => file.current?.click()}>载入记忆切片</button>
        <input ref={file} type="file" accept="application/json" hidden data-testid="memory-file" onChange={(e) => {
          importMemory(e.target.files?.[0]).catch(reportError);
          e.target.value = '';
        }} />
      </div>
      <button type="button" onClick={() => void resetWorld().catch(reportError)}>重置世界状态</button>
    </div>
  );
};
