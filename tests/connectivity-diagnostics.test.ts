import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_RELAYS } from '../packages/core/src/net/relays';
import { summarizeConnectionDiagnostics } from '../src/net/reach';
import {
  CUSTOM_ICE_STORAGE_KEY,
  loadCustomIceJson,
  parseCustomIceJson,
  saveCustomIceJson,
} from '../src/net/turn';
import { EN } from '../src/i18n/en';
import { chooseFog, useTownStore } from '../src/state/useTownStore';

afterEach(() => {
  vi.unstubAllGlobals();
});

const readSrc = (rel: string): string => readFileSync(resolve(process.cwd(), rel), 'utf8');

describe('China-friendly default STUN & signaling pool', () => {
  it('keeps STUN pool compact (<= 5) with non-Google / China-reachable fallbacks', () => {
    expect(DEFAULT_RELAYS.stun.length).toBeGreaterThanOrEqual(3);
    expect(DEFAULT_RELAYS.stun.length).toBeLessThanOrEqual(5);
    expect(DEFAULT_RELAYS.stun.some((u) => u.includes('stun.cloudflare.com'))).toBe(true);
    expect(DEFAULT_RELAYS.stun.some((u) => u.includes('stun.miwifi.com'))).toBe(true);
    expect(DEFAULT_RELAYS.stun.some((u) => u.includes('stun.qq.com'))).toBe(true);
    expect(DEFAULT_RELAYS.stun.some((u) => !u.includes('google.com'))).toBe(true);
  });

  it('includes mainland-China-reachable WSS MQTT broker in default signaling pool', () => {
    expect(DEFAULT_RELAYS.mqtt).toContain('wss://broker.emqx.io:8084/mqtt');
  });
});

describe('summarizeConnectionDiagnostics', () => {
  const sampleRelays = [
    { kind: 'mqtt' as const, alive: true },
    { kind: 'mqtt' as const, alive: false },
    { kind: 'nostr' as const, alive: true },
    { kind: 'torrent' as const, alive: false },
  ];

  it('reports healthy idle state when relays are alive and srflx discovered', () => {
    const out = summarizeConnectionDiagnostics({
      relays: sampleRelays,
      directPeers: 0,
      trouble: 'none',
      reach: 'open',
    });
    expect(out).toEqual({
      mqtt: { alive: 1, total: 2 },
      nostr: { alive: 1, total: 1 },
      torrent: { alive: 0, total: 1 },
      totalAlive: 2,
      totalRelays: 4,
      directPeers: 0,
      reach: 'open',
      level: 'ok',
      hintCode: 'none',
    });
  });

  it('flags no_signaling when relays exist but none are alive', () => {
    const out = summarizeConnectionDiagnostics({
      relays: [{ kind: 'mqtt', alive: false }, { kind: 'nostr', alive: false }],
      directPeers: 0,
      trouble: 'none',
      reach: 'unknown',
    });
    expect(out.level).toBe('error');
    expect(out.hintCode).toBe('no_signaling');
  });

  it('reports ok when direct peers are connected even if reach is local', () => {
    const out = summarizeConnectionDiagnostics({
      relays: sampleRelays,
      directPeers: 2,
      trouble: 'none',
      reach: 'local',
    });
    expect(out.level).toBe('ok');
    expect(out.hintCode).toBe('none');
  });

  it('classifies blocked_webrtc, strict_nat, and peer_failed accurately', () => {
    expect(
      summarizeConnectionDiagnostics({ relays: sampleRelays, directPeers: 0, trouble: 'hidden' }),
    ).toMatchObject({ reach: 'hidden', level: 'error', hintCode: 'blocked_webrtc' });

    expect(
      summarizeConnectionDiagnostics({ relays: sampleRelays, directPeers: 0, trouble: 'local' }),
    ).toMatchObject({ reach: 'local', level: 'warn', hintCode: 'strict_nat' });

    expect(
      summarizeConnectionDiagnostics({ relays: sampleRelays, directPeers: 0, trouble: 'peer', reach: 'open' }),
    ).toMatchObject({ reach: 'open', level: 'warn', hintCode: 'peer_failed' });

    expect(
      summarizeConnectionDiagnostics({ relays: sampleRelays, directPeers: 0, trouble: 'none' }),
    ).toMatchObject({ reach: 'unknown', level: 'ok', hintCode: 'none' });
  });
});

describe('custom TURN / ICE JSON config helpers', () => {
  it('parses empty string, array form, and { iceServers } object form', () => {
    expect(parseCustomIceJson('   ')).toEqual({ stun: [], turn: [] });
    expect(
      parseCustomIceJson(
        JSON.stringify([
          null,
          { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:3478', 123] },
          { urls: 'turns:turn.example.com:443?transport=tcp', username: 'u', credential: 'p' },
        ]),
      ),
    ).toEqual({
      stun: ['stun:stun.cloudflare.com:3478'],
      turn: [{ urls: 'turns:turn.example.com:443?transport=tcp', username: 'u', credential: 'p' }],
    });
    expect(
      parseCustomIceJson(
        JSON.stringify({
          iceServers: [{ urls: 'turn:relay.example.com:3478?transport=udp', username: 'a', credential: 'b' }],
        }),
      ),
    ).toEqual({
      stun: [],
      turn: [{ urls: 'turn:relay.example.com:3478?transport=udp', username: 'a', credential: 'b' }],
    });
  });

  it('rejects malformed or non-list JSON', () => {
    expect(() => parseCustomIceJson('{bad')).toThrow(/ICE JSON/);
    expect(() => parseCustomIceJson('{"foo":1}')).toThrow(/ICE JSON/);
  });

  it('saves, loads, clears, and tolerates blocked localStorage', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });
    const raw = JSON.stringify([{ urls: 'stun:stun.miwifi.com:3478' }]);
    expect(saveCustomIceJson(raw)).toEqual({ stun: ['stun:stun.miwifi.com:3478'], turn: [] });
    expect(store.get(CUSTOM_ICE_STORAGE_KEY)).toBe(raw);
    expect(loadCustomIceJson()).toBe(raw);
    saveCustomIceJson('');
    expect(store.has(CUSTOM_ICE_STORAGE_KEY)).toBe(false);

    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
    });
    expect(loadCustomIceJson()).toBe('');
    expect(() => saveCustomIceJson(raw)).not.toThrow();
  });
});

describe('Turing Fog moved from Toolbar into Settings with Diagnostics', () => {
  it('removes 显示身份 / 隐藏身份 / Hide roles from Toolbar', () => {
    const toolbar = readSrc('src/ui/Toolbar.tsx');
    expect(toolbar).not.toContain('显示身份');
    expect(toolbar).not.toContain('隐藏身份');
    expect(toolbar).not.toContain('Hide roles');
    expect(toolbar).not.toContain('chooseFog');
  });

  it('renders clear Turing Fog toggle and ConnectionDiagnostics in Settings', () => {
    const viewSettings = readSrc('src/ui/settings/ViewSettings.tsx');
    const networkSettings = readSrc('src/ui/settings/NetworkSettings.tsx');
    const diagnostics = readSrc('src/ui/settings/ConnectionDiagnostics.tsx');

    expect(viewSettings).toContain("t('图灵迷雾（隐藏人类 / AI 身份标签）')");
    expect(viewSettings).toContain('checked={isTuring}');
    expect(viewSettings).toContain('chooseFog(e.target.checked)');
    expect(viewSettings).toContain('<ConnectionDiagnostics compact />');

    expect(networkSettings).toContain('<ConnectionDiagnostics />');
    expect(networkSettings).toContain('saveCustomIceJson');
    expect(diagnostics).toContain("t('网络诊断')");
    expect(diagnostics).toContain("t('检测到严格 NAT 或跨网受限，尝试切换网络或配置 TURN 中继')");
  });

  it('updates isTuring store flag when chooseFog is toggled', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });
    const prev = useTownStore.getState().isTuring;
    chooseFog(true);
    expect(useTownStore.getState().isTuring).toBe(true);
    expect(store.get('tabtown-fog')).toBe('on');
    chooseFog(false);
    expect(useTownStore.getState().isTuring).toBe(false);
    expect(store.get('tabtown-fog')).toBe('off');
    chooseFog(prev);
  });

  it('provides EN translations for all new Turing Fog & diagnostics strings', () => {
    const required = [
      '图灵迷雾',
      '图灵迷雾（隐藏人类 / AI 身份标签）',
      '网络诊断',
      '正常',
      '受限',
      '异常',
      '信令状态',
      'WebRTC 直连',
      'ICE / NAT 状态',
      '已发现公网地址（srflx）',
      '仅局域网候选（host）',
      'WebRTC 被浏览器拦截',
      '正在探测…',
      '检测到严格 NAT 或跨网受限，尝试切换网络或配置 TURN 中继',
      '暂时没有可用的信令服务器，正在自动退避重连',
      '浏览器拦截了 WebRTC 直连，请关闭防泄露扩展或配置 TURN',
      '节点握手超时，可能是双方都处于严格 NAT 后，请配置 TURN 中继',
      '网络与 TURN 配置',
      '自定义 TURN / ICE 服务器（JSON，仅存本机）',
      'ICE JSON 格式无效，请填写包含 urls 的数组或 { iceServers: [...] }',
    ];
    for (const key of required) {
      expect(EN[key], `Missing EN key: ${key}`).toBeTruthy();
    }
  });
});
