import { SHADOW_DEPTH_M } from './richShading';

/** 超高画质的后期：接触暗部与反弹光、光束、倒影、泛光与调色。做法参考 celltide 的渲染管线，按这里的场景重写 */
export const SCREEN_VERTEX = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

const DEPTH = `uniform sampler2D depth; uniform vec4 lens; uniform vec2 texel;
float away(vec2 uv){ float z = textureLod(depth, uv, 0.0).r * 2.0 - 1.0; return 2.0 * lens.x * lens.y / (lens.y + lens.x - z * (lens.y - lens.x)); }
vec3 spot(vec2 uv){ uv = (floor(uv / texel) + 0.5) * texel; float d = away(uv); return vec3((uv * 2.0 - 1.0) * lens.zw * d, -d); }
float order4(){ vec2 q = mod(floor(gl_FragCoord.xy), 4.0); return mod((q.x + q.y * 4.0) * 7.0, 16.0) / 16.0; }`;

/** 只凭深度估算角落的暗部，顺便收集四周亮面反弹过来的颜色；每 4×4 像素转一个方向，合成时恰好抹平 */
export const NOOK_FRAGMENT = `varying vec2 vUv; uniform sampler2D image; ${DEPTH}
uniform vec4 lightRay;
// 短射线只补阴影贴图漏掉的接触处；深度差过大通常是无关的前景。
float contact(vec3 p, vec3 n){
  float strength = lightRay.w * smoothstep(0.05, 0.45, dot(n, lightRay.xyz)) * (1.0 - smoothstep(12.0, 24.0, -p.z));
  if (strength <= 0.0) return 0.0;
  float bias = 0.006 - p.z * 0.0015;
  for (int i = 1; i <= 8; ++i) {
    float t = float(i) / 8.0;
    vec3 point = p + n * bias + lightRay.xyz * (0.45 * t * t + 0.025);
    if (-point.z <= lens.x) break;
    vec2 uv = 0.5 - point.xy / (2.0 * point.z * lens.zw);
    if (any(greaterThan(abs(uv - 0.5), vec2(0.5)))) break;
    float gap = -point.z - away(uv);
    if (gap > bias && gap < 0.16) return strength * (1.0 - 0.85 * t) * (1.0 - smoothstep(0.09, 0.16, gap));
  }
  return 0.0;
}
void main(){
  vec3 p = spot(vUv); float far = -p.z;
  if (far > 60.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec3 r = spot(vUv + vec2(texel.x, 0.0)) - p, l = p - spot(vUv - vec2(texel.x, 0.0)), u = spot(vUv + vec2(0.0, texel.y)) - p, d = p - spot(vUv - vec2(0.0, texel.y));
  vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d)), bounce = vec3(0.0);
  float spin = order4() * 6.2832, dark = 0.0;
  vec2 reach = min(vec2(1.25 / far) / lens.zw * 0.5, vec2(0.13));
  for (int k = 0; k < 14; k++) {
    float a = spin + float(k) * 2.39996, s = sqrt((float(k) + 0.6) / 14.0); vec2 at = vUv + vec2(cos(a), sin(a)) * reach * s;
    vec3 v = spot(at) - p; float dd = dot(v, v), up = max(0.0, dot(v, n) - 0.02 - far * 0.0012) / (dd + 0.03) * smoothstep(2.2, 0.4, dd);
    dark += up * 0.42; bounce += min(max(textureLod(image, at, 0.0).rgb, 0.0), vec3(2.0)) * min(up, 1.5);
  }
  float fade = 1.0 - smoothstep(30.0, 60.0, far);
  gl_FragColor = vec4(bounce / 14.0 * fade, mix(1.0, clamp(1.0 - dark / 14.0 * 1.9, 0.0, 1.0), fade) * (1.0 - 0.42 * contact(p, n)));
}`;

/**
 * 光束与云海：沿视线一段段走，照得到太阳的空气发亮；离镜头越远，贴地的云越厚，房顶与树梢浮在云上。
 * 输出：光束、深度、云的浓度、云的受光。
 */
export const SHAFT_FRAGMENT = `varying vec2 vUv; uniform sampler2D shade; uniform mat4 shadeMatrix; uniform mat4 eyeMatrix; uniform vec3 orbWay; uniform float mist; uniform sampler2D grain; uniform float time; ${DEPTH}
#include <packing>
/* 云面有多高：近处沉在地下，远处渐渐漫上来 */
float swell(vec2 p, float gone){
  vec2 q = p + time * vec2(0.42, 0.19); float big = textureLod(grain, q * 0.0085, 0.0).r, puff = 1.0 - textureLod(grain, q * 0.027, 0.0).b, fluff = 1.0 - textureLod(grain, q * 0.071, 0.0).b;
  float rise = smoothstep(20.0, 82.0, gone); return mix(-2.6, 6.4, rise) + (big - 0.45) * mix(2.5, 13.0, rise) + (puff * 2.6 + fluff * 0.9) * (0.35 + rise);
}
void main(){
  vec3 view = spot(vUv); float far = -view.z; vec3 from = eyeMatrix[3].xyz, to = (eyeMatrix * vec4(view, 1.0)).xyz, way = to - from;
  float whole = length(way); way /= whole; float jump = order4(), reach = min(whole, 46.0), sum = 0.0, pace = reach / 14.0;
  for (int i = 0; i < 14; i++) {
    vec3 p = from + way * pace * (float(i) + jump); vec4 q = shadeMatrix * vec4(p, 1.0); q.xyz /= q.w;
    float open = q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0 ? 1.0 : step(q.z - ${(0.12 / SHADOW_DEPTH_M).toFixed(5)}, unpackRGBAToDepth(textureLod(shade, q.xy, 0.0)));
    sum += open * exp(-max(p.y, 0.0) * 0.09);
  }
  float clear = 1.0, glow = 0.0, long_ = min(whole, 124.0) - 12.0;
  if (long_ > 0.0) {
    float hop = long_ / 22.0;
    for (int i = 0; i < 22; i++) {
      float gone = 12.0 + hop * (float(i) + jump); vec3 p = from + way * gone; float over = swell(p.xz, gone) - p.y; if (over < 0.0) continue;
      vec3 up = p + orbWay * 2.6; float shadeAbove = smoothstep(0.0, 4.2, swell(up.xz, gone) - up.y);
      float solid = 1.0 - exp(-smoothstep(0.0, 2.2, over) * hop * 0.20); glow += clear * solid * mix(1.0, 0.18, shadeAbove); clear *= 1.0 - solid; if (clear < 0.02) break;
    }
  }
  float phase = 0.06 + 0.9 * pow(max(0.0, 0.5 + 0.5 * dot(way, orbWay)), 6.0);
  gl_FragColor = vec4((1.0 - exp(-sum * pace * 0.028 * mist)) * phase, far, 1.0 - clear, glow);
}`;

/** 合成：模糊时避开远近不同的边缘；湿面与水面沿反射方向在画面里找倒影，找不到就映天空 */
export const BLEND_FRAGMENT = `varying vec2 vUv; uniform sampler2D image; uniform sampler2D nook; uniform sampler2D shaft; uniform vec2 halfTexel; uniform vec3 beam; uniform mat4 eyeMatrix; uniform mat4 viewMatrix_; uniform sampler2D grain; uniform float time;
uniform vec3 skyTop; uniform vec3 skyHorizon; uniform vec3 orbTint; uniform vec3 orbWay; uniform float wet; ${DEPTH}
vec2 waveSlope(vec2 p){
  vec2 a = texture2D(grain, p * 0.043 + time * vec2(0.0062, 0.0041)).rg, b = texture2D(grain, p * 0.117 - time * vec2(0.0053, 0.0088)).gr;
  return (a - 0.5) * 0.10 + (b - 0.5) * 0.075;
}
/* 雨点打出的圆环 */
vec2 dropSlope(vec2 p){
  vec2 sum = vec2(0.0);
  for (int k = 0; k < 2; k++) {
    vec2 q = p * (1.6 + float(k) * 0.7) + float(k) * 7.3, id = floor(q); vec2 dice = fract(sin(vec2(dot(id, vec2(127.1, 311.7)), dot(id, vec2(269.5, 183.3)))) * 43758.5453);
    float t = fract(time * 0.9 + dice.x * 7.0); vec2 v = fract(q) - 0.3 - dice * 0.4; float r = length(v); sum += v / max(r, 0.01) * sin((r - t * 0.34) * 60.0) * smoothstep(0.05, 0.0, abs(r - t * 0.34)) * (1.0 - t);
  }
  return sum * 0.16;
}
vec3 mirrored(vec3 view, float gloss){
  vec3 at = (eyeMatrix * vec4(view, 1.0)).xyz, eye = normalize(at - eyeMatrix[3].xyz); float isWater = smoothstep(0.88, 0.98, gloss);
  vec2 slope = waveSlope(at.xz) * mix(0.08, 0.72, isWater) + dropSlope(at.xz) * wet * step(0.02, wet) * mix(0.45, 0.85, isWater) * smoothstep(26.0, 8.0, -view.z);
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y)), way = reflect(eye, n); way.y = max(way.y, 0.02);
  vec3 sky = mix(skyHorizon, skyTop, smoothstep(0.0, 0.55, way.y)) + orbTint * pow(max(dot(way, orbWay), 0.0), 60.0) * 0.4;
  vec3 d = normalize((viewMatrix_ * vec4(way, 0.0)).xyz), found = sky; float pace = 0.12 + -view.z * 0.014, jump = order4(), gone = pace * (0.4 + jump);
  for (int i = 0; i < 30; i++) {
    vec3 p = view + d * gone; if (p.z > -lens.x) break; vec2 uv = p.xy / (-p.z * lens.zw) * 0.5 + 0.5; if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
    float gap = -p.z - away(uv);
    if (gap > 0.0 && gap < pace * 2.2 + 0.25) {
      float lo = gone - pace, hi = gone;
      for (int k = 0; k < 4; k++) { float m = (lo + hi) * 0.5; vec3 h = view + d * m; vec2 v = h.xy / (-h.z * lens.zw) * 0.5 + 0.5; if (-h.z - away(v) > 0.0) { hi = m; uv = v; } else lo = m; }
      vec2 rim = smoothstep(vec2(0.0), vec2(0.09), uv) * smoothstep(vec2(1.0), vec2(0.91), uv); found = mix(sky, min(max(textureLod(image, uv, 0.0).rgb, 0.0), vec3(6.0)), rim.x * rim.y); break;
    }
    pace *= 1.11; gone += pace;
  }
  float grazing = pow(1.0 - clamp(dot(-eye, n), 0.0, 1.0), 4.0); return found * mix(mix(0.08, 0.65, grazing) * gloss, mix(0.08, 0.68, grazing), isWater);
}
void main(){
  vec4 px = texture2D(image, vUv); vec3 c = max(px.rgb, 0.0), view = spot(vUv); float far = -view.z;
  vec4 near = vec4(0.0); vec3 lit = vec3(0.0); float all = 0.0;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    vec2 uv = vUv + (vec2(float(x), float(y)) - 1.5) * halfTexel; vec4 s = texture2D(shaft, uv); float w = 1.0 / (0.02 + abs(s.g - far) / (0.25 + far * 0.03)); near += texture2D(nook, uv) * w; lit += s.rba * w; all += w;
  }
  near /= all; lit /= all; float light = dot(c, vec3(0.3, 0.59, 0.11));
  c *= mix(mix(vec3(0.42, 0.42, 0.56), vec3(0.75), smoothstep(0.35, 1.1, light)), vec3(1.0), near.a);
  c += near.rgb * c / (max(c.r, max(c.g, c.b)) + 0.12) * 0.75;
  if (px.a < -0.02) { float gloss = min(-px.a, 1.0); c = c * (1.0 - 0.35 * gloss) + mirrored(view, gloss); }
  // 云的背光面取天色，受光面取地平线的亮色，朝太阳看镶一圈金边
  vec3 way = normalize((eyeMatrix * vec4(view, 0.0)).xyz); float facing = max(dot(way, orbWay), 0.0), lift = lit.z / max(lit.y, 0.001);
  vec3 cloud = mix(mix(skyTop, skyHorizon, 0.62), mix(skyHorizon, vec3(max(skyHorizon.r, max(skyHorizon.g, skyHorizon.b))), 0.55), lift) + orbTint * (0.04 + 0.12 * lift + (pow(facing, 4.0) * 0.16 + pow(facing, 24.0) * 0.26) * (0.6 + lift));
  c = mix(c, cloud, lit.y) + beam * lit.x * (1.0 - lit.y * 0.7);
  gl_FragColor = vec4(c, 1.0);
}`;
export const DOWN_FRAGMENT = `varying vec2 vUv; uniform sampler2D image; uniform vec2 texel; uniform float keep;
void main(){ vec3 c = texture2D(image, vUv).rgb * 4.0;
  c += texture2D(image, vUv + texel * vec2(-1.0, -1.0)).rgb + texture2D(image, vUv + texel * vec2(1.0, -1.0)).rgb + texture2D(image, vUv + texel * vec2(-1.0, 1.0)).rgb + texture2D(image, vUv + texel).rgb; c /= 8.0;
  if (keep > 0.0) { float l = max(c.r, max(c.g, c.b)); c = min(c * max(0.0, l - keep) / max(l, 0.001), vec3(5.0)); }
  gl_FragColor = vec4(c, 1.0); }`;
export const UP_FRAGMENT = `varying vec2 vUv; uniform sampler2D image; uniform vec2 texel;
void main(){ vec3 c = vec3(0.0); for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) c += texture2D(image, vUv + texel * vec2(float(x), float(y))).rgb * (2.0 - abs(float(x))) * (2.0 - abs(float(y)));
  gl_FragColor = vec4(c / 16.0, 1.0); }`;
export const FINAL_FRAGMENT = `varying vec2 vUv; uniform sampler2D image; uniform sampler2D bloom; uniform float glow; uniform float warmth;
void main(){
  vec3 c = texture2D(image, vUv).rgb, haze = texture2D(bloom, vUv).rgb;
  // 柔光：亮处的光漫出来，像隔着一层薄纱
  c += haze * glow;
  // 清晰通透的暗部与微暖高光，轻盈暗角衬托中心箱庭
  float g = dot(c, vec3(0.3, 0.59, 0.11)); c = c * 0.995 + vec3(0.003, 0.004, 0.008);
  c *= mix(vec3(0.975, 0.985, 1.045), mix(vec3(1.0), vec3(1.045, 1.005, 0.95), warmth), smoothstep(0.05, 0.68, g));
  c *= 1.0 - 0.18 * smoothstep(0.46, 0.96, length(vUv - vec2(0.5, 0.52)));
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
}`;
