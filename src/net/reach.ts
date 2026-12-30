import {
  classifyCandidates,
  diagnose,
  summarizeConnectionDiagnostics,
  type ConnectionDiagnosticSummary,
  type DiagnosticHintCode,
  type Reach,
  type RelayCountSummary,
  type Trouble,
} from '../../packages/core/src/net/reach';

export {
  classifyCandidates,
  diagnose,
  summarizeConnectionDiagnostics,
  type ConnectionDiagnosticSummary,
  type DiagnosticHintCode,
  type Reach,
  type RelayCountSummary,
  type Trouble,
};

const GATHER_TIMEOUT_MS = 6_000;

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
