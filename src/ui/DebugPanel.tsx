import { useEffect, useState } from 'react';
import { QUIRK_LABEL, QUIRKS } from '../agent/quirkProfile';
import { useTown } from '../app/context';
import { HOUR_MS, timeWarp } from '../state/decay';
import { patchTown, useTownStore } from '../state/useTownStore';
import type { AgentQuirk } from '../types/protocol';

/** 滑块每一格对应的倍率：1 倍到每秒 10 小时 */
const RATES = [1, 60, 600, 3_600, 14_400, 36_000] as const;
const SKIPS_H = [24, 80, 168] as const;
const REFRESH_MS = 500;

const rateLabel = (rate: number): string => (rate < 3_600 ? `${rate} 倍` : `每秒 ${rate / 3_600} 小时`);

/** 开发者调试：身份标识、时间快进与居民怪癖。快进只影响本机观感，不写入共享数据 */
export const DebugPanel = () => {
  const town = useTown();
  const isTuring = useTownStore((s) => s.isTuring);
  const isHushed = useTownStore((s) => s.isHushed);
  const guardCount = useTownStore((s) => s.guardCount);
  const [, refresh] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => refresh((n) => n + 1), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  const act = (change: () => void) => () => {
    change();
    refresh((n) => n + 1);
  };
  const quirks = town.quirks();
  const resident = quirks.find((q) => q.id.endsWith(':resident'));
  const level = Math.max(0, RATES.findIndex((r) => r === timeWarp.rate()));
  return (
    <section className="card debug" aria-label="调试">
      <header>
        <strong>调试</strong>
        <button type="button" className="link" onClick={() => patchTown({ panel: 'none' })}>收起</button>
      </header>
      <label className="check">
        <input type="checkbox" checked={!isTuring} onChange={() => patchTown({ isTuring: !isTuring })} />
        显示人类与智能体的标识
      </label>
      <label>
        时间快进：{rateLabel(timeWarp.rate())}
        <input type="range" min={0} max={RATES.length - 1} step={1} value={level} aria-label="时间快进倍率"
          onChange={(e) => act(() => timeWarp.setRate(RATES[Number(e.target.value)]!))()} />
      </label>
      <div className="row wrap">
        {SKIPS_H.map((h) => <button key={h} type="button" onClick={act(() => timeWarp.skip(h * HOUR_MS))}>+{h} 小时</button>)}
        <button type="button" onClick={act(timeWarp.reset)}>回到现在</button>
      </div>
      <p className="hint" data-testid="warp">已快进 {(timeWarp.aheadMs() / HOUR_MS).toFixed(1)} 小时，仅影响你看到的画面。</p>
      {resident && (
        <label>
          {resident.name}的性子
          <select value={resident.quirk} aria-label="居民怪癖" onChange={(e) => act(() => town.setQuirk(e.target.value as AgentQuirk))()}>
            {QUIRKS.map((q) => <option key={q} value={q}>{QUIRK_LABEL[q]}</option>)}
          </select>
        </label>
      )}
      <p className="hint">智能体{isHushed ? '正在静默观察' : '可以闲聊'}。你守护过 {guardCount} 段记忆。</p>
    </section>
  );
};
