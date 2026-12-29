/**
 * Spatial public Gramophone playback controller.
 * Driven purely by Yjs timestamp state (`evaluateGramophoneState`) + distance attenuation (4m..22m).
 * Never writes playback ticks to Yjs and handles browser autoplay restrictions gracefully.
 */
import { computeFadeForProfile } from '../../packages/core/src/protocol/fading';
import { evaluateGramophoneState, type GramophoneState } from '../../packages/core/src/protocol/stations';
import { createMidiPlayer, type MidiPlayer } from './midiPlayer';

export const GRAMOPHONE_FULL_DIST_M = 4;
export const GRAMOPHONE_MAX_DIST_M = 22;

export const gramophoneGainForDistance = (distM: number): number => {
  if (!Number.isFinite(distM) || distM <= GRAMOPHONE_FULL_DIST_M) return 1;
  if (distM >= GRAMOPHONE_MAX_DIST_M) return 0;
  const t = 1 - (distM - GRAMOPHONE_FULL_DIST_M) / (GRAMOPHONE_MAX_DIST_M - GRAMOPHONE_FULL_DIST_M);
  return Math.max(0, Math.min(1, t * t));
};

export interface GramophoneSnapshot {
  artifactId: string;
  x: number;
  z: number;
  state: GramophoneState;
}

export interface SpatialGramophoneController {
  sync: (
    playerPos: { x: number; z: number },
    gramophones: readonly GramophoneSnapshot[],
    fetchBytes: (cid: string) => Promise<Uint8Array | null>,
    nowMs?: number,
  ) => void;
  setMuted: (muted: boolean) => void;
  isMuted: () => boolean;
  unlock: () => void;
  dispose: () => void;
}

export const createSpatialGramophoneController = (): SpatialGramophoneController => {
  let muted = false;
  let unlocked = false;
  let activeId: string | null = null;
  let activeCid: string | null = null;
  let player: MidiPlayer | null = null;
  const loadingCids = new Set<string>();

  const stopActive = () => {
    player?.dispose();
    player = null;
    activeId = null;
    activeCid = null;
  };

  const unlock = () => {
    unlocked = true;
  };

  const sync = (
    playerPos: { x: number; z: number },
    gramophones: readonly GramophoneSnapshot[],
    fetchBytes: (cid: string) => Promise<Uint8Array | null>,
    nowMs = Date.now(),
  ) => {
    if (muted || !unlocked) {
      if (player) stopActive();
      return;
    }

    // Pick closest actively playing Gramophone within 22m
    let best: { g: GramophoneSnapshot; dist: number; offsetSec: number } | null = null;
    for (const g of gramophones) {
      const view = evaluateGramophoneState(g.state, nowMs);
      if (!view.isPlaying || !g.state.disc?.cid) continue;
      const dist = Math.hypot(playerPos.x - g.x, playerPos.z - g.z);
      if (dist > GRAMOPHONE_MAX_DIST_M) continue;
      if (!best || dist < best.dist) {
        best = { g, dist, offsetSec: view.offsetSec };
      }
    }

    if (!best) {
      if (player) stopActive();
      return;
    }

    const disc = best.g.state.disc!;
    const cid = disc.cid!;
    const fade = computeFadeForProfile(disc.lastTouchedAt, nowMs, 'midi_tape').fade01;

    if (activeId === best.g.artifactId && activeCid === cid && player) {
      player.setFade(fade);
      const drift = Math.abs(player.getState().currentSec - best.offsetSec);
      if (drift > 1.2) {
        player.seek(best.offsetSec);
      }
      return;
    }

    if (loadingCids.has(cid)) return;
    loadingCids.add(cid);
    void fetchBytes(cid)
      .then((bytes) => {
        loadingCids.delete(cid);
        if (!bytes || muted || !unlocked) return;
        stopActive();
        try {
          player = createMidiPlayer(bytes, fade);
          activeId = best!.g.artifactId;
          activeCid = cid;
          player.seek(best!.offsetSec);
          player.play();
        } catch {
          stopActive();
        }
      })
      .catch(() => {
        loadingCids.delete(cid);
      });
  };

  return {
    sync,
    setMuted: (m) => {
      muted = m;
      if (muted) stopActive();
    },
    isMuted: () => muted,
    unlock,
    dispose: () => stopActive(),
  };
};
