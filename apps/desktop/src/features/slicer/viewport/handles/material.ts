import { Color, DoubleSide, FrontSide, GreaterDepth, ShaderMaterial } from "three";

/**
 * The handles' own paint: the same bright color from every side and in both themes, with a soft
 * light from the eye, so the room's lights never turn them gray. It also bends a straight shape
 * around a ring, which keeps the arrow the same size on the screen whatever the ring's.
 */
const VERTEX = /* glsl */ `
uniform float uRadius; // px; 0 = straight
uniform float uTube;   // 1 when X is already an angle
uniform float uTilt;   // turns the flat side towards the eye
varying vec3 vNormal;
varying float vFront;
void main() {
  vec3 p = position;
  vec3 n = normal;
  vFront = 1.0;
  if (uRadius > 0.0) {
    float a = uTube > 0.5 ? p.x : p.x / uRadius;
    float c = cos(uTilt), s = sin(uTilt);
    vec3 out_ = vec3(cos(a), sin(a), 0.0);
    vec3 on = vec3(-sin(a), cos(a), 0.0);
    vec3 up = vec3(0.0, 0.0, 1.0);
    p = out_ * (uRadius + position.z * c - position.y * s) + up * (position.y * c + position.z * s);
    n = on * normal.x + out_ * (normal.z * c - normal.y * s) + up * (normal.y * c + normal.z * s);
    vec4 middle = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    vFront = dot(normalize(normalMatrix * out_), normalize(-middle.xyz));
  }
  vNormal = normalize(normalMatrix * n);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uHover;
uniform float uTube;
varying vec3 vNormal;
varying float vFront;
void main() {
  vec3 n = normalize(vNormal);
  float light = 0.5 + 0.5 * dot(n, normalize(vec3(-0.25, 0.65, 0.72)));
  vec3 c = uColor * mix(0.5, 1.08, smoothstep(0.1, 0.95, light));
  c += pow(max(dot(n, normalize(vec3(-0.15, 0.5, 0.85))), 0.0), 24.0) * 0.1;
  c = mix(c, vec3(1.0), uHover * 0.1);
  // The far side of a ring steps back.
  float far = uTube > 0.5 ? mix(0.22, 1.0, smoothstep(-0.12, 0.3, vFront)) : 1.0;
  gl_FragColor = vec4(c, uOpacity * far);
  #include <colorspace_fragment>
}`;

/** `behind` draws only what the part or the plate hides, faint, so a handle is never lost. */
export function handleMaterial(color: string, { behind = false, tube = false } = {}): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uColor: { value: new Color(color) },
      uOpacity: { value: 1 },
      uHover: { value: 0 },
      uRadius: { value: 0 },
      uTube: { value: tube ? 1 : 0 },
      uTilt: { value: 0 },
    },
    transparent: true,
    side: FrontSide,
    depthWrite: !behind,
    ...(behind ? { depthFunc: GreaterDepth } : {}),
  });
}

/** The pie a ring fills while it turns. X goes 0–1 along the turn, Y 0–1 from the middle out. */
export function sweepMaterial(color: string): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: /* glsl */ `
uniform float uRadius; uniform float uFrom; uniform float uTurn;
void main() {
  float a = uFrom + position.x * uTurn;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vec3(cos(a), sin(a), 0.0) * position.y * uRadius, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uColor;
void main() { gl_FragColor = vec4(uColor, 0.24);
  #include <colorspace_fragment>
}`,
    uniforms: { uColor: { value: new Color(color) }, uRadius: { value: 1 }, uFrom: { value: 0 }, uTurn: { value: 0 } },
    transparent: true,
    side: DoubleSide,
    depthWrite: false,
    depthTest: false,
  });
}
