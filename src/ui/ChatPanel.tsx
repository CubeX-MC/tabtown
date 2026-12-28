import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTown } from '../app/context';
import { useTownStore, type ChatEntry } from '../state/useTownStore';
import { MAX_CHAT_LENGTH, PROXIMITY_RADIUS } from '../types/world';
import { KIND_LABEL } from '../world/ActorMesh';
import { t } from '../i18n';

type Mode = 'proximity' | 'agent' | 'swarm';

const ECHO_WINDOW_MS = 10_000;
/** 最近有人说话时每秒刷新一次，让“附议”按时消失 */
const useRecentClock = (latest: number): number => {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (Date.now() - latest > ECHO_WINDOW_MS) return undefined;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() - latest > ECHO_WINDOW_MS) clearInterval(timer);
    }, 1_000);
    return () => clearInterval(timer);
  }, [latest]);
  return Math.max(now, latest);
};

interface DisplayItem {
  kind: 'single' | 'folded';
  key: string;
  entries: ChatEntry[];
  speakers: number;
  topic: string;
}

const isDistantAi = (m: ChatEntry, selfPos: { x: number; z: number }): boolean =>
  !!m.isAiChatter && !m.isAmplified && m.channel === 'proximity' && !!m.pos && Math.hypot(m.pos.x - selfPos.x, m.pos.z - selfPos.z) > PROXIMITY_RADIUS;

export const ChatPanel = () => {
  const town = useTown();
  const chat = useTownStore((s) => s.chat);
  const isTuring = useTownStore((s) => s.isTuring);
  const [text, setText] = useState('');
  const [chosen, setMode] = useState<Mode>('proximity');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const agents = useTownStore((s) => s.nearbyAgents);
  const nearest = agents[0];
  const modes: Mode[] = ['proximity', ...(nearest ? ['agent' as const] : []), ...(agents.length > 1 ? ['swarm' as const] : [])];
  const mode = modes.includes(chosen) ? chosen : 'proximity';
  const now = useRecentClock(chat.at(-1)?.at ?? 0);
  const canEcho = (m: ChatEntry) => !m.isSelf && m.peerId !== town.peerId && m.channel === 'proximity' && !m.isAmplified && now - m.at < ECHO_WINDOW_MS;
  const label = { proximity: t('附近'), agent: t('问{0}', nearest?.name ?? ''), swarm: t('群议') }[mode];
  const input = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLOListElement>(null);

  /** 将距离玩家 >15m 的纯 AI 互聊折叠为可展开摘要，消除刷屏干扰而不禁言 AI */
  const items = useMemo<DisplayItem[]>(() => {
    const out: DisplayItem[] = [];
    for (const m of chat) {
      if (!isDistantAi(m, town.self.pos)) {
        out.push({ kind: 'single', key: m.id, entries: [m], speakers: 1, topic: '' });
        continue;
      }
      const prev = out.at(-1);
      if (prev?.kind === 'folded') {
        prev.entries.push(m);
        prev.speakers = new Set(prev.entries.map((e) => e.actorId)).size;
      } else {
        out.push({ kind: 'folded', key: `fold:${m.id}`, entries: [m], speakers: 1, topic: m.text.slice(0, 12) });
      }
    }
    return out;
  }, [chat, town.self.pos.x, town.self.pos.z]);

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [chat]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isIdle = document.activeElement === document.body || document.activeElement?.tagName === 'CANVAS';
      if (e.key === 'Enter' && isIdle && !e.isComposing) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const change = (value: string) => {
    setText(value);
    town.setTyping(value.length > 0);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    if (mode === 'agent' && nearest) town.ask(nearest, text);
    else if (mode === 'swarm') town.askSwarm(text);
    else town.say(text, 'proximity');
    change('');
    input.current?.blur();
  };

  const renderRow = (m: ChatEntry) => (
    <li key={m.id} className={[m.isSelf && 'self', m.isAmplified && 'amplified'].filter(Boolean).join(' ') || undefined}>
      <b>{m.name}</b>
      {!isTuring && m.kind !== 'human' && <i className={`kind ${m.kind}`}>{m.actorId.startsWith('native:') ? 'WORLD-NATIVE' : KIND_LABEL[m.kind]}</i>}
      {m.channel === 'chunk' && <i className="kind">{t('全区')}</i>}
      <span>{m.text}</span>
      {canEcho(m) && <button type="button" className="echo" disabled={m.isEchoed} title={t('10 秒内两人附议，这句话会传遍全区')} onClick={() => town.echo(m)}>{m.isEchoed ? t('已附议') : t('附议')}</button>}
    </li>
  );

  return (
    <section className="card chat" aria-label={t('聊天')}>
      <ol ref={log} aria-live="polite">
        {chat.length === 0 && <li className="empty">{t('走近别人，说句话吧。')}</li>}
        {items.map((item) => {
          if (item.kind === 'single') return renderRow(item.entries[0]!);
          if (expanded[item.key]) return item.entries.map(renderRow);
          return (
            <li key={item.key} className="folded-chat">
              <button type="button" className="link" onClick={() => setExpanded((s) => ({ ...s, [item.key]: true }))}>
                {t('远处有 {0} 名居民正在讨论「{1}」（点击展开）', item.speakers, item.topic)}
              </button>
            </li>
          );
        })}
      </ol>
      <form onSubmit={submit}>
        <button
          type="button"
          className="channel"
          title={t('近场 15 米内可见；敲响广场钟楼或获两人附议可传遍全区')}
          onClick={() => setMode(modes[(modes.indexOf(mode) + 1) % modes.length]!)}
        >
          {label}
        </button>
        <input
          ref={input}
          value={text}
          maxLength={MAX_CHAT_LENGTH}
          aria-label={t('聊天内容')}
          placeholder={t('说点什么（近场 15m）')}
          onChange={(e) => change(e.target.value)}
          onBlur={() => town.setTyping(false)}
          onKeyDown={(e) => e.key === 'Escape' && input.current?.blur()}
        />
        <button type="submit">{t('发送')}</button>
      </form>
    </section>
  );
};
