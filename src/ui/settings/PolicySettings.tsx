import { useTown } from '../../app/context';
import type { ServeMode } from '../../net/policy';
import { useTownStore, type TrustListRow } from '../../state/useTownStore';

const MODES: readonly { id: ServeMode; label: string; hint: string }[] = [
  { id: 'mutual', label: '互助优先', hint: '互助分高的人先得到回应；等得越久越靠前，新来的人也排得到。' },
  { id: 'claims', label: '持函优先', hint: '拿着你签的承诺函来的人排在最前，其他人按互助分排队。' },
  { id: 'fifo', label: '先到先得', hint: '不看分数，谁先问就先答谁。' },
  { id: 'trusted', label: '只帮信任的人', hint: '只替你信任的人和持有你承诺函的人推理，其他人会收到谢绝提示。' },
];
const DEFAULT_WEIGHT = 0.5;

const ListRow = ({ row }: { row: TrustListRow }) => {
  const town = useTown();
  const isFollowed = row.weight > 0;
  return (
    <li data-publisher={row.peerId}>
      <div>
        <b>{row.name}</b> <code>{row.peerId.slice(0, 8)}</code>
        <span className="hint"> {row.isKnown ? `${row.count} 条意见` : '等对方上线后取回名单'}</span>
      </div>
      <span className="row">
        {isFollowed && (
          <input type="range" min={0.1} max={1} step={0.1} value={row.weight} aria-label={`对${row.name}名单的采信程度`}
            title={`采信 ${Math.round(row.weight * 100)}%`} onChange={(e) => town.followList(row.peerId, Number(e.target.value))} />
        )}
        {isFollowed && <span className="hint">{Math.round(row.weight * 100)}%</span>}
        <button type="button" aria-pressed={isFollowed} onClick={() => town.followList(row.peerId, isFollowed ? 0 : DEFAULT_WEIGHT)}>
          {isFollowed ? '取消参考' : '参考'}
        </button>
      </span>
    </li>
  );
};

/** 算力调度与信任委托：都是主人自己的选择，没有预设的权威 */
export const PolicySettings = () => {
  const town = useTown();
  const mode = useTownStore((s) => s.serveMode);
  const isPublishing = useTownStore((s) => s.isPublishingTrust);
  const lists = useTownStore((s) => s.trustLists);
  return (
    <div className="stack">
      <h3>替邻居推理时，先帮谁</h3>
      {MODES.map((m) => (
        <label key={m.id} className="check">
          <input type="radio" name="serve-mode" checked={mode === m.id} onChange={() => town.setServeMode(m.id)} />
          <span>{m.label}<br /><span className="hint">{m.hint}</span></span>
        </label>
      ))}
      <h3>参考别人的名单</h3>
      <p className="hint">对方信任的人在你这里排队更靠前，对方拉黑的人会靠后；采信程度达到 80%，或几份名单合起来达到，就会直接隐藏。你亲自信任或解除过的人不受影响，取消参考后立即复原。名单里的“失信”标记不会隐藏对方，只影响你要不要替他推理，并在他的承诺函旁提醒你。</p>
      <ul className="peers">
        {lists.length === 0 && <li className="empty">附近还没有人公开名单。</li>}
        {lists.map((row) => <ListRow key={row.peerId} row={row} />)}
      </ul>
      <label className="check">
        <input type="checkbox" checked={isPublishing} onChange={(e) => town.setPublishingTrust(e.target.checked)} />
        公开我的信任、拉黑与履约评价，供邻居参考
      </label>
      <p className="hint">默认不公开。公开后，连到你的人都能看到名单里的公钥。</p>
    </div>
  );
};
