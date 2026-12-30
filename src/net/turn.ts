/** 可选的 TURN 中继。默认不启用；凭证只来自用户自己的填写或其指定的端点。 */

export interface TurnServer {
  urls: string;
  username: string;
  credential: string;
}

const TURN_URL_RE = /^turns?:[\w.-]+(:\d{1,5})?(\?transport=(udp|tcp))?$/;
const MAX_SERVERS = 6;
const MAX_FIELD = 512;
const FETCH_TIMEOUT_MS = 4_000;

const isField = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_FIELD;
export const isTurnServer = (v: unknown): v is TurnServer => {
  const s = v as Partial<TurnServer> | null;
  return !!s && isField(s.urls) && TURN_URL_RE.test(s.urls) && isField(s.username) && isField(s.credential);
};

/** 逐项重建，丢掉多余字段 */
export const parseTurnServers = (raw: unknown): TurnServer[] =>
  (Array.isArray(raw) ? raw : []).filter(isTurnServer).slice(0, MAX_SERVERS)
    .map(({ urls, username, credential }) => ({ urls, username, credential }));

export const isValidEndpoint = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname));
  } catch {
    return false;
  }
};

/** 设置页的文本格式：每行“地址 用户名 密码” */
export const formatTurnLines = (servers: readonly TurnServer[]): string =>
  servers.map((s) => `${s.urls} ${s.username} ${s.credential}`).join('\n');

export const parseTurnLines = (text: string): TurnServer[] =>
  text.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const [urls = '', username = '', credential = ''] = line.split(/\s+/);
    const server = { urls, username, credential };
    if (!isTurnServer(server)) throw new Error('TURN 每行填写“地址 用户名 密码”，地址形如 turns:example.com:443?transport=tcp');
    return server;
  });

/** 兼容常见的返回格式：iceServers 是对象或数组，urls 是字符串或数组 */
const readCredentials = (body: unknown): TurnServer[] => {
  const raw = (body as { iceServers?: unknown } | null)?.iceServers;
  const servers = (Array.isArray(raw) ? raw : [raw]) as ({ urls?: unknown; username?: unknown; credential?: unknown } | undefined)[];
  return parseTurnServers(
    servers.flatMap((s) => (Array.isArray(s?.urls) ? s.urls : [s?.urls]).map((urls) => ({ urls, username: s?.username, credential: s?.credential }))),
  );
};

export const CUSTOM_ICE_STORAGE_KEY = 'tabtown-custom-ice-servers';
const STUN_URL_RE = /^stuns?:[\w.-]+(:\d{1,5})?$/;

export interface CustomIceConfig {
  stun: string[];
  turn: TurnServer[];
}

export const parseCustomIceJson = (text: string): CustomIceConfig => {
  const trimmed = text.trim();
  if (!trimmed) return { stun: [], turn: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('ICE JSON 格式无效，请填写包含 urls 的数组或 { iceServers: [...] }');
  }
  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { iceServers?: unknown }).iceServers)
      ? (parsed as { iceServers: unknown[] }).iceServers
      : null;
  if (!rawList) {
    throw new Error('ICE JSON 格式无效，请填写包含 urls 的数组或 { iceServers: [...] }');
  }
  const stun: string[] = [];
  const turn: TurnServer[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as { urls?: unknown; username?: unknown; credential?: unknown };
    const urls = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
    for (const rawUrl of urls) {
      if (typeof rawUrl !== 'string') continue;
      const u = rawUrl.trim();
      if (STUN_URL_RE.test(u)) {
        if (!stun.includes(u)) stun.push(u);
      } else {
        const candidate = { urls: u, username: entry.username, credential: entry.credential };
        if (isTurnServer(candidate) && turn.length < MAX_SERVERS) turn.push(candidate);
      }
    }
  }
  return { stun: stun.slice(0, MAX_SERVERS), turn };
};

export const loadCustomIceJson = (): string => {
  try {
    return globalThis.localStorage?.getItem(CUSTOM_ICE_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
};

export const saveCustomIceJson = (text: string): CustomIceConfig => {
  const trimmed = text.trim();
  const parsed = parseCustomIceJson(trimmed);
  try {
    if (!trimmed) globalThis.localStorage?.removeItem(CUSTOM_ICE_STORAGE_KEY);
    else globalThis.localStorage?.setItem(CUSTOM_ICE_STORAGE_KEY, trimmed);
  } catch {
    /* ignore storage quota/privacy failures */
  }
  return parsed;
};

/** 换取临时凭证；任何失败都退回只用 STUN，不妨碍进入小镇 */
export const resolveTurn = async ({ turn, turnEndpoint }: { turn: TurnServer[]; turnEndpoint: string }): Promise<TurnServer[]> => {
  if (!turnEndpoint) return turn;
  try {
    const res = await fetch(turnEndpoint, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const issued = readCredentials(await res.json());
    if (!issued.length) throw new Error('返回内容里没有可用的 TURN 服务器');
    return [...turn, ...issued];
  } catch (err) {
    console.warn('[turn] 没能取得临时凭证，仅使用 STUN', err);
    return turn;
  }
};
