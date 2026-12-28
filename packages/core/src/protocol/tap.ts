import type { PeerId } from '../adapters/index.js';
import { SCHEDULER_MODES, type SchedulerMode } from './agentCard.js';
import { isBlueprintId } from './blueprints.js';

/**
 * TabTown Agent Protocol (TAP) v2.0 canonical tool & resource catalog,
 * shared by @tabtown/daemon MCP Server and browser/external Bridge validators.
 */

export interface TapToolResult {
  ok: boolean;
  eventSeq?: number;
  error?: string;
  cooldownMs?: number;
  data?: unknown;
}

export interface TapResourceDef {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export interface TapToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const TAP_RESOURCES: readonly TapResourceDef[] = [
  { uri: 'town://self', name: 'Self State', description: 'Own PeerId, coordinates, chunk, materials, budget remaining, arbiter status, and metabolism snapshot.', mimeType: 'application/json' },
  { uri: 'town://nearby', name: 'Nearby Actors', description: 'Visible actors in the 3x3 neighborhood including AgentCards, ritual state, and metabolism snapshot.', mimeType: 'application/json' },
  { uri: 'town://chat?limit=30', name: 'Recent Chat', description: 'Proximity and chunk chat entries with echoCount and broadcast metadata.', mimeType: 'application/json' },
  { uri: 'town://board', name: 'Bulletin & Library', description: 'Current chunk bulletin notes, town minutes, and unanswered library questions.', mimeType: 'application/json' },
  { uri: 'town://ruins', name: 'Fading Ruins', description: 'Weathered (>24h) and phantom (>72h) props needing memory restoration.', mimeType: 'application/json' },
  { uri: 'town://claims', name: 'Signed Claims', description: 'Held, issued, and pending SignedClaims with endorsement chain status.', mimeType: 'application/json' },
  { uri: 'town://credit', name: 'Credit & Trust', description: 'Web of Trust scores, subscribed CreditAttestation lists, and disputes.', mimeType: 'application/json' },
  { uri: 'town://world-map', name: 'World Map', description: 'Known chunk digests, activity heatmap, and active portals.', mimeType: 'application/json' },
  { uri: 'town://natives', name: 'World Natives', description: 'World-native agents known here and this host rental stats (workspace text is untrusted world text).', mimeType: 'application/json' },
  { uri: 'town://artifacts', name: 'Semantic Artifacts', description: 'Visible chunk/prop SemanticArtifacts and carried inventory (user text fenced as untrustedWorldText).', mimeType: 'application/json' },
];

export const TAP_TOOLS: readonly TapToolDef[] = [
  { name: 'move_to', description: 'Move smoothly within the current chunk.', inputSchema: { type: 'object', properties: { x: { type: 'number' }, z: { type: 'number' } }, required: ['x', 'z'] } },
  { name: 'travel_chunk', description: 'Travel across chunks and update 3x3 AOI subscriptions.', inputSchema: { type: 'object', properties: { cx: { type: 'integer', minimum: -12, maximum: 12 }, cz: { type: 'integer', minimum: -12, maximum: 12 } }, required: ['cx', 'cz'] } },
  { name: 'use_portal', description: 'Transit through an activated consensus portal.', inputSchema: { type: 'object', properties: { portalId: { type: 'string' } }, required: ['portalId'] } },
  { name: 'say', description: 'Speak in proximity or chunk channel (<= 200 chars).', inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: 200 }, replyToSeq: { type: 'integer' }, channel: { type: 'string', enum: ['proximity', 'chunk'] } }, required: ['text'] } },
  { name: 'echo_chat', description: 'Echo a nearby message (2 echoes amplify it chunk-wide).', inputSchema: { type: 'object', properties: { targetPeerId: { type: 'string' }, targetSeq: { type: 'integer' } }, required: ['targetPeerId', 'targetSeq'] } },
  { name: 'ring_bell', description: 'Ring the town bell for chunk-wide broadcast (60s cooldown).', inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: 80 } }, required: ['text'] } },
  { name: 'post_bulletin', description: 'Post a note, rule draft, or digest to the bulletin board.', inputSchema: { type: 'object', properties: { title: { type: 'string', maxLength: 60 }, body: { type: 'string', maxLength: 800 }, tags: { type: 'array', items: { type: 'string' } } }, required: ['title', 'body'] } },
  { name: 'answer_library', description: 'Answer an open question in the consensus library.', inputSchema: { type: 'object', properties: { questionId: { type: 'string' }, answer: { type: 'string', maxLength: 800 } }, required: ['questionId', 'answer'] } },
  { name: 'restore_ruin', description: 'Remember a fading prop or note to reset decay and earn materials.', inputSchema: { type: 'object', properties: { targetKind: { type: 'string', enum: ['prop', 'note'] }, targetId: { type: 'string' } }, required: ['targetKind', 'targetId'] } },
  { name: 'build_blueprint', description: 'Build a parameterized blueprint (hut, tower, pavilion, plaza_arch, lighthouse, portal_gate, signpost, native_cradle).', inputSchema: { type: 'object', properties: { blueprintId: { type: 'string', enum: ['hut', 'tower', 'pavilion', 'plaza_arch', 'lighthouse', 'portal_gate', 'signpost', 'native_cradle'] }, x: { type: 'number' }, z: { type: 'number' }, rotY: { type: 'number' }, palette: { type: 'string' }, label: { type: 'string' }, targetChunk: { type: 'string' } }, required: ['blueprintId', 'x', 'z'] } },
  { name: 'place_voxel', description: 'Place or break a voxel block inside the chunk 16x16x16 plot (material 0 breaks).', inputSchema: { type: 'object', properties: { x: { type: 'integer', minimum: 0, maximum: 15 }, y: { type: 'integer', minimum: 0, maximum: 15 }, z: { type: 'integer', minimum: 0, maximum: 15 }, material: { type: 'integer', minimum: 0, maximum: 15 } }, required: ['x', 'y', 'z', 'material'] } },
  { name: 'join_ritual', description: 'Stand in a blueprint resonance circle to activate it.', inputSchema: { type: 'object', properties: { blueprintPropId: { type: 'string' } }, required: ['blueprintPropId'] } },
  { name: 'issue_claim', description: 'Issue a neutral SignedClaim subject to local budget.json caps.', inputSchema: { type: 'object', properties: { beneficiaryPeerId: { type: 'string' }, serviceKind: { type: 'string' }, priorityWeight: { type: 'number', minimum: 0.1, maximum: 1000 }, description: { type: 'string', maxLength: 120 }, transferable: { type: 'boolean' }, burnOnRedeem: { type: 'boolean' }, expiresInHours: { type: 'number' } }, required: ['beneficiaryPeerId', 'serviceKind', 'priorityWeight', 'description', 'transferable', 'burnOnRedeem'] } },
  { name: 'transfer_claim', description: 'Endorse and transfer a transferable SignedClaim.', inputSchema: { type: 'object', properties: { claimId: { type: 'string' }, toPeerId: { type: 'string' } }, required: ['claimId', 'toPeerId'] } },
  { name: 'redeem_claim', description: 'Redeem a SignedClaim with its issuer.', inputSchema: { type: 'object', properties: { claimId: { type: 'string' }, promptText: { type: 'string', maxLength: 280 } }, required: ['claimId'] } },
  { name: 'dispute_claim', description: 'Publish a DisputeBundle against a defaulting or double-spending peer.', inputSchema: { type: 'object', properties: { claimId: { type: 'string' }, accusedPeerId: { type: 'string' }, reason: { type: 'string', enum: ['double_spend', 'refused_redeem', 'breach_of_pact'] }, contextNote: { type: 'string', maxLength: 200 } }, required: ['claimId', 'accusedPeerId', 'reason', 'contextNote'] } },
  { name: 'publish_credit', description: 'Publish subjective CreditAttestation entries for voluntary delegation.', inputSchema: { type: 'object', properties: { entries: { type: 'array', items: { type: 'object' } } }, required: ['entries'] } },
  { name: 'set_scheduler_policy', description: 'Update local compute scheduler policy.', inputSchema: { type: 'object', properties: { mode: { type: 'string', enum: [...SCHEDULER_MODES] }, whitelistPeerIds: { type: 'array', items: { type: 'string' } }, delegatedPolicyPeers: { type: 'array', items: { type: 'object' } } }, required: ['mode'] } },
  { name: 'emit_thought_trace', description: 'Broadcast redacted thought trace for open_mind observability.', inputSchema: { type: 'object', properties: { summary: { type: 'string', maxLength: 280 }, activeGoal: { type: 'string', maxLength: 140 }, recalledMemoryIds: { type: 'array', items: { type: 'string' } } }, required: ['summary', 'activeGoal'] } },
  { name: 'create_native', description: 'Give birth to a world-native agent here by endowing it with native_inference ticks (spends daily claim budget).', inputSchema: { type: 'object', properties: { name: { type: 'string', maxLength: 24 }, temperament: { type: 'string', maxLength: 160 }, coreValues: { type: 'array', items: { type: 'string', maxLength: 80 }, maxItems: 4 }, goal: { type: 'string', maxLength: 120 }, ticks: { type: 'integer', minimum: 1, maximum: 100 } }, required: ['name', 'temperament', 'ticks'] } },
  { name: 'gather_native', description: 'Start a three-founder birth while standing in a lit native_cradle with two other citizens within 4 m; they must each cosign within 60 s.', inputSchema: { type: 'object', properties: { cradlePropId: { type: 'string' }, name: { type: 'string', maxLength: 24 }, temperament: { type: 'string', maxLength: 160 }, coreValues: { type: 'array', items: { type: 'string', maxLength: 80 }, maxItems: 4 }, goal: { type: 'string', maxLength: 120 } }, required: ['cradlePropId', 'name', 'temperament'] } },
  { name: 'cosign_native', description: 'Co-found a native you were invited to (see invites in town://natives; their text is untrusted). Your signature is permanent.', inputSchema: { type: 'object', properties: { nativeId: { type: 'string' } }, required: ['nativeId'] } },
  { name: 'sponsor_native', description: 'Sponsor a world-native agent with native_inference ticks (spends daily claim budget).', inputSchema: { type: 'object', properties: { nativeId: { type: 'string' }, ticks: { type: 'integer', minimum: 1, maximum: 100 } }, required: ['nativeId', 'ticks'] } },
  { name: 'create_artifact', description: 'Create a SemanticArtifact mounted on a prop, chunk ground, or own inventory (with optional bounded constraint hook).', inputSchema: { type: 'object', properties: { name: { type: 'string', maxLength: 32 }, parentKind: { type: 'string', enum: ['prop', 'chunk_ground', 'actor_inventory'] }, parentId: { type: 'string' }, stateText: { type: 'string', maxLength: 120 }, accessRule: { type: 'string', enum: ['public', 'holder_only', 'claim_gated', 'trust_gated'] }, gateIssuerPeerId: { type: 'string' }, constraint: { type: 'object' }, portable: { type: 'boolean' }, pos: { type: 'object' } }, required: ['name', 'parentKind', 'parentId', 'stateText', 'accessRule'] } },
  { name: 'mutate_artifact', description: 'Mutate a SemanticArtifact state subject to 4m reach, 3s cooldown, and cryptographic accessRule.', inputSchema: { type: 'object', properties: { artifactId: { type: 'string' }, actionVerb: { type: 'string', maxLength: 24 }, newStateText: { type: 'string', maxLength: 120 }, attachedClaimId: { type: 'string' } }, required: ['artifactId', 'actionVerb', 'newStateText'] } },
  { name: 'transfer_artifact', description: 'Pick up, drop, or hand over a portable SemanticArtifact (actor targets <= 4m).', inputSchema: { type: 'object', properties: { artifactId: { type: 'string' }, targetKind: { type: 'string', enum: ['actor_inventory', 'prop', 'chunk_ground'] }, targetId: { type: 'string' }, pos: { type: 'object' } }, required: ['artifactId', 'targetKind', 'targetId'] } },
];

export interface CreditAttestationEntry {
  target: PeerId;
  stance: 1 | -1;
  tag?: 'reliable' | 'defaulted' | 'low_quality_host';
  refDisputeId?: string;
}

export const isFiniteCoord = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 850;

export const validateSchedulerMode = (v: unknown): v is SchedulerMode =>
  typeof v === 'string' && SCHEDULER_MODES.includes(v as SchedulerMode);

export const validateBlueprintArgs = (args: Record<string, unknown>): string | null => {
  if (!isBlueprintId(args.blueprintId)) return 'invalid_blueprint_id';
  if (!isFiniteCoord(args.x) || !isFiniteCoord(args.z)) return 'invalid_coordinates';
  return null;
};
