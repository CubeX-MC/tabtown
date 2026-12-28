/** 超高画质的后期：角落遮蔽、泛光与调色。做法参考 celltide 的渲染管线，按这里的场景重写 */
export const SCREEN_VERTEX = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** 只凭深度估算角落与接触处的暗部；每 4×4 像素转一个方向，合成时恰好抹平 */
export const NOOK_FRAGMENT = `varying vec2 vUv; uniform sampler2D depth; uniform vec4 lens; uniform vec2 texel;
float away(vec2 uv){ float z = textureLod(depth, uv, 0.0).r * 2.0 - 1.0; return 2.0 * lens.x * lens.y / (lens.y + lens.x - z * (lens.y - lens.x)); }
vec3 spot(vec2 uv){ uv = (floor(uv / texel) + 0.5) * texel; float d = away(uv); return vec3((uv * 2.0 - 1.0) * lens.zw * d, -d); }
void main(){
  vec3 p = spot(vUv); float far = -p.z;
  if (far > 60.0) { gl_FragColor = vec4(1.0); return; }
  vec3 r = spot(vUv + vec2(texel.x, 0.0)) - p, l = p - spot(vUv - vec2(texel.x, 0.0)), u = spot(vUv + vec2(0.0, texel.y)) - p, d = p - spot(vUv - vec2(0.0, texel.y));
  vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
  vec2 q = mod(floor(gl_FragCoord.xy), 4.0); float spin = mod((q.x + q.y * 4.0) * 7.0, 16.0) / 16.0 * 6.2832; float dark = 0.0;
  vec2 reach = min(vec2(0.95 / far) / lens.zw * 0.5, vec2(0.11));
  for (int k = 0; k < 12; k++) {
    float a = spin + float(k) * 2.39996, s = sqrt((float(k) + 0.6) / 12.0);
    vec3 v = spot(vUv + vec2(cos(a), sin(a)) * reach * s) - p; float dd = dot(v, v);
    dark += max(0.0, dot(v, n) - 0.02 - far * 0.0012) / (dd + 0.03) * smoothstep(1.5, 0.4, dd) * 0.42;
  }
  gl_FragColor = vec4(vec3(mix(clamp(1.0 - dark / 12.0 * 1.9, 0.0, 1.0), 1.0, smoothstep(30.0, 60.0, far))), 1.0);
}`;
export const DOWN_FRAGMENT = `varying vec2 vUv; uniform sampler2D image; uniform vec2 texel; uniform float keep;
void main(){ vec3 c = texture2D(image, vUv).rgb * 4.0;
  c += texture2D(image, vUv + texel * vec2(-1.0, -1.0)).rgb + texture2D(image, vUv + texel * vec2(1.0, -1.0)).rgb + texture2D(image, vUv + texel * vec2(-1.0, 1.0)).rgb + texture2D(image, vUv + texel).rgb; c /= 8.0;
  if (keep > 0.0) { float l = max(c.r, max(c.g, c.b)); c = min(c * max(0.0, l - keep) / max(l, 0.001), vec3(5.0)); }
  gl_FragColor = vec4(c, 1.0); }`;
export const UP_FRAGMENT = `varying vec2 vUv; uniform sampler2D image; uniform vec2 texel;
void main(){ vec3 c = vec3(0.0); for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) c += texture2D(image, vUv + texel * vec2(float(x), float(y))).rgb * (2.0 - abs(float(x))) * (2.0 - abs(float(y)));
  gl_FragColor = vec4(c / 16.0, 1.0); }`;
export const FINAL_FRAGMENT = `varying vec2 vUv; uniform sampler2D image; uniform sampler2D bloom; uniform sampler2D nook; uniform vec2 nookTexel; uniform float glow;
float open(vec2 uv){ float s = 0.0; for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) s += texture2D(nook, uv + (vec2(float(x), float(y)) - 1.5) * nookTexel).r; return s / 16.0; }
void main(){
  vec3 c = texture2D(image, vUv).rgb;
  c *= mix(vec3(0.24, 0.23, 0.33), vec3(1.0), open(vUv));
  c += texture2D(bloom, vUv).rgb * glow;
  // 暗部偏冷、亮部偏暖，四角略收
  float g = dot(c, vec3(0.3, 0.59, 0.11));
  c = max(vec3(0.0), mix(vec3(g), c, 1.08)) * mix(vec3(0.95, 0.985, 1.06), vec3(1.03, 1.005, 0.965), smoothstep(0.05, 0.7, g));
  c *= 1.0 - 0.2 * smoothstep(0.35, 0.85, length(vUv - vec2(0.5, 0.48)));
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
}`;
