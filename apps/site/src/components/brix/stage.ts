import { Color, DirectionalLight, HemisphereLight, Mesh, MeshStandardMaterial, NeutralToneMapping, PerspectiveCamera, PMREMGenerator, Scene, Vector3, WebGLRenderer } from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { BRIX_OVERSCAN, type BrixMotion } from "@app/features/slicer/brixMotion";
import { BrixRig } from "@app/features/slicer/brixRig";
import { BrixStrand } from "@app/features/slicer/brixStrand";

/**
 * Draws Brix on one canvas. The model and every movement are the app's; only the drawing is the
 * site's own, because here there is a single, much larger Brix.
 */
export class Stage {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(24, 1, 1, 30);
  private readonly strand = new BrixStrand();
  private readonly strandMaterial = new MeshStandardMaterial({ emissiveIntensity: 0.25, roughness: 0.3 });
  private readonly strandMesh = new Mesh(this.strand.geometry, this.strandMaterial);
  private readonly tip = new Vector3();
  private size = 0;

  private constructor(
    private readonly renderer: WebGLRenderer,
    private readonly rig: BrixRig,
    model: Mesh["parent"],
  ) {
    renderer.toneMapping = NeutralToneMapping;
    renderer.setClearColor(0, 0);
    this.scene.add(rig.body, this.strandMesh);
    this.strandMesh.frustumCulled = false;

    const pmrem = new PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.5;
    this.scene.environmentRotation.set(0.1, 0.4, 0);
    pmrem.dispose();
    // As in the app: the room's lamp would white out the face and wash out the blue.
    const mirror: Record<string, number> = { BrixGlass: 0.012, BrixGloss: 0, BrixBlue: 0.3, BrixBlueBase: 0.3, BrixBrass: 0.95 };
    model?.traverse((node) => {
      if (!(node instanceof Mesh) || !(node.material instanceof MeshStandardMaterial)) return;
      const intensity = mirror[node.material.name];
      if (intensity === undefined) return;
      node.material.envMap = this.scene.environment;
      node.material.envMapIntensity = intensity;
      node.material.envMapRotation.copy(this.scene.environmentRotation);
    });
    const key = new DirectionalLight(0xffffff, 1.5);
    key.position.set(-3, 5, 6);
    const rim = new DirectionalLight(0x9dbdff, 0.55);
    rim.position.set(4, 3, -5);
    this.scene.add(key, rim, new HemisphereLight(0xffffff, 0x7f93bd, 0.35));
    this.camera.position.set(0, 2.2, 9.7);
    this.camera.lookAt(0, 0.22, 0);
    this.camera.zoom = 1.06 / BRIX_OVERSCAN;
    this.camera.updateProjectionMatrix();
  }

  static async load(canvas: HTMLCanvasElement): Promise<Stage> {
    const { scene } = await new GLTFLoader().loadAsync("/app/brix.glb");
    const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
    return new Stage(renderer, new BrixRig(scene), scene);
  }

  setThread(color: string): void {
    const c = new Color(color);
    this.strandMaterial.color.copy(c);
    this.strandMaterial.emissive.copy(c);
    this.rig.setFilament(c);
  }

  /** `size` is in pixels of the screen. */
  draw(size: number, { pose, eyes, reel, clock }: BrixMotion): void {
    if (size !== this.size) {
      this.size = size;
      this.renderer.setSize(size, size, false);
    }
    this.rig.apply(pose, eyes, reel);
    const start = Math.max(0, pose.strandTail);
    const end = Math.min(1, pose.strand);
    this.strandMesh.visible = end - start > 0.02;
    if (this.strandMesh.visible) {
      this.rig.body.updateWorldMatrix(true, true);
      const tip = this.rig.tip.getWorldPosition(this.tip);
      const wrap = Math.min(1, Math.max(0, pose.wrap));
      this.strand.update(
        (out, s) => {
          const open = Math.min(1, s * 4);
          const swing = Math.sin(clock * 4.2 - s * 4.6) * (0.1 + 0.8 * s) * open;
          const depth = Math.cos(clock * 2.9 - s * 5) * 0.45 * s;
          const height = 1.6 * s - 0.45 * s * s;
          const turn = s * Math.PI * 4.4 - clock * 2.4;
          const wide = 1.62 * Math.min(1, s * 3.2) ** 0.7;
          out.set(
            tip.x + swing * (1 - wrap) + Math.sin(turn) * wide * wrap,
            tip.y + height * (1 - wrap) + (0.32 * Math.sin(Math.min(1, s * 4) * Math.PI) - 2 * Math.max(0, s - 0.12)) * wrap,
            tip.z + depth * (1 - wrap) + Math.cos(turn) * wide * wrap,
          );
        },
        start,
        end,
        (s) => 0.046 * Math.min(1, (end - s) * 9 + 0.12) * Math.min(1, start > 0.01 ? (s - start) * 9 + 0.12 : 1),
      );
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.strand.dispose();
    this.renderer.dispose();
  }
}
