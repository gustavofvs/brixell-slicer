import { Color, DoubleSide, MeshStandardMaterial, ShaderMaterial } from "three";

/**
 * Shared state of the slicing animation: every part reads the same print
 * height, so the whole plate "prints" as one. Updated once per frame by
 * SliceAnimation, outside React.
 */
export const PRINT = {
  /** Height already printed, in plate mm. */
  uScan: { value: 0 },
  /** Visible layer height, in mm. */
  uLayer: { value: 1 },
  /** Light of the freshly laid plastic. */
  uGlow: { value: new Color("#dbe8ff") },
  /** The not yet printed part, seen as glass. */
  uGhost: { value: new Color("#c9d6ee") },
};

/** Name of the light of the fresh plastic. It is always in the scene: a light coming or going rebuilds every material. */
export const GLOW_LIGHT = "print-glow";

/**
 * The printed part of a model: its own filament colour under the studio lights,
 * with layer lines, a warm top layer and, where the cut opens it, the flat top
 * face with its infill.
 */
export function printedMaterial(color: Color): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color, roughness: 0.62, metalness: 0, envMapIntensity: 0.55, side: DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uScan: PRINT.uScan, uLayer: PRINT.uLayer, uGlow: PRINT.uGlow });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vPrint;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPrint = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vPrint;\nuniform float uScan;\nuniform float uLayer;\nuniform vec3 uGlow;")
      .replace(
        "#include <color_fragment>",
        /* glsl */ `#include <color_fragment>
        if (vPrint.z > uScan) discard;
        if (gl_FrontFacing) {
          float w = fwidth(vPrint.z) / uLayer;
          float groove = smoothstep(0.55, 1.0, abs(fract(vPrint.z / uLayer) - 0.5) * 2.0);
          // Far away the lines are thinner than the pixels: fade them before they shimmer.
          diffuseColor.rgb *= 1.0 - 0.3 * groove * (1.0 - smoothstep(0.25, 0.6, w));
        } else {
          // Looking into the cut: paint the flat top layer where the view ray crosses it.
          vec3 ray = vPrint - cameraPosition;
          vec3 top = cameraPosition + ray * ((uScan - cameraPosition.z) / ray.z);
          float u = (top.x + top.y) * 0.7071 / 1.8;
          float road = smoothstep(0.25, 0.75, abs(fract(u) - 0.5) * 2.0);
          road = mix(road, 0.5, smoothstep(0.3, 0.7, fwidth(u)));
          diffuseColor.rgb *= 0.56 + 0.3 * road;
        }`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        "#include <normal_fragment_maps>\nif (!gl_FrontFacing) normal = normalize((viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);",
      )
      .replace(
        "#include <emissivemap_fragment>",
        /* glsl */ `#include <emissivemap_fragment>
        float fresh = gl_FrontFacing ? exp(-(uScan - vPrint.z) * 1.6) * 0.85 : 0.0;
        totalEmissiveRadiance += mix(diffuseColor.rgb, uGlow, 0.7) * fresh;`,
      );
  };
  material.customProgramCacheKey = () => "brixell-printed";
  return material;
}

/** What is still to be printed: a faint glass shell, brighter at its rim and near the nozzle. */
export const GHOST_MATERIAL = new ShaderMaterial({
  uniforms: PRINT,
  vertexShader: /* glsl */ `
    varying vec3 vWorld;
    varying vec3 vNormal;
    void main() {
      vec4 world = modelMatrix * vec4(position, 1.0);
      vWorld = world.xyz;
      vNormal = normalize(mat3(modelMatrix) * normal);
      gl_Position = projectionMatrix * viewMatrix * world;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uScan;
    uniform vec3 uGhost;
    varying vec3 vWorld;
    varying vec3 vNormal;
    void main() {
      if (vWorld.z <= uScan) discard;
      vec3 view = normalize(cameraPosition - vWorld);
      float rim = pow(1.0 - abs(dot(normalize(vNormal), view)), 2.2);
      float near = exp(-(vWorld.z - uScan) * 0.35);
      gl_FragColor = vec4(uGhost, 0.045 + rim * 0.42 + near * 0.08);
      #include <colorspace_fragment>
    }
  `,
  transparent: true,
  depthWrite: false,
});
