import {
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  LatheGeometry,
  LineBasicMaterial,
  LineSegments,
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { FEATURE_COLORS } from "@app/features/slicer/viewport/colors";
import { BEAD, KINDS, type Paths } from "@/lib/engine/paths";

export type Paint = "filament" | "type";

const BED = 260;
const kindColors = Object.keys({ ...KINDS, other: 15 }).map((k) => new Color(FEATURE_COLORS[k as keyof typeof FEATURE_COLORS]));

const vertex = /* glsl */ `
attribute vec4 line;
attribute vec4 shape;
uniform vec3 origin;
uniform vec3 stride;
uniform float count;
uniform float whole;
varying vec3 vNormal2;
varying vec3 vPlace;
varying float vKind;
varying float vFresh;
void main() {
  vec2 a = origin.xy + line.xy * stride.xy;
  vec2 b = origin.xy + line.zw * stride.xy;
  vec2 d = b - a;
  float len = max(length(d), 1e-4);
  d /= len;
  vec2 side = vec2(-d.y, d.x);
  float w = shape.y * 0.001;
  float h = shape.z * 0.001;
  float z = origin.z + shape.x * stride.z;
  // Each line reaches a little past its ends, so corners close.
  float along = position.x * (len + w * 0.7) - w * 0.35;
  vec2 xy = a + d * along + side * position.y * w;
  vec3 place = vec3(xy, z + position.z * h);
  vNormal2 = normalize(vec3(side * normal.y / max(w, 0.05) * h, normal.z));
  vPlace = place;
  vKind = mod(shape.w, 256.0);
  float age = count - float(gl_InstanceID);
  vFresh = whole > 0.5 ? 0.0 : exp(-max(age, 0.0) / 160.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(place, 1.0);
}`;

const fragment = /* glsl */ `
uniform vec3 kinds[16];
uniform vec3 filament;
uniform float byKind;
uniform vec3 eye;
varying vec3 vNormal2;
varying vec3 vPlace;
varying float vKind;
varying float vFresh;
void main() {
  vec3 n = normalize(vNormal2);
  vec3 v = normalize(eye - vPlace);
  if (dot(n, v) < 0.0) n = -n;
  vec3 base = mix(filament, kinds[int(vKind + 0.5)], byKind);
  vec3 key = normalize(vec3(-0.45, -0.75, 0.9));
  vec3 fill = normalize(vec3(0.9, 0.2, 0.35));
  float light = 0.34 + 0.2 * n.z + 0.62 * max(dot(n, key), 0.0) + 0.2 * max(dot(n, fill), 0.0);
  float shine = pow(max(dot(reflect(-key, n), v), 0.0), 26.0) * 0.3;
  vec3 color = base * light + shine;
  // Plastic that just left the nozzle still glows.
  color = mix(color, base * 1.15 + vec3(0.55, 0.28, 0.08), vFresh * 0.85);
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}`;

/** The print on its plate: beads of plastic drawn up to a given move, and the nozzle that lays them. */
export class PrintScene {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(30, 1, 5, 2000);
  private readonly renderer: WebGLRenderer;
  private readonly beads: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly nozzle = new Group();
  private readonly unit: BufferGeometry;
  private paths: Paths | null = null;
  private shown = 0;
  private middle = new Vector3(BED / 2, BED / 2, 20);
  private radius = 60;
  /** Turned by hand, in radians; `lift` is how high the eye is. */
  yaw = -0.62;
  lift = 0.42;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setClearColor(0, 0);
    this.unit = halfRound();
    const material = new ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      side: DoubleSide,
      uniforms: {
        origin: { value: new Vector3() },
        stride: { value: new Vector3() },
        count: { value: 0 },
        whole: { value: 0 },
        kinds: { value: kindColors },
        filament: { value: new Color("#2f6df6") },
        byKind: { value: 0 },
        eye: { value: new Vector3() },
      },
    });
    this.beads = new Mesh(new InstancedBufferGeometry(), material);
    this.beads.frustumCulled = false;
    this.beads.visible = false;
    this.scene.add(this.beads, plate(), this.nozzle);
    this.nozzle.add(...brass());
    this.nozzle.visible = false;
    const key = new DirectionalLight(0xffffff, 2.4);
    key.position.set(-120, -200, 260);
    this.scene.add(key, new HemisphereLight(0xffffff, 0x33415f, 1.3));
  }

  setPaths(paths: Paths): void {
    this.paths = paths;
    this.beads.geometry.dispose();
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(this.unit.index);
    geometry.setAttribute("position", this.unit.getAttribute("position"));
    geometry.setAttribute("normal", this.unit.getAttribute("normal"));
    const buffer = new InstancedInterleavedBuffer(paths.beads, BEAD, 1);
    geometry.setAttribute("line", new InterleavedBufferAttribute(buffer, 4, 0));
    geometry.setAttribute("shape", new InterleavedBufferAttribute(buffer, 4, 4));
    this.beads.geometry = geometry;
    const u = this.beads.material.uniforms;
    u.origin!.value.fromArray(paths.origin);
    u.stride!.value.fromArray(paths.step);
    this.beads.visible = true;
    // Frames the part, not the line the printer draws beside it to start.
    const lo = [Infinity, Infinity];
    const hi = [-Infinity, -Infinity];
    const { beads, origin, step } = paths;
    for (let i = 0; i < beads.length; i += BEAD) {
      if ((beads[i + 7]! & 255) !== KINDS.outerWall) continue;
      for (const axis of [0, 1]) {
        const v = origin[axis]! + beads[i + axis]! * step[axis]!;
        lo[axis] = Math.min(lo[axis]!, v);
        hi[axis] = Math.max(hi[axis]!, v);
      }
    }
    const top = paths.heights.at(-1) ?? 10;
    if (Number.isFinite(lo[0]!)) {
      this.middle.set((lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2, top * 0.46);
      this.radius = Math.max(12, Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, top) / 2);
    }
  }

  setPaint(paint: Paint, filament: string): void {
    this.beads.material.uniforms.byKind!.value = paint === "type" ? 1 : 0;
    this.beads.material.uniforms.filament!.value.set(filament);
  }

  /** Shows the first `moves` moves; the nozzle hides once the print is whole. */
  setProgress(moves: number): void {
    const { paths } = this;
    if (!paths) return;
    const total = paths.beads.length / BEAD;
    this.shown = Math.max(0, Math.min(total, Math.round(moves)));
    this.beads.geometry.instanceCount = this.shown;
    const u = this.beads.material.uniforms;
    u.count!.value = this.shown;
    u.whole!.value = this.shown === total ? 1 : 0;
    const i = this.shown - 1;
    this.nozzle.visible = i >= 0 && this.shown < total;
    if (i >= 0) {
      const b = i * BEAD;
      this.nozzle.position.set(
        paths.origin[0] + paths.beads[b + 2]! * paths.step[0],
        paths.origin[1] + paths.beads[b + 3]! * paths.step[1],
        paths.origin[2] + paths.beads[b + 4]! * paths.step[2] + paths.beads[b + 6]! * 0.0005,
      );
    }
  }

  /** `shift` moves the part sideways, as a share of the width; `room` leaves space around it. */
  draw(width: number, height: number, dpr: number, shift = 0, room = 1): void {
    if (width === 0 || height === 0) return;
    this.renderer.setPixelRatio(dpr);
    const size = this.renderer.getSize(new Vector2());
    if (size.x !== width || size.y !== height) this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    const half = Math.tan((this.camera.fov * Math.PI) / 360) * Math.min(1, this.camera.aspect);
    const far = (this.radius * 1.35 * room) / half;
    this.camera.position.set(
      this.middle.x + Math.sin(this.yaw) * Math.cos(this.lift) * far,
      this.middle.y - Math.cos(this.yaw) * Math.cos(this.lift) * far,
      this.middle.z + Math.sin(this.lift) * far,
    );
    this.camera.up.set(0, 0, 1);
    this.camera.lookAt(this.middle);
    this.camera.setViewOffset(width, height, -shift * width, 0, width, height);
    this.camera.updateProjectionMatrix();
    this.nozzle.scale.setScalar(Math.max(0.6, Math.min(1.6, this.radius / 42)));
    this.beads.material.uniforms.eye!.value.copy(this.camera.position);
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.beads.geometry.dispose();
    this.beads.material.dispose();
    this.renderer.dispose();
  }
}

/** One line of plastic along X (0..1), a flattened round cut 1 wide and 1 tall. */
function halfRound(): BufferGeometry {
  const around = 6;
  const position: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  for (const x of [0, 1])
    for (let i = 0; i < around; i++) {
      const a = (i / around) * Math.PI * 2 + Math.PI / around;
      position.push(x, (Math.cos(a) * 0.5) / Math.cos(Math.PI / around), Math.sin(a) * 0.5 * 1.1);
      normal.push(0, Math.cos(a), Math.sin(a));
    }
  for (let i = 0; i < around; i++) {
    const j = (i + 1) % around;
    index.push(i, j, i + around, j, j + around, i + around);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(position, 3));
  g.setAttribute("normal", new Float32BufferAttribute(normal, 3));
  g.setIndex(index);
  return g;
}

function plate(): Group {
  const group = new Group();
  const r = 8;
  const s = new Shape();
  s.moveTo(r, 0).lineTo(BED - r, 0).quadraticCurveTo(BED, 0, BED, r).lineTo(BED, BED - r).quadraticCurveTo(BED, BED, BED - r, BED);
  s.lineTo(r, BED).quadraticCurveTo(0, BED, 0, BED - r).lineTo(0, r).quadraticCurveTo(0, 0, r, 0);
  const top = new Mesh(new ShapeGeometry(s), new MeshStandardMaterial({ color: 0x1b2a44, roughness: 0.92, metalness: 0.1 }));
  top.position.z = -0.12;
  const lines: number[] = [];
  for (let i = 10; i < BED; i += 10) lines.push(i, 0, 0, i, BED, 0, 0, i, 0, BED, i, 0);
  const grid = new LineSegments(new BufferGeometry().setAttribute("position", new Float32BufferAttribute(lines, 3)), new LineBasicMaterial({ color: 0x5b7299, transparent: true, opacity: 0.32 }));
  grid.position.z = -0.06;
  group.add(top, grid);
  return group;
}

/** A brass nozzle pointing down, its tip at the origin. */
function brass(): Mesh[] {
  const material = new MeshStandardMaterial({ color: 0xe0a63a, roughness: 0.34, metalness: 0.2, emissive: 0x6b3d00, emissiveIntensity: 0.4 });
  const cone = new Mesh(new LatheGeometry([new Vector2(0, 0), new Vector2(0.7, 0), new Vector2(3.6, 4), new Vector2(3.6, 5.2), new Vector2(0, 5.2)], 24), material);
  const nut = new Mesh(new CylinderGeometry(4.6, 4.6, 3.6, 6), material);
  nut.position.y = 7;
  const neck = new Mesh(new CylinderGeometry(3, 3, 5, 24), material);
  neck.position.y = 11;
  // Three builds these along Y; the print grows along Z.
  for (const m of [cone, nut, neck]) {
    m.rotation.x = Math.PI / 2;
    [m.position.y, m.position.z] = [0, m.position.y];
  }
  return [cone, nut, neck];
}
