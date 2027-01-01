import type { ColorBy } from "../colorModes";
import { GizmoHelper, GizmoViewcube, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NeutralToneMapping, type Vector3 } from "three";
import { useEffects } from "@/lib/effects";
import type { ResolvedTheme } from "@/lib/theme";
import type { BedArea, Placement } from "../geometry";
import { DENSE_TRIANGLES } from "../meshCache";
import type { PlateObject, Tool } from "../state";
import type { PreviewPaths } from "../types";
import { Bed, releaseBedContext, retainBedContext } from "./Bed";
import type { BedModel } from "./bedModels";
import type { CutTool } from "../cut/useCut";
import { CutFace } from "./CutFace";
import { CutLine } from "./CutLine";
import { CutPlane, useSliced } from "./CutPlane";
import { BoxSelect } from "./BoxSelect";
import { CameraRig, isoPosition, type ViewRequest } from "./CameraRig";
import { riseOf } from "../assemble/assemble";
import type { AssembleTool } from "../assemble/useAssemble";
import { meshCache } from "../meshCache";
import type { MeasureTool } from "../measure/useMeasure";
import { earsOnPlate } from "../ears/ears";
import type { EarsTool } from "../ears/useEars";
import { EarDiscs, EarMarks } from "./EarMarks";
import { AssembleMarks } from "./AssembleMarks";
import { MeasureMarks } from "./MeasureMarks";
import { RoomForQuestions } from "./RoomForQuestions";
import { OtherPlates } from "./OtherPlates";
import { DragLink } from "./DragLink";
import { PartDrag, type DropHandlers } from "./PartDrag";
import { PlateFrame } from "./PlateFrame";
import { PlateGlide } from "./PlateGlide";
import { PlateControls, type PlateButton } from "./PlateControls";
import type { Painter } from "../painting/Painter";
import { offerPhoto } from "../platePicture";
import { BED_NAME, takePhoto } from "./platePhoto";
import { PlateMesh, disposeAllPlateGeometries } from "./PlateMesh";
import { useBelow } from "./useBelow";
import { VolumeMeshes } from "./VolumeMeshes";
import { readSceneTheme } from "./sceneTheme";
import { GLOW_LIGHT } from "./printing";
import { SliceAnimation } from "./SliceAnimation";
import { StillShadows, Studio } from "./Studio";
import { LIGHT_ABOVE, STILL_AFTER_MS, Toolpaths } from "./Toolpaths";
import { FirstCompile, quietShaders, WarmUp } from "./Warm";
import { t } from "@/i18n";

interface Props {
  theme: ResolvedTheme;
  bed: [number, number];
  /** The bed with the places it cannot print, for the parts to know. */
  area: BedArea;
  maxHeight: number;
  plateName: string;
  objects: PlateObject[];
  slotColors: string[];
  selection: number[];
  primaryId: number | null;
  tool: Tool;
  onSelect: (id: number | null, additive?: boolean) => void;
  /** Shift + drag box: the parts whose centre is inside it. */
  onBox: (ids: number[]) => void;
  /** Cut tool, while it is out on a part. */
  cut: CutTool | null;
  onMove: DropHandlers["onMove"];
  onPlace: (id: number, placement: Placement) => void;
  onLayFace: (id: number, normal: Vector3) => void;
  /** Measure tool, while it is out. */
  measure: MeasureTool | null;
  /** Assemble tool, while it is out. */
  assemble: AssembleTool | null;
  /** Brim ears tool, while it is out on a part. */
  ears: EarsTool | null;
  /** Paint tool, while it is out. */
  painter: Painter | null;
  /** Right click on a part: open its menu at that screen point. */
  onMenu: (id: number, x: number, y: number) => void;
  preview: { paths: PreviewPaths; upTo: number; moves: number | null; colorBy: ColorBy; hidden: ReadonlySet<string> } | null;
  slicingSince: number | null;
  view: ViewRequest;
  /** View cube faces in the order +X, -X, +Y, -Y, +Z, -Z. */
  cubeLabels: readonly string[];
  /** The printer's real plate model, when we have it. */
  bedModel: BedModel | null;
  /** Shortcuts drawn on the floor beside the plate (Prepare only). */
  plateButtons: PlateButton[] | null;
  /** Every plate of the project, laid out side by side as in Orca; null hides the others. */
  plates: {
    all: PlateObject[][];
    open: number;
    names: string[];
    onOpen: (index: number) => void;
    onOpenPart: DropHandlers["onOpenPart"];
    onMoveToPlate: DropHandlers["onMoveToPlate"];
    onAdd: () => void;
    addLabel: string;
  } | null;
}

/** Triangles the plate draws whole; above this, dense parts keep their light copy. */
const WHOLE_TRIANGLES = 4_000_000;
/** A frame slower than this (ms), this many times in a row, means the computer needs the light copies to turn smoothly. */
const SLOW_FRAME_MS = 30;
const SLOW_FRAMES = 6;

/** Watches the frames while the camera moves and tells when they come too slowly. */
function SlowFrames({ moving, onSlow }: { moving: boolean; onSlow: () => void }) {
  const last = useRef(0);
  const slow = useRef(0);
  useEffect(() => {
    last.current = 0;
    slow.current = 0;
  }, [moving]);
  useFrame(() => {
    if (!moving) return;
    const now = performance.now();
    const took = now - last.current;
    // A long gap is the hand standing still, not the drawing.
    if (last.current > 0 && took < 600) slow.current = took > SLOW_FRAME_MS ? slow.current + 1 : 0;
    last.current = now;
    if (slow.current >= SLOW_FRAMES) {
      slow.current = 0;
      onSlow();
    }
  });
  return null;
}

function WebGLCleanup() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    retainBedContext();
    return () => {
      releaseBedContext();
      disposeAllPlateGeometries();
      scene.environment?.dispose();
      gl.renderLists.dispose();
      gl.forceContextLoss();
      gl.dispose();
    };
  }, [gl, scene]);
  return null;
}

/** Lets a question show the parts it is about. */
function Photographer() {
  const get = useThree((s) => s.get);
  useEffect(
    () =>
      offerPhoto(() => {
        const { gl, scene, camera, invalidate } = get();
        return takePhoto(gl, scene, () => {
          gl.render(scene, camera);
          invalidate();
        });
      }),
    [get],
  );
  return null;
}

/**
 * The 3D plate. Z points up, like the printer, so positions here are the same
 * millimetres the slicer receives. Renders only when something changes or
 * moves, so an idle plate costs nothing.
 */
export const Viewport = memo(function Viewport(props: Props) {
  const {
    theme,
    bed,
    area,
    maxHeight,
    plateName,
    objects,
    slotColors,
    selection,
    primaryId,
    tool,
    onSelect,
    onBox,
    cut,
    onMove,
    onPlace,
    onLayFace,
    measure,
    assemble,
    ears,
    painter,
    onMenu,
    preview,
    slicingSince,
    view,
    cubeLabels,
    plateButtons,
    plates,
    bedModel,
  } = props;
  const [w, d] = bed;
  const [interacting, setInteracting] = useState(false);
  const [slowDevice, setSlowDevice] = useState(false);
  const [compiled, setCompiled] = useState(false);
  const onCompiled = useCallback(() => setCompiled(true), []);
  const full = useEffects().level === "full";
  const { triangles, dense } = useMemo(
    () => ({
      triangles: objects.reduce((sum, o) => sum + o.report.triangleCount, 0),
      dense: objects.some((o) => o.report.triangleCount > DENSE_TRIANGLES),
    }),
    [objects],
  );
  const lightParts = triangles > WHOLE_TRIANGLES || (slowDevice && interacting);

  const [cutFromAbove, setCutFromAbove] = useState(true);
  const sliced = useSliced(cut, cutFromAbove);

  // The mouse wheel sends a start and an end for every notch: wait a moment before calling it still.
  const stillTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(stillTimer.current), []);
  const scene = useMemo(() => readSceneTheme(theme), [theme]);
  // The cube draws its six faces again for every new list.
  const cubeFaces = useMemo(() => [...cubeLabels], [cubeLabels]);
  const focus = useMemo(() => {
    const sel = objects.filter((o) => selection.length === 0 || selection.includes(o.id));
    if (sel.length === 0) return null;
    return {
      min: [Math.min(...sel.map((o) => o.placement.x + o.footprint.minX)), Math.min(...sel.map((o) => o.placement.y + o.footprint.minY)), 0] as [
        number,
        number,
        number,
      ],
      max: [
        Math.max(...sel.map((o) => o.placement.x + o.footprint.maxX)),
        Math.max(...sel.map((o) => o.placement.y + o.footprint.maxY)),
        Math.max(...sel.map((o) => o.footprint.height)),
      ] as [number, number, number],
    };
  }, [objects, selection]);

  const [drag] = useState(() => new PartDrag());
  const several = plates !== null && plates.all.length > 1;
  const spread = assemble && slicingSince === null ? assemble.spread : 0;
  return (
    <Canvas
      frameloop={compiled ? "demand" : "never"}
      dpr={[1, 1.5]}
      shadows="percentage"
      gl={{ alpha: true, antialias: true, stencil: true, powerPreference: "high-performance" }}
      camera={{ up: [0, 0, 1], position: isoPosition(w, d).toArray(), fov: 38, near: 1, far: 6000 }}
      onPointerMissed={(e) => e.button === 0 && !painter && !cut?.placing && !ears && !measure && !assemble && onSelect(null)}
      onContextMenu={(e) => e.preventDefault()}
      // Neutral keeps filament colors as saturated as the spool; ACES washed them out.
      onCreated={({ gl }) => {
        gl.toneMapping = NeutralToneMapping;
        // Only the part being cut has a plane of its own.
        gl.localClippingEnabled = true;
        quietShaders(gl);
      }}
      aria-label={t.view.scene}
      className={tool === "layFace" || tool === "measure" || tool === "assemble" || tool === "paint" || tool === "brimEars" ? "cursor-crosshair" : undefined}
    >
      {/* The room dims a little while slicing, so the fresh plastic carries the scene. */}
      <hemisphereLight args={[scene.hemiSky, scene.hemiGround, slicingSince === null ? 0.9 : 0.6]} />
      <Studio intensity={slicingSince === null ? 0.75 : 0.5} />
      <StillShadows />
      <directionalLight
        position={[w * 0.35, -d * 0.25, 520]}
        intensity={slicingSince === null ? 1.8 : 1.3}
        // In the preview too: a light that stops casting shadows rebuilds every material.
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-w * 0.6}
        shadow-camera-right={w * 0.6}
        shadow-camera-top={d * 0.6}
        shadow-camera-bottom={-d * 0.6}
        shadow-camera-near={100}
        shadow-camera-far={1200}
        shadow-normalBias={0.6}
        target-position={[w / 2, d / 2, 0]}
      />
      <directionalLight position={[-w, d * 1.5, 260]} intensity={slicingSince === null ? 0.5 : 0.35} />
      <LightFromBelow at={[w / 2, d / 2]} />
      {full && <pointLight name={GLOW_LIGHT} intensity={0} distance={40} decay={2} />}
      <group name={BED_NAME}>
        <Bed size={bed} maxHeight={maxHeight} plateName={plateName} plateNumber={(plates?.open ?? 0) + 1} place={several ? "open" : "only"} scene={scene} model={bedModel} />
      </group>
      {several && !preview && slicingSince === null && <PlateFrame bed={bed} round={bedModel?.round ?? false} color={scene.accent} />}
      {plateButtons && !preview && slicingSince === null && <PlateControls bed={bed} buttons={plateButtons} scene={scene} />}
      {plates && !preview && slicingSince === null && (
        <OtherPlates
          bed={bed}
          maxHeight={maxHeight}
          plates={plates.all}
          open={plates.open}
          slotColors={slotColors}
          plateNames={plates.names}
          scene={scene}
          onOpen={plates.onOpen}
          onAdd={plates.onAdd}
          addLabel={plates.addLabel}
          bedModel={bedModel}
          drag={drag}
          draggable={tool === "move" || tool === "select"}
        />
      )}
      {preview ? (
        <Toolpaths
          paths={preview.paths}
          upTo={preview.upTo}
          moves={preview.moves}
          colorBy={preview.colorBy}
          hidden={preview.hidden}
          slotColors={slotColors}
          nozzleColor={scene.accent}
          interacting={interacting}
        />
      ) : (
        <>
          {objects.map((o) => (
            <group key={o.id} position-z={riseOf(o, spread, meshCache.getAny)}>
              <PlateMesh
                object={o}
                plate={plates?.open ?? 0}
                drag={drag}
                color={slotColors[o.filament - 1] ?? "#cccccc"}
                selected={selection.includes(o.id)}
                primary={o.id === primaryId}
                tool={slicingSince === null ? tool : "select"}
                bed={area}
                maxHeight={maxHeight}
                printing={slicingSince !== null}
                scene={scene}
                onSelect={onSelect}
                onPlace={onPlace}
                onLayFace={onLayFace}
                looker={slicingSince === null ? (measure ?? assemble) : null}
                ears={o.id === ears?.object.id ? ears : null}
                onMenu={onMenu}
                slotColors={slotColors}
                painter={slicingSince === null ? painter : null}
                light={lightParts}
                sliced={o.id === cut?.object.id ? sliced : null}
              />
            </group>
          ))}
          {slicingSince === null && !cut && <BoxSelect objects={objects} onBox={onBox} />}
          {cut && slicingSince === null && (
            <>
              <CutPlane tool={cut} scene={scene} fromAbove={cutFromAbove} onSide={setCutFromAbove} />
              {sliced && <CutFace plane={sliced} color={slotColors[cut.object.filament - 1] ?? "#cccccc"} accent={scene.accent} />}
              {!cut.placing && <CutLine object={cut.object} onPlane={cut.setPlane} />}
            </>
          )}
          {/* What is drawn beside a part but goes where it goes. */}
          {slicingSince === null &&
            objects.map((o) => (
              <group key={`w${o.id}`} name={`with-${o.id}`}>
                {o.volumes?.length ? <VolumeMeshes object={o} slotColors={slotColors} sliced={o.id === cut?.object.id ? sliced : null} spread={spread} /> : null}
                {o.brimEars && o.id !== ears?.object.id ? <EarDiscs ears={earsOnPlate(o)} color={slotColors[o.filament - 1] ?? "#cccccc"} /> : null}
              </group>
            ))}
          {ears && slicingSince === null && <EarMarks tool={ears} color={slotColors[ears.object.filament - 1] ?? "#cccccc"} accent={scene.accent} />}
          {assemble && slicingSince === null && <AssembleMarks tool={assemble} color={scene.accent} />}
          {measure && slicingSince === null && <MeasureMarks tool={measure} color={scene.accent} />}
          {slicingSince !== null && objects.length > 0 && (
            <SliceAnimation key={slicingSince} objects={objects} accent={scene.accent} dark={theme === "dark"} slotColors={slotColors} />
          )}
        </>
      )}
      <OrbitControls
        makeDefault
        target={[w / 2, d / 2, 0]}
        enableDamping={false}
        onStart={() => {
          window.clearTimeout(stillTimer.current);
          if (preview ? preview.paths.total > LIGHT_ABOVE : dense) setInteracting(true);
        }}
        onEnd={() => {
          stillTimer.current = window.setTimeout(() => setInteracting(false), STILL_AFTER_MS);
        }}
      />
      <CameraRig bed={bed} request={view} focus={focus} plates={plates?.all.length ?? 1} open={plates?.open ?? 0} previewing={preview !== null} />
      {plates && <DragLink drag={drag} plates={plates} bed={bed} selection={selection} onSelect={onSelect} onMove={onMove} />}
      <RoomForQuestions on={!preview} />
      {dense && !preview && !slowDevice && <SlowFrames moving={interacting} onSlow={() => setSlowDevice(true)} />}
      <WebGLCleanup />
      <FirstCompile onReady={onCompiled} />
      {compiled && <WarmUp />}
      <Photographer />
      {plates && <PlateGlide bed={bed} count={plates.all.length} open={plates.open} drag={drag} />}
      {/* Clickable view cube, bottom left (Anycubic Slicer Next / Orca position). */}
      <GizmoHelper alignment="bottom-left" margin={[72, 72]}>
        <GizmoViewcube
          faces={cubeFaces}
          color={scene.card}
          textColor={scene.foreground}
          strokeColor={scene.muted}
          hoverColor={scene.accent}
          opacity={0.92}
          // One Japanese or Chinese character says what takes a whole word elsewhere, and is unreadable at the size of one.
          font={`600 ${Math.max(...cubeLabels.map((l) => l.length)) <= 2 ? 52 : 18}px ui-sans-serif, -apple-system, sans-serif`}
        />
      </GizmoHelper>
    </Canvas>
  );
});

/** The room is lit from above, so the faces that rest on the plate get a light of their own while they are looked at. */
function LightFromBelow({ at: [x, y] }: { at: [number, number] }) {
  const below = useBelow();
  // Always there and only turned up: a light coming or going rebuilds every material.
  return <directionalLight position={[x - 220, y - 160, -480]} intensity={below ? 1.5 : 0} />;
}
