/**
 * 直连能力自检：收集一次 ICE 候选，看这台设备能不能被别人连上。
 * 只看候选的类型，不读取、不保存也不上报其中的地址。
 */
export type Reach =
  /** 还没有结论 */
  | 'unknown'
  /** 有公网或中继候选，具备直连条件 */
  | 'open'
  /** 只有内网候选：UDP 被防火墙、VPN 拦截，或 STUN 全部不可达 */
  | 'local'
  /** 一个候选都没有：浏览器或扩展开启了严格的 WebRTC 防泄露 */
  | 'hidden';

/** 直连不成时的归因；none 表示没有需要提示的问题 */
export type Trouble = 'none' | 'hidden' | 'local' | 'peer';

const GATHER_TIMEOUT_MS = 6_000;

export const classifyCandidates = (types: readonly (string | null)[]): Reach => {
  if (types.some((t) => t === 'srflx' || t === 'prflx' || t === 'relay')) return 'open';
  return types.length ? 'local' : 'hidden';
};

/** 没有直连上任何人时，说清楚问题出在哪一边 */
export const diagnose = (reach: Reach, isStuck: boolean, directPeers: number): Trouble => {
  if (directPeers > 0) return 'none';
  if (reach === 'hidden') return 'hidden'; // 必然连不上，不必等到遇见人
  if (!isStuck) return 'none';
  return reach === 'local' ? 'local' : 'peer';
};

export const probeReach = async (iceServers: RTCIceServer[]): Promise<Reach> => {
  if (typeof RTCPeerConnection === 'undefined') return 'hidden';
  const pc = new RTCPeerConnection({ iceServers });
  const types: (string | null)[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const finished = new Promise<boolean>((resolve) => {
      pc.onicecandidate = ({ candidate }) => {
        if (!candidate) return resolve(true);
        if (candidate.candidate) types.push(candidate.type);
        if (classifyCandidates(types) === 'open') resolve(true);
      };
      timer = setTimeout(() => resolve(false), GATHER_TIMEOUT_MS);
    });
    pc.createDataChannel('probe');
    await pc.setLocalDescription(await pc.createOffer());
    const isComplete = await finished;
    // 超时且一无所获时无法断定原因，宁可不下结论
    return !isComplete && !types.length ? 'unknown' : classifyCandidates(types);
  } catch (err) {
    console.warn('[net] 直连自检失败', err);
    return 'unknown';
  } finally {
    clearTimeout(timer);
    pc.onicecandidate = null;
    pc.close();
  }
};
