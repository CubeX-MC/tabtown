import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTown } from '../app/context';
import { actorDisplayName } from '../app/actorCopy';
import { keyLabel } from '../state/keymap';
import { actors } from '../state/actors';
import { chatScopeAt, isInputFocused, QUICK_CHAT_CHIPS } from '../state/ux';
import { patchTown, useTownStore, type ChatEntry } from '../state/useTownStore';
import { MAX_CHAT_LENGTH, PROXIMITY_RADIUS } from '../types/world';
import { KIND_LABEL } from '../world/ActorMesh';
import { t } from '../i18n';
import { HostedBar } from './HostedBar';

type Mode = 'proximity' | 'agent' | 'swarm';

const ECHO_WINDOW_MS = 10_000;
const IDLE_FADE_MS = 15_000;

const useRecentClock = (latest: number): number => {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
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

interface ChatRowsProps {
  chat: ChatEntry[];
  items: DisplayItem[];
  expanded: Record<string, boolean>;
  onExpand: (key: string) => void;
  isFocused: boolean;
  isHovered: boolean;
  isSheetOpen: boolean;
  isAfk: boolean;
  isTuring: boolean;
}

/**
 * Owns the per-second clock (idle fade + echo window). Ticking here re-renders only the message rows,
 * not the whole chat panel with its input and chips.
 */
const ChatRows = memo(({ chat, items, expanded, onExpand, isFocused, isHovered, isSheetOpen, isAfk, isTuring }: ChatRowsProps) => {
  const town = useTown();
  const now = useRecentClock(chat.at(-1)?.at ?? 0);
  const canEcho = (m: ChatEntry) => !m.isSelf && !town.isOwnPeer(m.peerId) && m.channel === 'proximity' && !m.isAmplified && !isAfk && now - m.at < ECHO_WINDOW_MS;

  const renderRow = (m: ChatEntry) => {
    const isIdle = !isFocused && !isHovered && !isSheetOpen && now - m.at > IDLE_FADE_MS;
    return (
      <li key={m.id} className={[m.isSelf && 'self', m.isAmplified && 'amplified', isIdle && 'idle-fade'].filter(Boolean).join(' ') || undefined}>
        <b>{actorDisplayName(m.name)}</b>
        {!isTuring && m.kind !== 'human' && <i className={`kind ${m.kind}`}>{m.actorId.startsWith('native:') ? 'WORLD-NATIVE' : KIND_LABEL[m.kind]}</i>}
        {m.channel === 'chunk' && <i className="kind">{t('全区')}</i>}
        <span>{m.text}</span>
        {canEcho(m) && <button type="button" className="echo" disabled={m.isEchoed} title={t('10 秒内两人附议，这句话会传遍全区')} onClick={() => town.echo(m)}>{m.isEchoed ? t('已附议') : t('附议')}</button>}
      </li>
    );
  };

  return (
    <>
      {items.map((item) => {
        if (item.kind === 'single') return renderRow(item.entries[0]!);
        if (expanded[item.key]) return item.entries.map(renderRow);
        return (
          <li key={item.key} className="folded-chat">
            <button type="button" className="link" onClick={() => onExpand(item.key)}>
              {t('远处有 {0} 名居民正在讨论「{1}」（点击展开）', item.speakers, item.topic)}
            </button>
          </li>
        );
      })}
    </>
  );
});
ChatRows.displayName = 'ChatRows';

export const ChatPanel = () => {
  const town = useTown();
  const chat = useTownStore((s) => s.chat);
  const isTuring = useTownStore((s) => s.isTuring);
  const artifacts = useTownStore((s) => s.artifacts);
  const isSheetOpen = useTownStore((s) => s.isChatSheetOpen);
  const replyToName = useTownStore((s) => s.replyToName);
  const isAfk = useTownStore((s) => s.isAfk);
  const [text, setText] = useState('');
  const [chosen, setMode] = useState<Mode>('proximity');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [isFocused, setFocused] = useState(false);
  const [isHovered, setHovered] = useState(false);
  const agents = useTownStore((s) => s.nearbyAgents);
  const nearest = agents[0];
  const modes: Mode[] = ['proximity', ...(nearest ? ['agent' as const] : []), ...(agents.length > 1 ? ['swarm' as const] : [])];
  const mode = modes.includes(chosen) ? chosen : 'proximity';
  // Full artifacts scan happens once per artifacts change, not per render: only microphones matter for scope.
  const microphones = useMemo(
    () => artifacts.filter((a) => a.catalogId === 'plaza_microphone' && !!a.pos),
    [artifacts],
  );
  const scope = chatScopeAt(town.self.pos, microphones);
  const label = mode === 'proximity'
    ? (scope.isMic ? `🎙 ${t('全区')}` : t('附近 {0}m', PROXIMITY_RADIUS))
    : { agent: t('问{0}', actorDisplayName(nearest?.name ?? '')), swarm: t('群议') }[mode];
  const input = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLOListElement>(null);

  const nearbyPeople = useMemo(() => {
    const out: { id: string; name: string }[] = [];
    for (const a of actors.values()) {
      if (a.id === town.self.id || a.kind === 'sprite' || town.isHidden(a.ownerPeerId)) continue;
      if (Math.hypot(a.pos.x - town.self.pos.x, a.pos.z - town.self.pos.z) <= PROXIMITY_RADIUS) {
        out.push({ id: a.id, name: a.name });
      }
    }
    return out.slice(0, 4);
  }, [town, town.self.pos.x, town.self.pos.z, chat.length, agents.length]);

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

  const expandItem = useCallback((key: string) => setExpanded((s) => ({ ...s, [key]: true })), []);

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [chat]);

  useEffect(() => {
    if (isSheetOpen) setTimeout(() => input.current?.focus(), 60);
  }, [isSheetOpen]);

  useEffect(() => {
    if (!isAfk) return;
    setFocused(false);
    town.setTyping(false);
  }, [isAfk, town]);

  // Enter or / anywhere (when not inside input/modal) focuses Quick Chat instantly.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = useTownStore.getState();
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (
        isInputFocused(e.target, document.activeElement, st.panel)
        || st.stationModalId
        || st.mediaStationId
        || st.containerModalId
        || st.inspectedArtifactId
        || st.inspectedRelicId
        || st.isArchiveMintOpen
        || st.isChronicleOpen
      ) return;
      if (e.key === 'Enter' || e.key === '/') {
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
  const submitText = (raw: string) => {
    if (!raw.trim()) return;
    if (mode === 'agent' && nearest) town.ask(nearest, raw);
    else if (mode === 'swarm') town.askSwarm(raw);
    else town.say(raw, scope.channel);
    change('');
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    submitText(text);
    input.current?.blur();
    if (isSheetOpen) patchTown({ isChatSheetOpen: false });
  };
  const sendChip = (chip: typeof QUICK_CHAT_CHIPS[number]) => {
    town.self.anim = chip.anim;
    const pickedAnim = chip.anim;
    setTimeout(() => {
      if (town.self.anim === pickedAnim) town.self.anim = 'idle';
    }, 2400);
    submitText(chip.text());
  };
  const mention = (name: string) => {
    const next = text ? `${text.trimEnd()} @${name} ` : `@${name} `;
    change(next.slice(0, MAX_CHAT_LENGTH));
    input.current?.focus();
  };

  useEffect(() => {
    if (!replyToName || isAfk) return;
    mention(replyToName);
    patchTown({ replyToName: null });
  }, [replyToName, isAfk]);

  const showChips = !isAfk && (isFocused || isSheetOpen || isHovered);
  return (
    <section
      className={`card chat ${isFocused || isHovered || isSheetOpen ? 'active' : 'calm'} ${isSheetOpen ? 'sheet-open' : ''}`}
      aria-label={t('聊天')}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {isSheetOpen && (
        <div className="sheet-grabber-row">
          <i className="sheet-grabber" aria-hidden="true" />
          <strong>{t('聊天')}</strong>
          <button type="button" className="link" onClick={() => patchTown({ isChatSheetOpen: false })}>{t('关闭')}</button>
        </div>
      )}
      <ol ref={log} aria-live="polite">
        {chat.length === 0 && (showChips || isSheetOpen) && <li className="empty">{t('走近别人，说句话吧。')}</li>}
        <ChatRows
          chat={chat}
          items={items}
          expanded={expanded}
          onExpand={expandItem}
          isFocused={isFocused}
          isHovered={isHovered}
          isSheetOpen={isSheetOpen}
          isAfk={isAfk}
          isTuring={isTuring}
        />
      </ol>
      {showChips && (
        <div className="quick-chips" role="group" aria-label={t('快捷发言')}>
          {QUICK_CHAT_CHIPS.map((chip) => (
            <button key={chip.id} type="button" className="chip-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => sendChip(chip)}>
              {chip.emoji} {chip.label()}
            </button>
          ))}
          {nearbyPeople.map((p) => (
            <button key={p.id} type="button" className="chip-btn mention" onMouseDown={(e) => e.preventDefault()} onClick={() => mention(p.name)}>
              @{actorDisplayName(p.name)}
            </button>
          ))}
        </div>
      )}
      {isAfk ? <HostedBar /> : (
      <form onSubmit={submit}>
        <button
          type="button"
          className={`channel ${scope.isMic ? 'mic-live' : ''}`}
          title={scope.isMic ? t('正在广场麦克风旁：发言传遍全区') : t('近场 {0} 米内可见；使用广场麦克风或获两人附议可传遍全区', PROXIMITY_RADIUS)}
          onClick={() => setMode(modes[(modes.indexOf(mode) + 1) % modes.length]!)}
        >
          {label}
        </button>
        <input
          ref={input}
          value={text}
          maxLength={MAX_CHAT_LENGTH}
          aria-label={t('聊天内容')}
          placeholder={scope.isMic ? t('广播到全区…') : t('按 {0} 或 / 发言…', keyLabel('chat'))}
          onFocus={() => setFocused(true)}
          onChange={(e) => change(e.target.value)}
          onBlur={() => { setFocused(false); town.setTyping(false); }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              input.current?.blur();
              if (isSheetOpen) patchTown({ isChatSheetOpen: false });
            }
          }}
        />
        <button type="submit">{t('发送')}</button>
      </form>
      )}
    </section>
  );
};
