import { Group, Mesh, MeshStandardMaterial, Vector3, type Color, type Object3D } from "three";
import type { BrixEyes, BrixPose } from "./brixMotion";

const FACES: BrixEyes[] = ["Happy", "Open", "Sleep", "Cross"];

/** Puts a pose on the model of Brix. The parts are the nodes of brix.glb. */
export class BrixRig {
  /** Everything that moves; place it by its parent. */
  readonly body = new Group();
  /** The drop on the tip of the nozzle: where filament comes out, along its +Y. */
  readonly tip: Object3D;
  private readonly parts = new Map<string, Object3D>();
  private readonly eyeRest = new Map<string, { x: number; y: number }>();
  private readonly shoulder = new Vector3();
  private readonly drop = new MeshStandardMaterial();
  private readonly dropColor: Color;

  constructor(model: Object3D) {
    model.traverse((node) => {
      this.parts.set(node.name, node);
      if (node.name.startsWith("Eye")) this.eyeRest.set(node.name, { x: node.position.x, y: node.position.y });
    });
    const hand = this.parts.get("ArmR");
    if (hand) this.shoulder.copy(hand.position);
    // Its own copy of the glow material, to heat up without lighting the eyes.
    const filament = this.parts.get("Filament");
    this.tip = filament ?? model;
    if (filament instanceof Mesh && filament.material instanceof MeshStandardMaterial) {
      this.drop.copy(filament.material);
      filament.material = this.drop;
      // The drop hangs from the nozzle when it swings.
      this.parts.get("Nozzle")?.attach(filament);
    }
    this.dropColor = this.drop.emissive.clone();
    this.body.name = "brix-body";
    this.body.add(model);
  }

  /** Loads his spool and nozzle with the filament in use. */
  setFilament(color: Color): void {
    this.drop.color.copy(color);
    this.dropColor.copy(color);
    this.body.traverse((node) => {
      if (node instanceof Mesh && node.material instanceof MeshStandardMaterial && node.material.name === "BrixFilament") node.material.color.copy(color);
    });
  }

  apply(pose: BrixPose, eyes: BrixEyes, reel: number): void {
    const wide = 1 / Math.sqrt(pose.stretch);
    this.body.rotation.set(pose.pitch, pose.yaw, pose.roll, "ZXY");
    // Squashes towards the feet, not the centre.
    this.body.position.set(pose.shift, pose.lift + pose.stretch - 1, 0);
    this.body.scale.set(wide, pose.stretch, wide);
    this.parts.get("ArmL")?.rotation.set(pose.reachL, 0, -pose.armL);
    this.parts.get("ArmR")?.rotation.set(pose.reachR, 0, pose.armR);
    const hand = this.parts.get("ArmR");
    if (hand) hand.position.set(this.shoulder.x + pose.tap * 0.62, this.shoulder.y + pose.tap * 0.98, this.shoulder.z);
    this.parts.get("Nozzle")?.rotation.set(pose.bobX, 0, pose.bobZ);
    this.parts.get("Reel")?.rotation.set(0, 0, reel);

    for (const shape of FACES) {
      for (const side of ["L", "R"] as const) {
        const eye = this.parts.get(`Eye${shape}${side}`);
        const rest = this.eyeRest.get(`Eye${shape}${side}`);
        if (!eye || !rest) continue;
        eye.visible = shape === eyes;
        eye.position.x = rest.x + pose.gazeX;
        eye.position.y = rest.y + pose.gazeY;
        eye.rotation.z = side === "L" ? pose.worry : -pose.worry;
        eye.scale.y = Math.max(0.08, side === "L" ? Math.min(pose.lid, 1 - pose.wink) : pose.lid);
      }
      const mouth = this.parts.get(`Mouth${shape}`);
      if (!mouth) continue;
      mouth.visible = shape === eyes;
      mouth.scale.y = pose.mouth;
    }
    this.drop.emissive.copy(this.dropColor).multiplyScalar(0.25 + pose.heat);
  }
}
