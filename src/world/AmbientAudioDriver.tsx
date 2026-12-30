import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { evaluateGramophoneState, evaluateSmelterState, stationForCatalog } from '../../packages/core/src/protocol/stations';
import { useTown } from '../app/context';
import { createAmbientSoundscape } from '../audio/ambient';
import { useTownStore } from '../state/useTownStore';
import { air } from './atmosphere';

/** Invisible presentation component syncing spatial fountain/campfire/breeze/crickets + auto-ducking. */
export const AmbientAudioDriver = () => {
  const town = useTown();
  const engine = useMemo(() => createAmbientSoundscape(), []);
  const nextAtRef = useRef(0);

  useEffect(() => () => engine.dispose(), [engine]);

  useFrame(({ clock }) => {
    if (clock.elapsedTime < nextAtRef.current) return;
    nextAtRef.current = clock.elapsedTime + 0.2;
    const { x, z } = town.self.pos;
    const fountainDistM = Math.hypot(x, z);
    const artifacts = useTownStore.getState().artifacts;
    const nowMs = Date.now();

    let campfireDistM = Infinity;
    let gramophonePlaying = false;
    for (const a of artifacts) {
      if (!a.pos || a.dismantled) continue;
      const d = Math.hypot(x - a.pos.x, z - a.pos.z);
      if (a.catalogId === 'campfire_hearth') {
        campfireDistM = Math.min(campfireDistM, d);
      } else if (a.catalogId === 'cooking_stove') {
        const st = a.station ?? stationForCatalog(a.catalogId, nowMs);
        if (st?.kind === 'smelter' && evaluateSmelterState(st.smelter, nowMs).isBurning) {
          campfireDistM = Math.min(campfireDistM, d);
        }
      } else if (a.station?.kind === 'gramophone' && d <= 22) {
        if (evaluateGramophoneState(a.station.gramophone, nowMs).isPlaying) gramophonePlaying = true;
      }
    }

    engine.update({
      fountainDistM,
      campfireDistM,
      night01: air.night.value,
      gramophonePlaying,
    });
  });

  return null;
};
