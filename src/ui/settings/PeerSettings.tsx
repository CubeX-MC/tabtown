import { useTown } from '../../app/context';
import { patchTown, useTownStore } from '../../state/useTownStore';

export const PeerSettings = () => {
  const town = useTown();
  const peers = useTownStore((s) => s.peers);
  const standing = useTownStore((s) => s.standing);
  const credits = useTownStore((s) => s.credits);
  const useConsensus = useTownStore((s) => s.useConsensus);
  return (
    <div className="stack">
      <p data-testid="standing">
        你的互助分：<b>{standing.score}</b>{standing.isLighthouse && <em className="flag good">灯塔节点</em>}
      </p>
      <p className="hint">替别人推理或补全街区记忆后，对方会自动签名致谢。分数只在各人本地计算；集齐至少 2 人、共 3 分的致谢，并保持托管或做种，即成为灯塔节点。</p>
      <label className="check">
        <input type="checkbox" checked={useConsensus} onChange={(e) => patchTown({ useConsensus: e.target.checked })} />
        社区共识过滤：区块内过半且至少 3 位居民拉黑某人时，自动将其隐藏
      </label>
      <ul className="peers">
        {peers.length === 0 && <li className="empty">附近还没有其他人。</li>}
        {peers.map((p) => (
          <li key={p.peerId} data-peer={p.peerId}>
            <div>
              <b>{p.name}</b> <code>{p.peerId.slice(0, 8)}</code>
              {p.isFlagged && <em className="flag" title="本区块过半居民拉黑了此人">社区标记 {p.votes}/{p.eligible}</em>}
              {p.score > 0 && <span className="hint"> 互助分 {Math.round(p.score * 10) / 10}</span>}
              {p.isLighthouse && <em className="flag good">灯塔</em>}
              {credits[p.peerId] && <em className={credits[p.peerId] === 'reliable' ? 'flag good' : 'flag'}>{credits[p.peerId] === 'reliable' ? '守约' : '失信'}</em>}
              {p.isListed && !p.isMuted && <em className="flag" title="你参考的名单反对此人">名单隐藏</em>}
              {p.isHidden && !p.isMuted && !p.isListed && <em className="flag">已自动隐藏</em>}
            </div>
            <span className="row">
            {!p.isMuted && !p.isHidden && (
              <button type="button" aria-pressed={p.isPinned} title="信任的人签发的致谢，才会在你这里计入分数" onClick={() => town.setTrusted(p.peerId, !p.isPinned)}>
                {p.isPinned ? '已信任' : '信任'}
              </button>
            )}
            {!p.isMuted && !p.isHidden && (
              <button type="button" aria-pressed={credits[p.peerId] === 'reliable'} title="记下此人说到做到；公开名单后，参考你的人也能看到" onClick={() => town.setCredit(p.peerId, credits[p.peerId] ? null : 'reliable')}>{credits[p.peerId] ? '撤回评价' : '守约'}</button>
            )}
            <button type="button" onClick={() => town.setMuted(p.peerId, !(p.isMuted || p.isHidden))}>
              {p.isMuted || p.isHidden ? '解除' : '拉黑'}
            </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};
