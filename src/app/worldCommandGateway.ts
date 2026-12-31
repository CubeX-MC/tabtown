import {
  executeWorldCommand,
  validateWorldCommand,
  type WorldActorContext,
  type WorldCommand,
  type WorldCommandOutcome,
  type WorldCommandSnapshot,
} from '../../packages/core/src/protocol/commands';

/**
 * Browser-side entry adapters for the Phase P1.4 WorldCommand pipeline.
 * Human UI controls, locally hosted residents (including FSM/standard-brain puppets)
 * and Worker Agents all build a `WorldCommand` and route it through the SAME core
 * `validateWorldCommand` / `executeWorldCommand`. This module only tags which entry
 * produced the command so tests can assert all entries share identical authority.
 */
export type BrowserCommandEntry = 'human' | 'container_resident' | 'worker_agent';

export const browserCommandEntryOf = (
  actor: { id: string; kind?: string },
  selfId: string,
): BrowserCommandEntry => {
  if (actor.id === selfId) return 'human';
  return actor.kind === 'agent' ? 'worker_agent' : 'container_resident';
};

export interface BrowserCommandResult {
  entry: BrowserCommandEntry;
  outcome: WorldCommandOutcome;
}

export const runBrowserWorldCommand = (
  entry: BrowserCommandEntry,
  snapshot: WorldCommandSnapshot,
  ctx: WorldActorContext,
  cmd: WorldCommand,
): BrowserCommandResult => ({
  entry,
  outcome: executeWorldCommand(snapshot, ctx, cmd),
});

export const validateBrowserWorldCommand = (
  entry: BrowserCommandEntry,
  snapshot: WorldCommandSnapshot,
  ctx: WorldActorContext,
  cmd: WorldCommand,
): BrowserCommandResult => ({
  entry,
  outcome: validateWorldCommand(snapshot, ctx, cmd),
});
