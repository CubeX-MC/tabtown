/**
 * 超高画质专用的着色片段：柔和的影子、逆光轮廓、叶片透光、雨后的湿面与随方向变色的远雾。
 * 画面靠光和大块渐变成立，不画砖缝木纹。全部插进现有材质，不增加绘制调用；其余画质不编译这些代码。
 */
export const SHADOW_RANGE_M = 34;
export const SHADOW_DEPTH_M = 110;

const metres = (m: number) => (m / (SHADOW_RANGE_M * 2)).toFixed(6);

export const RICH_PARS = `
uniform sampler2D airGrain; uniform vec3 skyTop; uniform vec3 skyHorizon; uniform vec3 orbTint; uniform vec3 orbWay; uniform float airWet; uniform float mirrorMark;
vec3 skyTone(vec3 way){ return mix(skyHorizon, skyTop, smoothstep(0.0, 0.55, way.y)); }
float orbGlow(vec3 way){ float f = max(dot(way, orbWay), 0.0); return pow(f, 4.0) * 0.16 + pow(f, 24.0) * 0.26; }
/* 水波的坡度：两层噪声相向漂移 */
vec2 waveSlope(vec2 p, float time){
  vec2 a = texture2D(airGrain, p * 0.043 + time * vec2(0.0062, 0.0041)).rg, b = texture2D(airGrain, p * 0.117 - time * vec2(0.0053, 0.0088)).gr;
  return (a - 0.5) * 0.10 + (b - 0.5) * 0.075;
}`;

/** 太阳有大小：离遮挡物越远，影子边缘越软。每 4×4 像素转一个方向 */
export const softShadow = (isFine: boolean): string => `
#ifdef USE_SHADOWMAP
float shadeAt(sampler2D map, vec2 uv){ return unpackRGBAToDepth(textureLod(map, uv, 0.0)); }
float getShadow(sampler2D map, vec2 size, float strength, float bias, float radius, vec4 coord){
  vec3 q = coord.xyz / coord.w; q.z += bias;
  vec3 dx = dFdx(q), dy = dFdy(q); float det = dx.x * dy.y - dx.y * dy.x;
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0 || q.z > 1.0) return 1.0;
  float spin = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2832;
  ${isFine ? `vec2 tilt = abs(det) < 1e-12 ? vec2(0.0) : clamp(vec2(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / det, -1.4, 1.4);
  float blocked = 0.0, hits = 0.0;
  for (int i = 0; i < 12; i++) {
    float a = spin + float(i) * 2.39996; vec2 o = vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 12.0) * ${metres(0.36)};
    float d = shadeAt(map, q.xy + o); if (d < q.z + dot(tilt, o) - 0.0002) { blocked += d; hits += 1.0; }
  }
  if (hits < 0.5) return 1.0;
  float reach = clamp((q.z - blocked / hits) * ${SHADOW_DEPTH_M.toFixed(1)} * 0.032, 0.026, 0.26) * ${metres(1)}, lit = 0.0;
  for (int i = 0; i < 26; i++) {
    float a = spin + float(i) * 2.39996; vec2 o = vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 26.0) * reach;
    lit += step(q.z + dot(tilt, o) - 0.0001, shadeAt(map, q.xy + o));
  }
  return mix(1.0, lit / 26.0, strength);` : `float lit = 0.0;
  for (int i = 0; i < 5; i++) { float a = spin + float(i) * 2.39996; lit += step(q.z, shadeAt(map, q.xy + vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 5.0) * ${metres(0.09)})); }
  return mix(1.0, lit / 5.0, strength);`}
}
#endif`;

/** 材料只留最淡的笔触：大片水彩似的深浅、瓦片一层层的弧线；水晶自己发亮。坐标取自物体自身，走动时花纹不会滑动 */
export const MATTER = `
varying vec3 vOwn; varying float vMatter;
float ownGloss;
vec3 matterColor(vec3 base){
  float kind = floor(vMatter + 0.5); vec2 uv = vec2(vOwn.x + vOwn.z, vOwn.y);
  vec4 wash = texture2D(airGrain, uv * 0.034); vec3 c = base * (0.93 + 0.14 * wash.r); c = mix(c, c * vec3(1.07, 1.0, 0.92), wash.g * 0.7);
  ownGloss = 0.18;
  if (kind > 0.5 && kind < 1.5) {
    vec2 q = vec2(uv.x / 0.52, vOwn.y / 0.27); q.x += 0.5 * mod(floor(q.y), 2.0); float row = fract(q.y - pow(abs(fract(q.x) - 0.5) * 2.0, 2.0) * 0.4);
    c *= 0.95 + 0.09 * smoothstep(0.0, 0.8, row);
  }
  if (kind > 1.5) { c = c * 1.35 + 0.06; ownGloss = 1.0; }
  return c;
}`;

/** 逆光时轮廓镶一道光边，朝天的面映一点天色；directLight 是已算过阴影的太阳 */
export const GLINT = (own: string): string => `
  vec3 richEye = normalize(vViewPosition); float richUp = clamp(dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)), 0.0, 1.0);
  float richWet = airWet * (0.35 + 0.65 * richUp) * step(airRoom.w, 0.0), richSheen = max(${own}, richWet * 0.5); outgoingLight *= 1.0 - 0.18 * richWet;
  float richFacing = pow(1.0 - clamp(dot(normal, richEye), 0.0, 1.0), 3.0), richBack = smoothstep(-0.35, 0.9, dot(-richEye, normalize((viewMatrix * vec4(orbWay, 0.0)).xyz)));
  outgoingLight += orbTint * richFacing * (0.05 + 0.42 * richBack) * step(airRoom.w, 0.0);
  outgoingLight += skyTone((vec4(reflect(-richEye, normal), 0.0) * viewMatrix).xyz) * (0.05 + 0.5 * richFacing) * richSheen * (1.0 - 0.75 * step(0.0, airRoom.w));
  outgoingLight += directLight.color * pow(max(dot(normal, normalize(directLight.direction + richEye)), 0.0), 22.0) * 0.10 * richSheen;`;

/** 叶片与草：逆光时整片透亮 */
export const TRANSLUCENT = (strength: string): string => `
  { vec3 eye = normalize(vViewPosition); float through = pow(max(dot(-eye, directLight.direction), 0.0), 2.0);
    outgoingLight += diffuseColor.rgb * vec3(1.12, 1.05, 0.72) * directLight.color * (through * 0.5 + 0.04) * ${strength}; }`;

/** 远景先染上天色，再化进地平线的亮光里；朝太阳看更亮更暖 */
export const RICH_FOG = `
#ifdef USE_FOG
  { vec3 gap = vAir - cameraPosition; float away = length(gap); vec3 way = gap / max(away, 0.01);
    float amount = 1.0 - exp(-pow(max(away - 24.0, 0.0) * 0.0115, 1.45)); amount = max(amount, smoothstep(fogNear + 22.0, fogFar, vFogDepth));
    vec3 haze = mix(mix(fogColor, skyTop, 0.36), fogColor, smoothstep(0.15, 0.85, amount)) + orbTint * orbGlow(way) * smoothstep(0.0, 0.6, amount);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, haze, amount); if (gl_FragColor.a < 0.0) gl_FragColor.a *= 1.0 - amount; }
#endif`;
