/**
 * TabTown v2.4 Single Source of Truth Color Script.
 * Curated Pastel-Earthy Cozy Palette shared by 2D (16-bit Pixel RPG),
 * 2.5D Oblique Diorama, and 3D Low-Poly Diorama renderers.
 *
 * Interactive focal points (characters, held/dropped items, lanterns,
 * prism_shard, social overlays) use slightly higher saturation so gameplay
 * pops immediately against calm terrain & architecture.
 */
export const COZY_PALETTE = {
  // Sel-out colored outlines (avoid harsh pure #000000)
  outline: {
    warmUmber: '#3b2d23',
    deepForest: '#263a2a',
    deepNavy: '#293545',
    deepPlum: '#3a2944',
    shadowRgba: 'rgba(42, 32, 24, 0.28)',
  },

  // Calm Terrain & Biomes
  terrain: {
    sageLight: '#8ea86e',
    sageBase: '#78945b',
    sageMid: '#68824d',
    sageDark: '#4f683c',
    plazaCream: '#ddd0b4',
    plazaWarm: '#cfc0a2',
    plazaRim: '#9d8f75',
    roadSand: '#cbb894',
    roadEdge: '#8f7e5f',
    terracotta: '#c97859',
    terracottaShade: '#9e5940',
    slateStone: '#737d87',
    slateLight: '#96a0a8',
    waterDeep: '#336b7f',
    waterMid: '#4c8ea3',
    waterLight: '#7ab9c7',
    waterFoam: '#e6f5f5',
    flowers: ['#dd8270', '#ebc970', '#d88ea3', '#f7f0df'] as const,
  },

  // Lighting & Atmosphere
  lighting: {
    hemiGroundBounce: '#cbb798',
    morningSkyTop: '#b8d7e8',
    morningSkyHorizon: '#f2e4cc',
    afternoonSun: '#ffe0ad',
    nightIndigoFog: '#2d3752',
    lanternGlow: '#ffb95e',
    prismGlow: '#7ee6f5',
  },

  // Higher-saturation interactive accents
  accent: {
    timber: '#b57b4a',
    timberDark: '#6b4426',
    stone: '#8a949e',
    clay: '#d67c5c',
    prismShard: '#5cd9f2',
    wildPigment: '#cc6fa8',
    ironScrap: '#677482',
    lantern: '#ffbd59',
    hammer: '#c78c4b',
    crowbar: '#d95f52',
    signBanner: '#469e94',
    crate: '#bd8a52',
    lockbox: '#5c6b78',
    ironKey: '#e8c45f',
    bearerToken: '#f0b84f',
    human: '#cf5d47',
    agent: '#428f8d',
    afk: '#dda844',
    danger: '#d95b4c',
    stamina: '#6a9e67',
    poise: '#e0b153',
  },
} as const;
