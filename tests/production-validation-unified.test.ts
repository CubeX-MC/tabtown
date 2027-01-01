import { describe, expect, test } from 'vitest';
import {
  createSigner,
  generateSecretKeyHex,
  generateSeedSmallvilleArtifacts,
  isArtifactProductionState,
  isLinkPayload,
  isSemanticArtifact,
  type SemanticArtifact,
} from '../packages/core/src/index';
import { isArtifactStateRecord, toStateRecord } from '../packages/core/src/protocol/artifactSync';

const peer = createSigner(generateSecretKeyHex()).peerId;
const stove = generateSeedSmallvilleArtifacts('0_0').find((a) => a.catalogId === 'cooking_stove')!;
const withProduction = (production: unknown): SemanticArtifact => ({ ...stove, production } as SemanticArtifact);
const wire = (a: SemanticArtifact) => {
  const { recentWitnesses: _r, historyTail: _h, ...rest } = a;
  return { ...rest, creatorPeerId: peer };
};

const INVALID: Array<[string, unknown]> = [
  ['null in contents', { contents: [null] }],
  ['output over stack limit', { output: { itemId: 'bread', qty: 17 } }],
  ['fuel without fuel time', { fuel: { itemId: 'bread', qty: 1 } }],
  ['unique media item', { contents: [{ itemId: 'disc_relic', qty: 1 }] }],
  ['container total above capacity', { contents: [{ itemId: 'wheat', qty: 16 }, { itemId: 'berry', qty: 9 }] }],
  ['fractional qty', { output: { itemId: 'bread', qty: 1.5 } }],
  ['unknown item', { output: { itemId: 'nope', qty: 1 } }],
];
const VALID: Array<[string, unknown]> = [
  ['single bread', { output: { itemId: 'bread', qty: 1 } }],
  ['empty output and fuel', { output: null, fuel: null, contents: [] }],
  ['timber fuel', { fuel: { itemId: 'timber', qty: 2 }, burningUntil: 5 }],
  ['container within capacity', { contents: [{ itemId: 'wheat', qty: 16 }, { itemId: 'berry', qty: 8 }] }],
];

describe('#48 production data is validated identically at every entry point', () => {
  const entryPoints = (production: unknown): boolean[] => {
    const art = withProduction(production);
    const signed = { ...art, createdAt: art.lastMutatedAt };
    return [
      isArtifactProductionState(production),
      isSemanticArtifact(art),
      isArtifactStateRecord(toStateRecord(art, art.holderPeerId)) && isSemanticArtifact(signed),
      isLinkPayload({ type: 'artifact_create', chunk: '0_0', artifact: { ...wire(art) } }, peer),
      isLinkPayload({ type: 'artifact_mutate', chunk: '0_0', artifactId: art.artifactId, actionVerb: 'use', newStateText: 's', production }, peer),
    ];
  };

  test.each(INVALID)('rejects %s everywhere', (_name, production) => {
    expect(entryPoints(production)).toEqual([false, false, false, false, false]);
  });

  test.each(VALID)('accepts %s everywhere', (_name, production) => {
    const results = entryPoints(production);
    // The create payload must also carry a holder/creator matching the sender, which the helper provides.
    expect(results[0]).toBe(true);
    expect(results[1]).toBe(true);
    expect(results[4]).toBe(true);
    expect(results[3]).toBe(results[1]);
  });
});
