import {
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  WebGLRenderer,
  type Object3D,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import brixModel from "@/assets/brand/brix.glb?url";
import { BRIX_OVERSCAN, type BrixEyes, type BrixPose } from "./brixMotion";

const EYES: BrixEyes[] = ["Happy", "Open", "Sleep", "Cross"];

/**
 * The one place that draws Brix. Every Brix on screen shares this renderer and
 * gets the result copied to its own 2D canvas: browsers limit how many WebGL
 * contexts a page has, and the shaders compile only once.
 */
class BrixStage {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(24, 1, 1, 30);
  private readonly renderer: WebGLRenderer;
  private readonly brix: Group;
  private readonly parts = new Map<string, Object3D>();
  private readonly eyeRest = new Map<string, { x: number; y: number }>();
  private readonly drop = new MeshStandardMaterial();
  private readonly dropColor: MeshStandardMaterial["emissive"];
  private buffer = 0;

  constructor(renderer: WebGLRenderer, model: Group) {
    this.renderer = renderer;
    renderer.toneMapping = NeutralToneMapping;
    renderer.setPixelRatio(1);
    renderer.setClearColor(0, 0);
    renderer.setScissorTest(true);

    model.traverse((node) => {
      this.parts.set(node.name, node);
      if (node.name.startsWith("Eye")) this.eyeRest.set(node.name, { x: node.position.x, y: node.position.y });
    });
    // Its own copy of the glow material, to heat up without lighting the eyes.
    const filament = this.parts.get("Filament");
    if (filament instanceof Mesh && filament.material instanceof MeshStandardMaterial) {
      this.drop.copy(filament.material);
      filament.material = this.drop;
    }
    this.dropColor = this.drop.emissive.clone();

    this.brix = new Group();
    this.brix.add(model);
    this.scene.add(this.brix);

    const pmrem = new PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.5;
    // Off the cube map's seams, which speckle a face that points right at one.
    this.scene.environmentRotation.set(0.1, 0.4, 0);
    pmrem.dispose();
    // The room's ceiling lamp would white out the face when he looks up, and wash
    // out the blue. The face has its own painted reflection.
    const mirror: Record<string, number> = { BrixGlass: 0.012, BrixGloss: 0, BrixBlue: 0.3, BrixBlueBase: 0.3, BrixBrass: 0.95 };
    model.traverse((node) => {
      if (!(node instanceof Mesh) || !(node.material instanceof MeshStandardMaterial)) return;
      const intensity = mirror[node.material.name];
      if (intensity === undefined) return;
      node.material.envMap = this.scene.environment;
      node.material.envMapIntensity = intensity;
      node.material.envMapRotation.copy(this.scene.environmentRotation);
    });
    const key = new DirectionalLight(0xffffff, 1.5);
    key.position.set(-3, 5, 6);
    // Draws a cool edge around him, so the white body does not melt into a light theme.
    const rim = new DirectionalLight(0x9dbdff, 0.55);
    rim.position.set(4, 3, -5);
    this.scene.add(key, rim, new HemisphereLight(0xffffff, 0x7f93bd, 0.35));

    this.camera.position.set(0, 2.2, 9.7);
    this.camera.lookAt(0, 0.22, 0);
    // The box fits the model with its arms; the overscan is margin around it.
    this.camera.zoom = 1.06 / BRIX_OVERSCAN;
    this.camera.updateProjectionMatrix();
  }

  /** Draws a pose over the whole canvas, which must be square. */
  draw(canvas: HTMLCanvasElement, pose: BrixPose, eyes: BrixEyes): void {
    const size = canvas.width;
    const context = canvas.getContext("2d");
    if (!context || size === 0 || this.renderer.getContext().isContextLost()) return;
    if (size > this.buffer) {
      this.buffer = size;
      this.renderer.setSize(size, size, false);
    }
    this.apply(pose, eyes);
    // Three counts the viewport from the bottom left, the 2D copy from the top.
    this.renderer.setViewport(0, 0, size, size);
    this.renderer.setScissor(0, 0, size, size);
    this.renderer.render(this.scene, this.camera);
    context.clearRect(0, 0, size, size);
    context.drawImage(this.renderer.domElement, 0, this.buffer - size, size, size, 0, 0, size, size);
  }

  private apply(pose: BrixPose, eyes: BrixEyes): void {
    const wide = 1 / Math.sqrt(pose.stretch);
    this.brix.rotation.set(pose.pitch, pose.yaw, pose.roll, "ZXY");
    // Squashes towards the feet, not the centre.
    this.brix.position.y = pose.lift + pose.stretch - 1;
    this.brix.scale.set(wide, pose.stretch, wide);
    this.parts.get("ArmL")?.rotation.set(0, 0, -pose.armL);
    this.parts.get("ArmR")?.rotation.set(0, 0, pose.armR);

    for (const shape of EYES) {
      for (const side of ["L", "R"] as const) {
        const eye = this.parts.get(`Eye${shape}${side}`);
        const rest = this.eyeRest.get(`Eye${shape}${side}`);
        if (!eye || !rest) continue;
        eye.visible = shape === eyes;
        eye.position.x = rest.x + pose.gazeX;
        eye.position.y = rest.y + pose.gazeY;
        eye.rotation.z = side === "L" ? pose.worry : -pose.worry;
        eye.scale.y = Math.max(0.08, pose.lid);
      }
      const mouth = this.parts.get(`Mouth${shape}`);
      if (mouth) mouth.visible = shape === eyes;
    }
    this.drop.emissive.copy(this.dropColor).multiplyScalar(0.25 + pose.heat);
  }
}
export type { BrixStage };

let stage: Promise<BrixStage | null> | null = null;

/** Loads the model once. Null when this computer cannot draw it; the picture stays then. */
export function loadBrixStage(): Promise<BrixStage | null> {
  stage ??= (async () => {
    try {
      const { scene } = await new GLTFLoader().loadAsync(brixModel);
      const renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
      return new BrixStage(renderer, scene);
    } catch (error) {
      console.warn("Brix 3D unavailable, using the picture", error);
      return null;
    }
  })();
  return stage;
}
