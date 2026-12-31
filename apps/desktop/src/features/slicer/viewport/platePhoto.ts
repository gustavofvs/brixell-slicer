import { Box3, PerspectiveCamera, Vector3, type Object3D, type Scene, type WebGLRenderer } from "three";

/** Width over height of the picture. */
export const PHOTO_ASPECT = 2.5;
const PHOTO_WIDTH = 1040;
/** The bed's group, so the picture can keep it and leave the handles and labels out. */
export const BED_NAME = "bed";

const isPart = (o: Object3D) => o.name.startsWith("obj-");

/**
 * Draws the parts and the bed, without handles or labels, from a camera that frames them.
 * It borrows the canvas on screen and leaves it as it was before the browser paints.
 */
export function takePhoto(gl: WebGLRenderer, scene: Scene, redraw: () => void): string | null {
  const box = new Box3();
  for (const o of scene.children) if (isPart(o)) box.expandByObject(o);
  const { width, height } = gl.domElement;
  if (box.isEmpty() || width === 0 || height === 0) return null;

  const camera = new PerspectiveCamera(26, PHOTO_ASPECT, 1, 6000);
  camera.up.set(0, 0, 1);
  const center = box.getCenter(new Vector3());
  const size = box.getSize(new Vector3());
  const half = Math.tan((camera.fov * Math.PI) / 360);
  const across = Math.hypot(size.x, size.y) / 2;
  const reach = Math.max((size.z / 2 + across * 0.35) / half, across / (half * PHOTO_ASPECT)) * 1.05 + across * 0.7;
  camera.position.copy(center).addScaledVector(new Vector3(-0.5, -1, 0.5).normalize(), Math.max(reach, 60));
  camera.lookAt(center);

  // As large as the shape fits in the canvas.
  const w = Math.floor(Math.min(width, height * PHOTO_ASPECT));
  const h = Math.floor(w / PHOTO_ASPECT);
  const out = document.createElement("canvas");
  out.width = Math.min(PHOTO_WIDTH, w);
  out.height = Math.round(out.width / PHOTO_ASPECT);
  const ctx = out.getContext("2d");
  if (!ctx) return null;

  const hidden = scene.children.filter((o) => o.visible && !isPart(o) && o.name !== BED_NAME && !("isLight" in o));
  const ratio = gl.getPixelRatio();
  try {
    for (const o of hidden) o.visible = false;
    gl.setViewport(0, 0, w / ratio, h / ratio);
    gl.clear();
    gl.render(scene, camera);
    // The viewport counts from the bottom, the picture from the top.
    ctx.drawImage(gl.domElement, 0, height - h, w, h, 0, 0, out.width, out.height);
  } finally {
    for (const o of hidden) o.visible = true;
    gl.setViewport(0, 0, width / ratio, height / ratio);
    redraw();
  }
  return out.toDataURL("image/png");
}
