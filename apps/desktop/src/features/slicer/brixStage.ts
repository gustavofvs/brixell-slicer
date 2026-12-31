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
  Vector3,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import brixModel from "@/assets/brand/brix.glb?url";
import { BRIX_OVERSCAN, type BrixMotion } from "./brixMotion";
import { BrixRig } from "./brixRig";
import { BrixStrand } from "./brixStrand";

/**
 * The one place that draws Brix. Every Brix on screen shares this renderer and
 * gets the result copied to its own 2D canvas: browsers limit how many WebGL
 * contexts a page has, and the shaders compile only once.
 */
class BrixStage {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(24, 1, 1, 30);
  private readonly renderer: WebGLRenderer;
  private readonly rig: BrixRig;
  private readonly strand = new BrixStrand();
  private readonly strandMesh: Mesh;
  private readonly tip = new Vector3();
  private buffer = 0;

  constructor(renderer: WebGLRenderer, model: Group) {
    this.renderer = renderer;
    renderer.toneMapping = NeutralToneMapping;
    renderer.setPixelRatio(1);
    renderer.setClearColor(0, 0);
    renderer.setScissorTest(true);

    this.rig = new BrixRig(model);
    this.scene.add(this.rig.body);
    this.strandMesh = new Mesh(this.strand.geometry, new MeshStandardMaterial({ color: 0x35cdb8, emissive: 0x35cdb8, emissiveIntensity: 0.25, roughness: 0.3 }));
    this.strandMesh.frustumCulled = false;
    this.scene.add(this.strandMesh);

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

  /** Compiles aside what he is made of: drawing him first would stop the window. */
  async compile(): Promise<void> {
    await this.renderer.compileAsync(this.scene, this.camera);
  }

  /** Draws him as he is now over the whole canvas, which must be square. */
  draw(canvas: HTMLCanvasElement, motion: BrixMotion): void {
    const size = canvas.width;
    const context = canvas.getContext("2d");
    if (!context || size === 0 || this.renderer.getContext().isContextLost()) return;
    if (size > this.buffer) {
      this.buffer = size;
      this.renderer.setSize(size, size, false);
    }
    this.apply(motion);
    // Three counts the viewport from the bottom left, the 2D copy from the top.
    this.renderer.setViewport(0, 0, size, size);
    this.renderer.setScissor(0, 0, size, size);
    this.renderer.render(this.scene, this.camera);
    context.clearRect(0, 0, size, size);
    context.drawImage(this.renderer.domElement, 0, this.buffer - size, size, size, 0, 0, size, size);
  }

  private apply({ pose, eyes, reel, clock }: BrixMotion): void {
    this.rig.apply(pose, eyes, reel);
    const start = Math.max(0, pose.strandTail);
    const end = Math.min(1, pose.strand);
    this.strandMesh.visible = end - start > 0.02;
    if (!this.strandMesh.visible) return;
    this.rig.body.updateWorldMatrix(true, true);
    const tip = this.rig.tip.getWorldPosition(this.tip);
    const wrap = Math.min(1, Math.max(0, pose.wrap));
    this.strand.update(
      (out, s) => {
        // Over the head: a thread that waves from side to side, wider toward its end.
        const open = Math.min(1, s * 4);
        const swing = Math.sin(clock * 4.2 - s * 4.6) * (0.1 + 0.8 * s) * open;
        const depth = Math.cos(clock * 2.9 - s * 5) * 0.45 * s;
        const height = 1.6 * s - 0.45 * s * s;
        // Around the body: up out of the nozzle, then down in a widening coil.
        const turn = s * Math.PI * 4.4 - clock * 2.4;
        const wide = 1.62 * Math.min(1, s * 3.2) ** 0.7;
        out.set(
          tip.x + (swing * (1 - wrap) + Math.sin(turn) * wide * wrap),
          tip.y + (height * (1 - wrap) + (0.32 * Math.sin(Math.min(1, s * 4) * Math.PI) - 2 * Math.max(0, s - 0.12)) * wrap),
          tip.z + (depth * (1 - wrap) + Math.cos(turn) * wide * wrap),
        );
      },
      start,
      end,
      // Tapers at the loose end, and at the other one once it has let go of the nozzle.
      (s) => 0.046 * Math.min(1, (end - s) * 9 + 0.12) * Math.min(1, start > 0.01 ? (s - start) * 9 + 0.12 : 1),
    );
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
      renderer.debug.checkShaderErrors = import.meta.env.DEV;
      const made = new BrixStage(renderer, scene);
      await made.compile();
      return made;
    } catch (error) {
      console.warn("Brix 3D unavailable, using the picture", error);
      return null;
    }
  })();
  return stage;
}
