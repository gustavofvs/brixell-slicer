import { AdditiveBlending, Color, DoubleSide, ShaderMaterial } from "three";

/**
 * Shared state of the slicing animation: every part reads the same scan
 * height, so the whole plate "prints" as one. Updated once per frame by
 * SliceAnimation, outside React.
 */
export const TRON = {
  uScan: { value: 0 },
  uTime: { value: 0 },
  /** Millimetres between the glowing contour lines. */
  uSpacing: { value: 1.5 },
  uColor: { value: new Color("#3b82f6") },
};

const vertex = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vNormal;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

/**
 * The part below the scan line: a dark body traced by neon layer contours,
 * rim light on its silhouette and a white-hot band where the light passes.
 * Above the scan line nothing is drawn; the edges show it as a blueprint.
 */
export const TRON_SURFACE = new ShaderMaterial({
  uniforms: TRON,
  vertexShader: vertex,
  fragmentShader: /* glsl */ `
    uniform float uScan;
    uniform float uTime;
    uniform float uSpacing;
    uniform vec3 uColor;
    varying vec3 vWorld;
    varying vec3 vNormal;
    void main() {
      float z = vWorld.z;
      if (z > uScan) discard;
      float below = uScan - z;
      // Distance to the nearest layer line, kept one pixel wide at any zoom.
      float d = abs(fract(z / uSpacing + 0.5) - 0.5) * uSpacing;
      float line = 1.0 - smoothstep(0.0, fwidth(z) * 1.25 + 0.04, d);
      // Where the lines get denser than the pixels (far away, grazing sides) they would
      // merge into a flat glow: fade them out there.
      line *= 1.0 - smoothstep(0.35, 0.8, fwidth(z) / uSpacing);
      vec3 view = normalize(cameraPosition - vWorld);
      float rim = pow(1.0 - abs(dot(normalize(vNormal), view)), 3.0);
      float band = exp(-below * 1.4);
      float trail = 0.3 + 0.7 * exp(-below * 0.08);
      float flicker = 0.93 + 0.07 * sin(uTime * 23.0 + z * 0.7);
      vec3 body = vec3(0.01, 0.014, 0.03);
      vec3 color = body
        + uColor * (line * trail * flicker * 0.9 + rim * 0.3)
        + mix(uColor, vec3(1.0), 0.65) * band * 1.2;
      // Seen through the open top, the inside is the fresh cut: a molten cross-section.
      if (!gl_FrontFacing) {
        float hatch = 0.85 + 0.15 * sin((vWorld.x + vWorld.y) * 1.6 - uTime * 8.0);
        color = mix(uColor, vec3(1.0), 0.35) * hatch;
      }
      gl_FragColor = vec4(color, 1.0);
    }
  `,
  side: DoubleSide,
  toneMapped: false,
});

/** Sharp edges of the parts: faint blueprint above the scan line, lit below it. */
export const TRON_EDGES = new ShaderMaterial({
  uniforms: TRON,
  vertexShader: vertex,
  fragmentShader: /* glsl */ `
    uniform float uScan;
    uniform vec3 uColor;
    varying vec3 vWorld;
    void main() {
      float below = uScan - vWorld.z;
      float alpha = below < 0.0 ? 0.14 : 0.55 + 0.45 * exp(-below * 0.5);
      vec3 color = below < 0.0 ? uColor : mix(uColor, vec3(1.0), 0.4 * exp(-below * 0.5));
      gl_FragColor = vec4(color, alpha);
    }
  `,
  transparent: true,
  depthWrite: false,
  blending: AdditiveBlending,
  toneMapped: false,
});

/** The laser sheet at the scan height: bright in the middle, fading to the edges. */
export const TRON_SHEET = new ShaderMaterial({
  uniforms: TRON,
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uTime;
    uniform vec3 uColor;
    varying vec2 vUv;
    void main() {
      vec2 c = abs(vUv - 0.5) * 2.0;
      float edge = 1.0 - max(c.x, c.y);
      float glow = smoothstep(0.0, 0.6, edge) * 0.16;
      // Fine scan lines drifting across the sheet.
      float lines = smoothstep(0.92, 1.0, sin((vUv.x + vUv.y) * 160.0 - uTime * 6.0)) * 0.08 * edge;
      gl_FragColor = vec4(uColor, glow + lines);
    }
  `,
  transparent: true,
  depthWrite: false,
  blending: AdditiveBlending,
  side: DoubleSide,
  toneMapped: false,
});
