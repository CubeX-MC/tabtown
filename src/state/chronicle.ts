/**
 * Pure Read-Only Town Chronicle aggregator (AT Protocol read/write separation).
 * Never mutates Yjs state; derives a deduplicated, verified human-readable feed.
 *
 * P1-23: entries store a structured `kind` + `params`; the visible summary and actor label
 * are produced through `t(...)` at display/export time, so switching language never leaves
 * hard-coded English sentences or internal labels (e.g. `creations`) in the drawer.
 */
import {
  dedupeChronicle,
  type ChronicleCategory,
  type ChronicleEntry,
} from '../../packages/core/src/protocol/chronicle';
import type { BallotPoll, BallotTally } from '../../packages/core/src/protocol/commitReveal';
import type { ChunkCheckpoint } from '../../packages/core/src/protocol/checkpoint';
import { CROP_CONFIGS } from '../../packages/core/src/protocol/farming';
import { ANIMAL_SPECS } from '../../packages/core/src/protocol/ecology';
import type { IncidentEvidence, PlacedProp, SemanticArtifact, WorldLogEntry } from '../types/protocol';
import { PREFABS } from '../types/world';
import { lang, t } from '../i18n';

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

export type ChronicleCopyKind =
  | 'artifact_changed' | 'artifact_placed' | 'prop_built' | 'world_log' | 'incident'
  | 'ballot_tallied' | 'ballot_open' | 'checkpoint' | 'crop_harvest' | 'animal_born'
  | 'relic_archived' | 'relic_pointer' | 'relic_rediscovered';

const incidentLabel = (kind: string): string => {
  switch (kind) {
    case 'strike': return t('击打');
    case 'damage_prop': return t('损坏物件');
    case 'pilfer': return t('偷拿');
    default: return t('事件');
  }
};

const cropLabel = (type: string): string => {
  const cfg = (CROP_CONFIGS as Record<string, { labelZh: string; labelEn: string } | undefined>)[type];
  return cfg ? (lang === 'en' ? cfg.labelEn : cfg.labelZh) : t('作物');
};

const animalLabel = (species: string): string => {
  const spec = (ANIMAL_SPECS as Record<string, { labelZh: string; labelEn: string } | undefined>)[species];
  return spec ? (lang === 'en' ? spec.labelEn : spec.labelZh) : t('动物');
};

const relicKindLabel = (kind: string): string => {
  if (kind === 'midi') return t('黑胶唱片');
  if (kind === 'pointer') return t('外链');
  return t('文本档案');
};

/** Translate a stored chronicle entry using its structured kind+params (falls back to `summary`). */
export const localizeChronicleEntry = (entry: ChronicleEntry): ChronicleEntry => {
  const p = entry.params ?? {};
  const str = (key: string): string => String(p[key] ?? '');
  const num = (key: string): number => Number(p[key] ?? 0);
  let summary = entry.summary;
  let actorName = entry.actorName;
  switch (entry.kind) {
    case 'artifact_changed':
      summary = t('{0}：{1}', str('name'), str('state'));
      break;
    case 'artifact_placed':
      summary = t('放置了「{0}」', str('name'));
      break;
    case 'prop_built':
      summary = p.label ? t('建造了{0}「{1}」', str('name'), str('label')) : t('建造了{0}', str('name'));
      break;
    case 'world_log':
      summary = str('text');
      break;
    case 'incident':
      summary = t('{0}：{1}', incidentLabel(str('incidentKind')), str('detail'));
      break;
    case 'ballot_tallied':
      summary = t('公投「{0}」 → {1}（已揭 {2}/{3} 票）', str('question'), str('winners'), num('revealed'), num('sealed'));
      break;
    case 'ballot_open':
      summary = t('公投「{0}」（已密封 {1} 票）', str('question'), num('sealed'));
      break;
    case 'checkpoint':
      summary = t('{0} 第 {1} 期检查点 · {2} 项 · {3}…', str('chunk'), num('epoch'), num('items'), str('root'));
      break;
    case 'crop_harvest':
      summary = t('收获了{0}', cropLabel(str('cropType')));
      break;
    case 'animal_born':
      summary = t('一只{0}在 {1} 草地出生了', animalLabel(str('species')), str('chunk'));
      break;
    case 'relic_archived':
      summary = t('归档了{0}“{1}”', relicKindLabel(str('relicKind')), str('title'));
      break;
    case 'relic_pointer':
      summary = t('验证了“{0}”的外部指针', str('title'));
      break;
    case 'relic_rediscovered':
      summary = t('重新发现了失落媒体“{0}”（#{1}）', str('title'), str('cid'));
      break;
    default:
      break;
  }
  const actorKey = str('actorKey');
  if (actorKey === 'ecology') actorName = t('生态');
  else if (actorKey === 'archive') actorName = t('档案馆');
  else if (actorKey === 'consensus') actorName = t('共识');
  else if (actorKey === 'system') actorName = t('系统');
  return summary === entry.summary && actorName === entry.actorName ? entry : { ...entry, summary, actorName };
};

/** Localize every entry for the UI/export (keeps structured kind+params for JSON consumers). */
export const localizeChronicleEntries = (entries: readonly ChronicleEntry[]): ChronicleEntry[] =>
  entries.map(localizeChronicleEntry);

type DraftEntry = Omit<ChronicleEntry, 'summary'> & { summary?: string };

export const buildChronicleEntries = (source: ChronicleSourceState, maxEntries = 200): ChronicleEntry[] => {
  const entries: ChronicleEntry[] = [];
  const push = (draft: DraftEntry) => {
    entries.push(localizeChronicleEntry({ summary: '', ...draft } as ChronicleEntry));
  };

  for (const a of source.artifacts) {
    if (a.lastMutatedAt > 0 && a.stateText) {
      push({
        id: `art:${a.artifactId}:${a.lastMutatedAt}`,
        ts: a.lastMutatedAt,
        category: a.catalogId === 'ballot_box' ? 'civic' : 'creations',
        actorMasterId: a.holderPeerId,
        actorName: a.lastActorName || `${a.holderPeerId.slice(0, 8)}`,
        kind: 'artifact_changed',
        params: { name: a.name, state: a.stateText },
        verified: true,
        refId: a.artifactId,
      });
    } else if (a.createdAt > 0) {
      push({
        id: `art-new:${a.artifactId}`,
        ts: a.createdAt,
        category: 'creations',
        actorMasterId: a.creatorPeerId,
        actorName: a.lastActorName || `${a.creatorPeerId.slice(0, 8)}`,
        kind: 'artifact_placed',
        params: { name: a.name },
        verified: true,
        refId: a.artifactId,
      });
    }
  }

  for (const p of source.props) {
    if (p.createdAt > 0 && p.createdAt < Number.MAX_SAFE_INTEGER) {
      const prefab = (PREFABS as Record<string, { name: string } | undefined>)[p.prefabId];
      push({
        id: `prop:${p.id}`,
        ts: p.createdAt,
        category: 'creations',
        actorMasterId: p.creatorPeerId,
        actorName: p.creatorPeerId.slice(0, 8),
        kind: 'prop_built',
        params: { name: prefab?.name ?? t('物件'), ...(p.label ? { label: p.label } : {}) },
        verified: true,
        refId: p.id,
      });
    }
  }

  for (const log of source.worldLog) {
    push({
      id: `log:${log.id}`,
      ts: log.createdAt,
      category: 'social',
      actorMasterId: log.authorPeerId,
      actorName: log.authorPeerId.slice(0, 8),
      kind: 'world_log',
      params: { text: log.text },
      verified: true,
      refId: log.id,
    });
  }

  for (const inc of source.incidents) {
    push({
      id: `inc:${inc.id}`,
      ts: inc.ts,
      category: 'social',
      actorMasterId: inc.perpetratorPeerId,
      actorName: inc.perpetratorPeerId.slice(0, 8),
      kind: 'incident',
      params: { incidentKind: inc.kind, detail: inc.detail },
      verified: Boolean(inc.eventSignature),
      refId: inc.id,
    });
  }

  for (const { poll, tally } of source.ballots) {
    const tallied = !!tally && tally.phase !== 'open_commit';
    push({
      id: `ballot:${poll.pollId}:${tally?.phase ?? 'open_commit'}:${tally?.revealedCount ?? 0}`,
      ts: tally?.phase === 'tallied' ? poll.revealDeadline : poll.createdAt,
      category: 'civic',
      actorMasterId: poll.creatorMasterId,
      actorName: poll.creatorMasterId.slice(0, 8),
      kind: tallied ? 'ballot_tallied' : 'ballot_open',
      params: tallied
        ? {
          question: poll.question,
          winners: tally!.winners.map((w) => poll.options[w] ?? `#${w}`).join(t('、')),
          revealed: tally!.revealedCount,
          sealed: tally!.sealedCount,
        }
        : { question: poll.question, sealed: tally?.sealedCount ?? 0 },
      verified: true,
      refId: poll.pollId,
    });
  }

  for (const cp of source.checkpoints) {
    const sigCount = Object.keys(cp.signatures).length;
    push({
      id: `cp:${cp.chunkKey}:${cp.epoch}:${cp.merkleRoot.slice(0, 12)}`,
      ts: cp.timestamp,
      category: 'checkpoints',
      actorMasterId: Object.keys(cp.signatures)[0] ?? 'system',
      actorName: '',
      kind: 'checkpoint',
      params: { actorKey: 'consensus', chunk: cp.chunkKey, epoch: cp.epoch, items: cp.itemCount, root: cp.merkleRoot.slice(0, 12) },
      verified: sigCount > 0,
      refId: cp.merkleRoot,
    });
  }

  for (const crop of source.crops ?? []) {
    if (!crop.lastHarvestedAt) continue;
    push({
      id: `crop:${crop.id}:${crop.lastHarvestedAt}`,
      ts: crop.lastHarvestedAt,
      category: 'creations',
      actorMasterId: 'ecology',
      actorName: '',
      kind: 'crop_harvest',
      params: { actorKey: 'ecology', cropType: crop.cropType },
      verified: true,
      refId: crop.id,
    });
  }
  for (const animal of source.animals ?? []) {
    if (animal.bornAt < 1_000) continue;
    if (animal.adultAt - animal.bornAt < 1_000) continue;
    push({
      id: `birth:${animal.id}`,
      ts: animal.bornAt,
      category: 'social',
      actorMasterId: 'ecology',
      actorName: '',
      kind: 'animal_born',
      params: { actorKey: 'ecology', species: animal.species, chunk: animal.chunkKey },
      verified: true,
      refId: animal.id,
    });
  }
  for (const relic of source.relics ?? []) {
    if (relic.createdAt > 0) {
      push({
        id: `relic:${relic.id}`,
        ts: relic.createdAt,
        category: 'creations',
        actorMasterId: relic.authorId,
        actorName: relic.authorName,
        kind: 'relic_archived',
        params: { relicKind: relic.kind, title: relic.title },
        verified: true,
        refId: relic.id,
      });
    }
    if (relic.pointerUri && relic.pointerVerifiedAt && relic.pointerVerifiedAt > relic.createdAt) {
      push({
        id: `relic-ptr:${relic.id}:${relic.pointerVerifiedAt}`,
        ts: relic.pointerVerifiedAt,
        category: 'social',
        actorMasterId: relic.authorId,
        actorName: relic.authorName,
        kind: 'relic_pointer',
        params: { title: relic.title },
        verified: true,
        refId: relic.id,
      });
    }
  }
  for (const ev of source.rediscoveredRelics ?? []) {
    push({
      id: `relic-rediscovered:${ev.id}`,
      ts: ev.ts,
      category: 'social',
      actorMasterId: 'system',
      actorName: '',
      kind: 'relic_rediscovered',
      params: { actorKey: 'archive', title: ev.title, cid: ev.cid.slice(0, 8) },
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
