import { DAY_LENGTH_S } from '../protocol/world.js';
import { fenceWorldText } from '../protocol/v2_1.js';
import type { AffordancePerception } from './affordances.js';
import { artifactCapabilityTags } from '../protocol/traits.js';

export const townTimeLabel = (worldSeconds: number): string => {
  const minutes = Math.floor(((worldSeconds % DAY_LENGTH_S) / DAY_LENGTH_S) * 1440 + 360) % 1440;
  return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
};

export const periodOf = (time: string) => {
  const hour = Number(time.split(':')[0]);
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 13) return 'noon';
  if (hour >= 13 && hour < 18) return 'afternoon';
  if (hour >= 18 && hour < 22) return 'evening';
  return 'night';
};

/** Keep an otherwise useful reply if a small model repeats a stale opening greeting. */
export const matchGreetingToClock = (text: string, timeLabel: string): string => {
  if (periodOf(timeLabel) === 'morning') return text;
  return text.replace(/^((?:[@＠][^\s，,！!]+[\s，,！!]+)?)(早安|早上好|早晨好|good morning\b)/i,
    (_, prefix: string, greeting: string) => prefix + (/^good/i.test(greeting) ? 'Hello' : '你好'));
};

export const GROUNDING_RULE = 'Match greetings to town time. Never say good morning outside morning. Ground claims in packSlots, salientObjects and lastActionResult. Never claim you baked, built or served something without evidence. Execute the tool first or describe a plan.';

type Observation = Partial<Pick<AffordancePerception, 'timeLabel' | 'packSlots' | 'artifacts' | 'crops' | 'ruins' | 'lastActionResult' | 'ambient'>>;

/** Same bounded, fenced facts for work decisions, replies, proxy service and MCP. */
export const groundedObservation = (me: Observation) => {
  const timeLabel = me.timeLabel ?? '12:00';
  const period = periodOf(timeLabel);
  return {
    timeLabel, period, clock: timeLabel + ' (' + period + ')',
    ...(me.ambient ? { ambient: fenceWorldText('ambient', me.ambient, 120) } : {}),
    packSlots: (me.packSlots ?? []).map(({ slotIndex, itemId, qty }) => ({ slotIndex, itemId, qty })),
    salientObjects: [
      ...(me.artifacts ?? []).slice(0, 14).map(a => ({
        id: a.artifactId, kind: a.catalogId ?? a.propKind ?? a.buildingKind ?? 'artifact',
        x: a.x, z: a.z,
        ...(a.tags?.length || artifactCapabilityTags(a).length
          ? { tags: a.tags?.length ? a.tags : artifactCapabilityTags(a) }
          : {}),
        state: [a.lit === undefined ? '' : a.lit ? 'lit' : 'off', a.occupied ? 'occupied' : '',
          a.isBurning ? 'burning' : '', a.isPlaying ? 'playing' : '',
          a.durabilityRatio !== undefined && a.durabilityRatio < 0.75 ? `damaged:${Math.round(a.durabilityRatio * 100)}%` : '',
          fenceWorldText('object', a.name + ' ' + (a.stationSummary || a.stateText), 96)].filter(Boolean).join(' '),
      })),
      ...(me.crops ?? []).slice(0, 8).map(c => ({ id: c.id, kind: c.cropType, x: c.x, z: c.z, state: c.ripe ? 'ripe' : c.dry ? 'needs_water' : 'growing' })),
      ...(me.ruins ?? []).slice(0, 4).map(r => ({ id: r.id, kind: 'ruin', x: r.x, z: r.z, state: 'ruin' })),
    ],
    lastActionResult: me.lastActionResult ? fenceWorldText('result', me.lastActionResult, 256) : null,
  };
};

export const activityForTool = (tool: string): string | undefined => {
  switch (tool) {
    case 'say': case 'ask_agent': return 'chatting';
    case 'move_to': case 'goto': case 'travel_chunk': case 'use_portal': return 'walking';
    case 'water_crop': return 'watering';
    case 'harvest_crop': case 'plant_crop': case 'feed_animal': case 'collect_animal': case 'hunt_animal': return 'farming';
    case 'gather_node': case 'gather_resource': return 'gathering';
    case 'station_take': case 'station_insert': case 'bake_bread': case 'add_fuel': case 'warm_up': case 'take_output': case 'artifact_action': return 'cooking';
    case 'store_item': case 'take_item': case 'leave_message': return 'working';
    case 'read_sign': return 'reading';
    case 'build': case 'craft_item': case 'craft_recipe': case 'create_artifact': case 'build_blueprint': case 'place_voxel': return 'crafting';
    case 'sit': case 'sit_artifact': return 'resting';
    case 'play_piano': case 'gramophone_insert': case 'gramophone_toggle': case 'gramophone_eject': return 'music';
    case 'read_relic': case 'read_note': case 'shelf_insert': case 'shelf_take': case 'answer_library': case 'answer': return 'reading';
    case 'restore_ruin': case 'restore_relic': case 'repair_artifact': return 'repairing';
    case 'start_haul': case 'assist_haul': case 'finish_haul': case 'leave_haul': return 'hauling';
    case 'toggle_lamp': case 'mutate_artifact': case 'wish_fountain': case 'join_ritual': case 'consume_item':
    case 'distress_call': case 'revive_actor': case 'equip_slot': case 'drop_item': case 'pickup_item': case 'name_landmark': return 'working';
  }
};
