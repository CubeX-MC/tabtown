/**
 * Pure Read-Only Town Chronicle aggregator (AT Protocol read/write separation).
 * Never mutates Yjs state; derives a deduplicated, verified human-readable feed.
 */
import {
  dedupeChronicle,
  type ChronicleCategory,
  type ChronicleEntry,
} from '../../packages/core/src/protocol/chronicle';
import type { BallotPoll, BallotTally } from '../../packages/core/src/protocol/commitReveal';
import type { ChunkCheckpoint } from '../../packages/core/src/protocol/checkpoint';
import type { IncidentEvidence, PlacedProp, SemanticArtifact, WorldLogEntry } from '../types/protocol';

export interface ChronicleSourceState {
  artifacts: readonly SemanticArtifact[];
  props: readonly PlacedProp[];
  worldLog: readonly WorldLogEntry[];
  incidents: readonly IncidentEvidence[];
  ballots: readonly { poll: BallotPoll; tally?: BallotTally }[];
  checkpoints: readonly ChunkCheckpoint[];
  crops?: readonly { id: string; lastHarvestedAt?: number; cropType: string }[];
  animals?: readonly { id: string; species: string; bornAt: number; chunkKey: string; adultAt: number }[];
  relics?: readonly { id: string; title: string; kind: string; authorId: string; authorName: string; createdAt: number; pointerUri?: string; pointerVerifiedAt?: number }[];
  rediscoveredRelics?: readonly { id: string; cid: string; title: string; ts: number }[];
}

export const buildChronicleEntries = (source: ChronicleSourceState, maxEntries = 200): ChronicleEntry[] => {
  const entries: ChronicleEntry[] = [];

  for (const a of source.artifacts) {
    if (a.lastMutatedAt > 0 && a.stateText) {
      entries.push({
        id: `art:${a.artifactId}:${a.lastMutatedAt}`,
        ts: a.lastMutatedAt,
        category: a.catalogId === 'ballot_box' ? 'civic' : 'creations',
        actorMasterId: a.holderPeerId,
        actorName: a.lastActorName || `${a.holderPeerId.slice(0, 8)}`,
        summary: `${a.name}: ${a.stateText}`,
        verified: true,
        refId: a.artifactId,
      });
    } else if (a.createdAt > 0) {
      entries.push({
        id: `art-new:${a.artifactId}`,
        ts: a.createdAt,
        category: 'creations',
        actorMasterId: a.creatorPeerId,
        actorName: a.lastActorName || `${a.creatorPeerId.slice(0, 8)}`,
        summary: `Placed ${a.name}`,
        verified: true,
        refId: a.artifactId,
      });
    }
  }

  for (const p of source.props) {
    if (p.createdAt > 0 && p.createdAt < Number.MAX_SAFE_INTEGER) {
      entries.push({
        id: `prop:${p.id}`,
        ts: p.createdAt,
        category: 'creations',
        actorMasterId: p.creatorPeerId,
        actorName: p.creatorPeerId.slice(0, 8),
        summary: `Built ${p.prefabId}${p.label ? ` “${p.label}”` : ''}`,
        verified: true,
        refId: p.id,
      });
    }
  }

  for (const log of source.worldLog) {
    entries.push({
      id: `log:${log.id}`,
      ts: log.createdAt,
      category: 'social',
      actorMasterId: log.authorPeerId,
      actorName: log.authorPeerId.slice(0, 8),
      summary: log.text,
      verified: true,
      refId: log.id,
    });
  }

  for (const inc of source.incidents) {
    entries.push({
      id: `inc:${inc.id}`,
      ts: inc.ts,
      category: 'social',
      actorMasterId: inc.perpetratorPeerId,
      actorName: inc.perpetratorPeerId.slice(0, 8),
      summary: `${inc.kind}: ${inc.detail}`,
      verified: Boolean(inc.eventSignature),
      refId: inc.id,
    });
  }

  for (const { poll, tally } of source.ballots) {
    const summary = tally && tally.phase !== 'open_commit' && tally.winners.length > 0
      ? `Poll “${poll.question}” → ${tally.winners.map((w) => poll.options[w] ?? `#${w}`).join(', ')} (${tally.revealedCount}/${tally.sealedCount} revealed)`
      : `Poll “${poll.question}” (${tally?.sealedCount ?? 0} sealed)`;
    entries.push({
      id: `ballot:${poll.pollId}:${tally?.phase ?? 'open_commit'}:${tally?.revealedCount ?? 0}`,
      ts: tally?.phase === 'tallied' ? poll.revealDeadline : poll.createdAt,
      category: 'civic',
      actorMasterId: poll.creatorMasterId,
      actorName: poll.creatorMasterId.slice(0, 8),
      summary,
      verified: true,
      refId: poll.pollId,
    });
  }

  for (const cp of source.checkpoints) {
    const sigCount = Object.keys(cp.signatures).length;
    entries.push({
      id: `cp:${cp.chunkKey}:${cp.epoch}:${cp.merkleRoot.slice(0, 12)}`,
      ts: cp.timestamp,
      category: 'checkpoints',
      actorMasterId: Object.keys(cp.signatures)[0] ?? 'system',
      actorName: `Merkle ×${sigCount}`,
      summary: `${cp.chunkKey} epoch #${cp.epoch} · ${cp.itemCount} items · ${cp.merkleRoot.slice(0, 12)}…`,
      verified: sigCount > 0,
      refId: cp.merkleRoot,
    });
  }

  for (const crop of source.crops ?? []) {
    if (!crop.lastHarvestedAt) continue;
    entries.push({
      id: `crop:${crop.id}:${crop.lastHarvestedAt}`,
      ts: crop.lastHarvestedAt,
      category: 'creations',
      actorMasterId: 'ecology',
      actorName: 'Ecology',
      summary: crop.cropType === 'wheat' ? 'Bountiful wheat harvest' : `Harvested ${crop.cropType}`,
      verified: true,
      refId: crop.id,
    });
  }
  for (const animal of source.animals ?? []) {
    if (animal.bornAt < 1_000) continue;
    if (animal.adultAt - animal.bornAt < 1_000) continue;
    entries.push({
      id: `birth:${animal.id}`,
      ts: animal.bornAt,
      category: 'social',
      actorMasterId: 'ecology',
      actorName: 'Ecology',
      summary: `A baby ${animal.species} was born in the ${animal.chunkKey} meadow`,
      verified: true,
      refId: animal.id,
    });
  }
  for (const relic of source.relics ?? []) {
    if (relic.createdAt > 0) {
      entries.push({
        id: `relic:${relic.id}`,
        ts: relic.createdAt,
        category: 'creations',
        actorMasterId: relic.authorId,
        actorName: relic.authorName,
        summary: `Archived ${relic.kind} relic “${relic.title}”`,
        verified: true,
        refId: relic.id,
      });
    }
    if (relic.pointerUri && relic.pointerVerifiedAt && relic.pointerVerifiedAt > relic.createdAt) {
      entries.push({
        id: `relic-ptr:${relic.id}:${relic.pointerVerifiedAt}`,
        ts: relic.pointerVerifiedAt,
        category: 'social',
        actorMasterId: relic.authorId,
        actorName: relic.authorName,
        summary: `Verified external pointer for “${relic.title}”`,
        verified: true,
        refId: relic.id,
      });
    }
  }
  for (const ev of source.rediscoveredRelics ?? []) {
    entries.push({
      id: `relic-rediscovered:${ev.id}`,
      ts: ev.ts,
      category: 'social',
      actorMasterId: 'system',
      actorName: 'Archive',
      summary: `Rediscovered Lost Media “${ev.title}” (#${ev.cid.slice(0, 8)})`,
      verified: true,
      refId: ev.cid,
    });
  }

  return dedupeChronicle(entries, maxEntries);
};

export const filterChronicle = (
  entries: readonly ChronicleEntry[],
  category: 'all' | ChronicleCategory,
): ChronicleEntry[] => (category === 'all' ? [...entries] : entries.filter((e) => e.category === category));
