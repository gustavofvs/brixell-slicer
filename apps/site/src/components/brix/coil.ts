import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  NeutralToneMapping,
  OrthographicCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  ShadowMaterial,
  Vector3,
  VSMShadowMap,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const ALONG = 760;
const AROUND = 16;
const smooth = (v: number) => v * v * (3 - 2 * v);

export interface Spot {
  x: number;
  y: number;
  size: number;
}

/** A thick strand of filament that crosses the opening and winds itself under Brix. One unit is one pixel. */
export class Coil {
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(0, 1, 0, -1, -2000, 2000);
  private readonly renderer: WebGLRenderer;
  private readonly material = new MeshPhysicalMaterial({ roughness: 0.36, clearcoat: 0.55, clearcoatRoughness: 0.28 });
  private readonly geometry = new BufferGeometry();
  private readonly position = new BufferAttribute(new Float32Array(ALONG * AROUND * 3), 3);
  private readonly normal = new BufferAttribute(new Float32Array(ALONG * AROUND * 3), 3);
  private readonly light = new DirectionalLight(0xffffff, 1.75);
  private readonly wall = new Mesh(new PlaneGeometry(1, 1), new ShadowMaterial({ color: 0x5a2600, opacity: 0.26 }));
  private readonly pool: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly base = Array.from({ length: ALONG }, () => new Vector3());
  /** 0 on the way in, up to 1 at the last turn. */
  private readonly wound = new Float32Array(ALONG);
  private readonly now = Array.from({ length: ALONG }, () => new Vector3());
  private thick = 20;
  private spot: Spot = { x: 0, y: 0, size: 0 };
  private size = "";
  /** How far the turns open when the page moves on. Little on a phone, where the words come right below. */
  private spring = 0.85;

  constructor(canvas: HTMLCanvasElement) {
    const renderer = (this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true }));
    renderer.setClearColor(0, 0);
    renderer.toneMapping = NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = VSMShadowMap;
    const room = new PMREMGenerator(renderer);
    this.scene.environment = room.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.42;
    room.dispose();

    this.geometry.setAttribute("position", this.position);
    this.geometry.setAttribute("normal", this.normal);
    const index: number[] = [];
    for (let i = 0; i < ALONG - 1; i++)
      for (let j = 0; j < AROUND; j++) {
        const a = i * AROUND + j;
        const b = i * AROUND + ((j + 1) % AROUND);
        index.push(a, b, a + AROUND, b, b + AROUND, a + AROUND);
      }
    this.geometry.setIndex(index);
    const tube = new Mesh(this.geometry, this.material);
    tube.frustumCulled = false;
    tube.castShadow = tube.receiveShadow = true;
    this.wall.receiveShadow = true;

    const blot = document.createElement("canvas");
    blot.width = blot.height = 128;
    const c = blot.getContext("2d")!;
    const fade = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    fade.addColorStop(0, "rgb(1 22 39 / 0.42)");
    fade.addColorStop(0.55, "rgb(1 22 39 / 0.2)");
    fade.addColorStop(1, "rgb(1 22 39 / 0)");
    c.fillStyle = fade;
    c.fillRect(0, 0, 128, 128);
    this.pool = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: new CanvasTexture(blot), transparent: true, depthWrite: false, toneMapped: false }));

    const light = this.light;
    light.castShadow = true;
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.radius = 9;
    light.shadow.blurSamples = 16;
    light.shadow.bias = -0.002;
    this.scene.add(this.wall, this.pool, tube, light, light.target, new HemisphereLight(0xffffff, 0xffb070, 0.55));
  }

  setColor(color: string): void {
    this.material.color.set(color);
  }

  /** `width` and `height` of the opening, and where Brix is in it. */
  layout(width: number, height: number, spot: Spot): void {
    const key = [width, height, spot.x, spot.y, spot.size].map(Math.round).join();
    if (key === this.size) return;
    this.size = key;
    this.spot = spot;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, width * height > 1.5e6 ? 1.5 : 2));
    this.renderer.setSize(width, height, false);
    this.camera.right = width;
    this.camera.bottom = -height;
    this.camera.updateProjectionMatrix();

    const { x, y, size } = spot;
    this.thick = Math.max(9, size * 0.05);
    // The band of an inner page has room for less than the opening of the home page.
    const short = height < 640;
    const turns = short ? 1.6 : 2.8;
    const wide = size * 0.47;
    const floor = y + size * 0.4 + this.thick * turns * 1.72;
    const narrow = width < 960;
    this.spring = narrow || height < 640 ? 0.22 : 0.85;
    const lead: [number, number, number][] = narrow
      ? [
          [width + 90, y - size * 0.75, -20],
          [width * 0.8, y - size * 0.52, -20],
          [x - size * 0.45, y - size * 0.42, -30],
          [x - size * 0.66, y + size * 0.05, -10],
        ]
      : short
        ? [
            [width + 140, height * 0.42, -30],
            [Math.min(width + 20, x + size * 0.85), height * 0.24, -30],
            [x + size * 0.1, height * 0.2, -40],
            [x - size * 0.5, height * 0.34, -40],
            [x - size * 0.64, y + size * 0.12, -10],
          ]
        : [
          [width + 140, height * 0.1, -30],
          [width * 0.93, height * 0.23, -30],
          [x + size * 0.1, height * 0.2, -40],
          [x - size * 0.52, height * 0.3, -60],
          // One round loop, passing in front of itself.
          ...Array.from({ length: 13 }, (_, i): [number, number, number] => {
            const a = Math.PI * (0.9 + (i / 12) * 2.4);
            return [x - size * 0.72 + Math.cos(a) * size * 0.27, height * 0.62 - Math.sin(a) * size * 0.27, -70 + i * 10];
          }),
        ];
    const points = lead.map(([px, py, pz]) => new Vector3(px, -py, pz));
    const steps = Math.round(turns * 20);
    for (let i = 0; i <= steps; i++) {
      const a = Math.PI * 0.86 - (i / 20) * Math.PI * 2;
      const up = (i / 20) * this.thick * 1.72;
      points.push(new Vector3(x + Math.cos(a) * wide, -(floor - up - Math.sin(a) * -wide * 0.2), Math.sin(a) * -wide * 0.45));
    }
    const curve = new CatmullRomCurve3(points, false, "centripetal");
    curve.arcLengthDivisions = 900;
    const leadEnd = (lead.length + 0.5) / (points.length - 1);
    for (let i = 0; i < ALONG; i++) {
      const u = i / (ALONG - 1);
      curve.getPointAt(u, this.base[i]);
      const t = curve.getUtoTmapping(u, u * curve.getLength());
      this.wound[i] = t < leadEnd ? -1 + t / leadEnd : (t - leadEnd) / (1 - leadEnd);
    }

    const back = -wide * 0.6;
    this.wall.scale.set(width * 1.5, height * 1.5, 1);
    this.wall.position.set(width / 2, -height / 2, back);
    this.pool.scale.set(wide * 3.1, wide * 0.9, 1);
    this.pool.position.set(x, -(floor + this.thick * 0.6), back + 1);
    this.light.position.set(width / 2 - 500, -height / 2 + 700, 900);
    this.light.target.position.set(width / 2, -height / 2, 0);
    const reach = Math.hypot(width, height) / 2 + 100;
    Object.assign(this.light.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 10, far: 2600 });
    this.light.shadow.camera.updateProjectionMatrix();
  }

  /** `grown` is how much of the strand is out (0..1), `away` how far the opening has been scrolled. */
  draw(grown: number, time: number, away: number, pointer: { x: number; y: number; near: number }): void {
    const { base, now, wound, thick } = this;
    const end = Math.max(2, Math.round(grown * (ALONG - 1)));
    const reach = thick * 11;
    for (let i = 0; i <= end; i++) {
      const w = wound[i]!;
      const p = now[i]!.copy(base[i]!);
      const free = w < 0 ? smooth(Math.min(1, -w * 3)) : 0;
      // It floats on its way in; the turns under Brix rest, and open like a spring when the page moves on.
      p.x += Math.sin(time * 0.55 + i * 0.013) * thick * 0.55 * free;
      p.y += Math.sin(time * 0.7 + i * 0.017 + 1.3) * thick * 0.7 * free;
      p.y -= away * this.spot.size * this.spring * (w < 0 ? smooth(1 + w) : 1 - w * 0.9);
      if (pointer.near > 0.001 && free > 0) {
        const dx = p.x - pointer.x;
        const dy = p.y + pointer.y;
        const d = Math.hypot(dx, dy);
        const push = Math.exp(-((d / reach) ** 2)) * thick * 2.4 * pointer.near * free;
        p.x += (dx / (d + 1)) * push;
        p.y += (dy / (d + 1)) * push;
      }
    }
    tube(now, end, thick, this.position, this.normal);
    this.geometry.setDrawRange(0, end * AROUND * 6);
    this.pool.material.opacity = smooth(Math.min(1, Math.max(0, (grown - 0.45) / 0.4))) * (1 - Math.min(1, away * 1.4));
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.geometry.dispose();
    this.renderer.dispose();
  }
}

const tangent = new Vector3();
const side = new Vector3();
const lift = new Vector3();

/** A round tube along the first `end` points, closed by a soft tip. */
function tube(points: Vector3[], end: number, thick: number, position: BufferAttribute, normal: BufferAttribute): void {
  for (let i = 0; i <= end; i++) {
    const p = points[i]!;
    tangent.subVectors(points[Math.min(end, i + 1)]!, points[Math.max(0, i - 1)]!).normalize();
    // Carries the frame along, so the tube never twists.
    if (i === 0) side.set(0.2, 0.4, 0.9).cross(tangent);
    else side.addScaledVector(tangent, -side.dot(tangent));
    side.normalize();
    lift.crossVectors(tangent, side);
    const left = Math.min(1, p.distanceTo(points[end]!) / thick);
    // The tip is half a ball: its surface turns from the side to straight ahead.
    const round = Math.sqrt(1 - (1 - left) ** 2);
    const width = thick * round;
    const front = 1 - left;
    for (let j = 0; j < AROUND; j++) {
      const a = (j / AROUND) * Math.PI * 2;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const [x, y, z] = [side.x * c + lift.x * s, side.y * c + lift.y * s, side.z * c + lift.z * s];
      position.setXYZ(i * AROUND + j, p.x + x * width, p.y + y * width, p.z + z * width);
      normal.setXYZ(i * AROUND + j, x * round + tangent.x * front, y * round + tangent.y * front, z * round + tangent.z * front);
    }
  }
  position.needsUpdate = normal.needsUpdate = true;
}
