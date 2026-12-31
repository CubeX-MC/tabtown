import type { NativeGenesisCore } from '../../packages/core/src/protocol/v2_2';
import type { ChunkKey, PeerId } from '../types/protocol';

/** 别人请我一起唤生；要我亲手点同意才签名 */
export interface CradleInvite {
  from: PeerId;
  cradleId: string;
  genesisCore: NativeGenesisCore;
  initialGoal: string;
  chunk: ChunkKey;
  expiresAt: number;
}
