//! 3MF reader: core spec plus the production extension's `p:path`, which
//! OrcaSlicer, Bambu Studio and PrusaSlicer use to split objects into files.

use crate::geometry::{Transform, Vec3};
use crate::mesh::Mesh;
use crate::painted::{Channel, Codes, Painted};
use crate::{LoadError, LoadedExtras, LoadedObject, LoadedPart, PartKind};
use memchr::{memchr, memmem, memrchr};
use quick_xml::XmlVersion;
use quick_xml::events::{BytesStart, Event};
use quick_xml::reader::Reader;
use std::collections::{BTreeMap, HashMap};
use std::io::{BufReader, Read, Seek};
use std::str::FromStr;
use std::sync::OnceLock;
use zip::ZipArchive;

const DEFAULT_MODEL_PATH: &str = "3D/3dmodel.model";
/// Guards against component cycles and absurdly deep nesting.
const MAX_DEPTH: usize = 16;
/// Copies of copies grow fast: past these, a small file would fill the memory.
const MAX_VISITS: usize = 1_000_000;
const MAX_ELEMENTS: usize = 150_000_000;
/// Refuses parts that would decompress to more than this (zip bombs).
const MAX_PART_BYTES: u64 = 2 * 1024 * 1024 * 1024;

fn err(msg: impl Into<String>) -> LoadError {
    LoadError::ThreeMf(msg.into())
}

#[derive(Debug, Default)]
struct ObjectDef {
    name: Option<String>,
    mesh: Option<Mesh>,
    paint: Vec<TrianglePaint>,
    components: Vec<Component>,
}

/// A painted triangle and the code of each of its paints, by [`Channel`].
type TrianglePaint = (u32, Codes);

/// A mesh found under an object: one of Bambu Studio's parts.
struct Piece {
    /// Its object's id, as the settings file tells parts apart.
    id: u32,
    name: Option<String>,
    mesh: Mesh,
    paint: Vec<Painted>,
}

#[derive(Debug, Clone)]
struct Component {
    object_id: u32,
    transform: Transform,
    /// Model file holding the object, when not the current one.
    path: Option<String>,
}

#[derive(Debug, Default)]
struct ModelFile {
    /// Multiplier that converts the file's unit to millimetres.
    unit_to_mm: f32,
    objects: HashMap<u32, ObjectDef>,
    build: Vec<Component>,
}

pub fn parse<R: Read + Seek>(
    reader: R,
    fallback_name: &str,
) -> Result<Vec<LoadedObject>, LoadError> {
    let mut zip = ZipArchive::new(reader).map_err(|e| err(format!("not a 3MF package ({e})")))?;
    let root = root_model_path(&mut zip).unwrap_or_else(|| DEFAULT_MODEL_PATH.to_owned());

    let mut files: HashMap<String, ModelFile> = HashMap::new();
    load_file(&mut zip, &root, &mut files)?;

    let build = files[&root].build.clone();
    if build.is_empty() {
        return Err(err("the build has no items"));
    }

    let setup = object_setup(&mut zip);
    let mut out = Vec::with_capacity(build.len());
    let mut budget = Budget {
        visits: MAX_VISITS,
        elements: MAX_ELEMENTS,
    };
    for (i, item) in build.iter().enumerate() {
        let path = item.path.clone().unwrap_or_else(|| root.clone());
        let mut pieces = Vec::new();
        let mut name = None;
        collect(
            &mut zip,
            &mut files,
            &path,
            item.object_id,
            &item.transform,
            0,
            &mut budget,
            &mut pieces,
            &mut name,
        )?;
        let unit = files[&root].unit_to_mm;
        if (unit - 1.0).abs() > f32::EPSILON {
            for piece in &mut pieces {
                piece.mesh = piece.mesh.transformed(&Transform::scale(unit));
                for p in &mut piece.paint {
                    p.corners = p.corners.map(|c| c * unit);
                }
            }
        }
        let own = setup.get(&item.object_id);
        let (mesh, extras) = assemble(pieces, own);
        let real = |v: &Vec3| v.x.is_finite() && v.y.is_finite() && v.z.is_finite();
        if !mesh.vertices.iter().all(real) {
            return Err(err("a part is placed too far away"));
        }
        let named = own.and_then(|o| o.name());
        let name = named.or(name).unwrap_or_else(|| {
            if build.len() == 1 {
                fallback_name.to_owned()
            } else {
                format!("{fallback_name} {}", i + 1)
            }
        });
        out.push(LoadedObject { name, mesh, extras });
    }
    Ok(out)
}

/// What Bambu Studio and OrcaSlicer write about an object or a part besides its mesh.
#[derive(Debug, Default)]
struct Setup {
    id: u32,
    kind: PartKind,
    values: BTreeMap<String, String>,
    parts: Vec<Setup>,
}

impl Setup {
    fn name(&self) -> Option<String> {
        let name = self.values.get("name")?;
        (!name.trim().is_empty()).then(|| name.clone())
    }

    /// Filament slot from 1, 0 when it has none of its own.
    fn filament(&self) -> u8 {
        let slot = self.values.get("extruder");
        slot.and_then(|v| v.trim().parse().ok()).unwrap_or(0)
    }

    /// Everything else: print settings, along with names nobody here knows.
    fn settings(&self) -> BTreeMap<String, String> {
        let mut values = self.values.clone();
        for other in ["name", "extruder", "matrix"] {
            values.remove(other);
        }
        values.retain(|k, _| !k.starts_with("source_"));
        values
    }
}

/// The objects of `Metadata/model_settings.config`, by id.
fn object_setup<R: Read + Seek>(zip: &mut ZipArchive<R>) -> HashMap<u32, Setup> {
    const PATH: &str = "Metadata/model_settings.config";
    let Ok(entry) = zip.by_name(PATH) else {
        return HashMap::new();
    };
    let mut reader = Reader::from_reader(BufReader::new(entry.take(64 * 1024 * 1024)));
    let (mut out, mut buf) = (HashMap::new(), Vec::new());
    let (mut object, mut part): (Option<Setup>, Option<Setup>) = (None, None);
    // A file cut short or broken still gives what came before.
    while let Ok(event) = reader.read_event_into(&mut buf) {
        match event {
            Event::Eof => break,
            Event::Start(e) | Event::Empty(e) => match e.local_name().into_inner() {
                "object" => {
                    object = attr_u32(&e, "id").ok().map(|id| Setup {
                        id,
                        ..Default::default()
                    });
                }
                "part" if object.is_some() => {
                    part = attr_u32(&e, "id").ok().map(|id| Setup {
                        id,
                        kind: match attr(&e, "subtype").as_deref() {
                            Some("negative_part") => PartKind::Negative,
                            Some("modifier_part") => PartKind::Modifier,
                            Some("support_blocker") => PartKind::SupportBlocker,
                            Some("support_enforcer") => PartKind::SupportEnforcer,
                            _ => PartKind::Part,
                        },
                        ..Default::default()
                    });
                }
                "metadata" => {
                    if let Some(to) = part.as_mut().or(object.as_mut())
                        && let (Some(k), Some(v)) = (attr(&e, "key"), attr(&e, "value"))
                    {
                        to.values.insert(k, v);
                    }
                }
                _ => {}
            },
            Event::End(e) => match e.local_name().into_inner() {
                "part" => {
                    if let (Some(o), Some(p)) = (object.as_mut(), part.take()) {
                        o.parts.push(p);
                    }
                }
                "object" => {
                    if let Some(o) = object.take() {
                        out.insert(o.id, o);
                    }
                }
                _ => {}
            },
            _ => {}
        }
        buf.clear();
    }
    out
}

/// More parts than this become one mesh, painted in their filaments.
const MAX_PARTS: usize = 64;

/// The mesh of an object and what the file tells about it.
fn assemble(pieces: Vec<Piece>, setup: Option<&Setup>) -> (Mesh, LoadedExtras) {
    let filament = setup.map_or(0, Setup::filament);
    let count = pieces.len();
    let mut parts: Vec<LoadedPart> = pieces
        .into_iter()
        .enumerate()
        .map(|(i, piece)| {
            let own = setup.and_then(|o| {
                let here = o.parts.get(i).filter(|p| p.id == piece.id);
                here.filter(|_| o.parts.len() == count)
                    .or_else(|| o.parts.iter().find(|p| p.id == piece.id))
            });
            LoadedPart {
                name: own.and_then(Setup::name).or(piece.name).unwrap_or_default(),
                mesh: piece.mesh,
                kind: own.map_or(PartKind::Part, |p| p.kind),
                filament: own.map_or(0, Setup::filament),
                paint: piece.paint,
                settings: own.map(Setup::settings).unwrap_or_default(),
            }
        })
        .filter(|p| !p.mesh.triangles.is_empty())
        .collect();
    // The others are attached to the first that prints.
    if let Some(first) = parts.iter().position(|p| p.kind == PartKind::Part) {
        let first = parts.remove(first);
        parts.insert(0, first);
    }
    let mut settings = setup.map(Setup::settings).unwrap_or_default();
    if let [only] = &parts[..] {
        settings.extend(only.settings.clone());
    }
    let base = parts.first().map_or(0, |p| p.filament);
    let filament = if base > 0 { base } else { filament };
    let object = setup.map_or(0, Setup::filament);
    for p in &mut parts {
        if p.filament == 0 && p.kind == PartKind::Part {
            p.filament = object;
        }
    }

    let mut mesh = Mesh::default();
    let mut paint = Vec::new();
    for p in parts.iter().filter(|p| p.kind == PartKind::Part) {
        let under = if p.filament == filament {
            0
        } else {
            p.filament
        };
        if under > 0 {
            let by_place: HashMap<_, &Painted> =
                p.paint.iter().map(|q| (place(&q.corners), q)).collect();
            paint.extend(p.mesh.triangles.iter().map(|t| {
                let corners = t.map(|i| p.mesh.vertices[i as usize]);
                let codes = by_place.get(&place(&corners)).map(|q| q.codes.clone());
                Painted {
                    // The codes count from the corner they were written for.
                    corners: by_place
                        .get(&place(&corners))
                        .map_or(corners, |q| q.corners),
                    codes: codes.unwrap_or_default(),
                    under,
                }
            }));
        } else {
            paint.extend(p.paint.iter().cloned());
        }
        mesh.append(&p.mesh);
    }

    let differs = |p: &LoadedPart| {
        p.kind != PartKind::Part || p.filament != filament || !p.settings.is_empty()
    };
    let painted = parts.iter().skip(1).any(|p| !p.paint.is_empty());
    let others = parts.iter().any(|p| p.kind != PartKind::Part);
    let apart = parts.len() > 1
        && parts.len() <= MAX_PARTS
        && parts[0].kind == PartKind::Part
        && parts[1..].iter().any(differs);
    if apart && painted {
        // Only whole objects hold paint: the parts that print become one, and
        // what is left stays attached to it.
        let (mut whole, rest): (Vec<_>, Vec<_>) =
            parts.into_iter().partition(|p| p.kind == PartKind::Part);
        let mut first = whole.swap_remove(0);
        (first.mesh, first.paint) = (mesh.clone(), paint.clone());
        parts = std::iter::once(first).chain(rest).collect();
    }
    let extras = LoadedExtras {
        filament,
        paint,
        settings,
        parts: if apart && (others || !painted) {
            parts
        } else {
            Vec::new()
        },
    };
    (mesh, extras)
}

/// Tells a triangle by where its corners are, whichever comes first.
fn place(corners: &[Vec3; 3]) -> [[u32; 3]; 3] {
    let mut k = corners.map(|c| [c.x.to_bits(), c.y.to_bits(), c.z.to_bits()]);
    k.sort_unstable();
    k
}

/// How much one file may still unfold into.
struct Budget {
    visits: usize,
    elements: usize,
}

impl Budget {
    fn spend(&mut self, mesh: Option<&Mesh>) -> Result<(), LoadError> {
        let elements = mesh.map_or(0, |m| m.vertices.len().max(m.triangles.len()));
        match (
            self.visits.checked_sub(1),
            self.elements.checked_sub(elements),
        ) {
            (Some(v), Some(e)) => (self.visits, self.elements) = (v, e),
            _ => return Err(err("the parts unfold into too many triangles")),
        }
        Ok(())
    }
}

#[allow(clippy::too_many_arguments)]
fn collect<R: Read + Seek>(
    zip: &mut ZipArchive<R>,
    files: &mut HashMap<String, ModelFile>,
    path: &str,
    object_id: u32,
    transform: &Transform,
    depth: usize,
    budget: &mut Budget,
    out: &mut Vec<Piece>,
    name: &mut Option<String>,
) -> Result<(), LoadError> {
    if depth > MAX_DEPTH {
        return Err(err("components nested too deep (or in a loop)"));
    }
    load_file(zip, path, files)?;
    let object = files[path]
        .objects
        .get(&object_id)
        .ok_or_else(|| err(format!("object {object_id} not found in {path}")))?;
    if name.is_none() {
        name.clone_from(&object.name);
    }
    budget.spend(object.mesh.as_ref())?;
    if let Some(mesh) = &object.mesh {
        let paint = object.paint.iter().filter_map(|(t, codes)| {
            let tri = mesh.triangles.get(*t as usize)?;
            Some(Painted {
                corners: tri.map(|i| transform.apply(mesh.vertices[i as usize])),
                codes: codes.clone(),
                under: 0,
            })
        });
        out.push(Piece {
            id: object_id,
            name: object.name.clone(),
            paint: paint.collect(),
            mesh: mesh.transformed(transform),
        });
    }
    let components = object.components.clone();
    for c in components {
        let child_path = c.path.clone().unwrap_or_else(|| path.to_owned());
        let child_transform = transform.then_after(&c.transform);
        collect(
            zip,
            files,
            &child_path,
            c.object_id,
            &child_transform,
            depth + 1,
            budget,
            out,
            name,
        )?;
    }
    Ok(())
}

fn load_file<R: Read + Seek>(
    zip: &mut ZipArchive<R>,
    path: &str,
    files: &mut HashMap<String, ModelFile>,
) -> Result<(), LoadError> {
    if files.contains_key(path) {
        return Ok(());
    }
    let entry = zip
        .by_name(path)
        .map_err(|_| err(format!("missing part {path}")))?;
    if entry.size() > MAX_PART_BYTES {
        return Err(err(format!("part {path} is too large")));
    }
    let model = parse_model(entry.take(MAX_PART_BYTES))?;
    files.insert(path.to_owned(), model);
    Ok(())
}

/// Finds the main model part through `_rels/.rels`.
fn root_model_path<R: Read + Seek>(zip: &mut ZipArchive<R>) -> Option<String> {
    let entry = zip.by_name("_rels/.rels").ok()?;
    let mut reader = Reader::from_reader(BufReader::new(entry));
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf).ok()? {
            Event::Eof => return None,
            Event::Start(e) | Event::Empty(e) if e.local_name().into_inner() == "Relationship" => {
                let ty = attr(&e, "Type").unwrap_or_default();
                if ty.ends_with("/3dmodel") {
                    return attr(&e, "Target").map(|t| normalize_path(&t));
                }
            }
            _ => {}
        }
        buf.clear();
    }
}

fn normalize_path(p: &str) -> String {
    p.trim_start_matches('/').to_owned()
}

fn attr(e: &BytesStart<'_>, name: &str) -> Option<String> {
    e.attributes().flatten().find_map(|a| {
        (a.key.local_name().into_inner() == name)
            .then(|| {
                a.normalized_value(XmlVersion::Implicit1_0)
                    .ok()
                    .map(|v| v.into_owned())
            })
            .flatten()
    })
}

fn attr_u32(e: &BytesStart<'_>, name: &str) -> Result<u32, LoadError> {
    attr(e, name)
        .and_then(|v| v.trim().parse::<u32>().ok())
        .ok_or_else(|| err(format!("bad or missing attribute {}", name)))
}

fn component(e: &BytesStart<'_>) -> Result<Component, LoadError> {
    let transform = match attr(e, "transform") {
        Some(t) => Transform::from_3mf(&t).ok_or_else(|| err("bad transform"))?,
        None => Transform::IDENTITY,
    };
    Ok(Component {
        object_id: attr_u32(e, "objectid")?,
        transform,
        path: attr(e, "path").map(|p| normalize_path(&p)),
    })
}

fn unit_to_mm(unit: Option<&str>) -> Result<f32, LoadError> {
    Ok(match unit.unwrap_or("millimeter") {
        "micron" => 0.001,
        "millimeter" => 1.0,
        "centimeter" => 10.0,
        "inch" => 25.4,
        "foot" => 304.8,
        "meter" => 1000.0,
        other => return Err(err(format!("unknown unit {other}"))),
    })
}

fn parse_model<R: Read>(input: R) -> Result<ModelFile, LoadError> {
    let (outline, runs) = split_model(input)?;
    let mut runs = runs.into_iter();
    let mut reader = Reader::from_reader(outline.as_slice());
    let mut buf = Vec::new();
    let mut model = ModelFile {
        unit_to_mm: 1.0,
        ..Default::default()
    };

    let mut current: Option<(u32, ObjectDef)> = None;
    let mut vertices: Vec<Vec3> = Vec::new();
    let mut triangles: Vec<[u32; 3]> = Vec::new();
    let mut paint: Vec<TrianglePaint> = Vec::new();
    let mut in_build = false;

    loop {
        let event = reader
            .read_event_into(&mut buf)
            .map_err(|e| err(format!("bad XML: {e}")))?;
        match event {
            Event::Eof => break,
            Event::Start(e) | Event::Empty(e) => match e.local_name().into_inner() {
                "model" => model.unit_to_mm = unit_to_mm(attr(&e, "unit").as_deref())?,
                "object" => {
                    let id = attr_u32(&e, "id")?;
                    let def = ObjectDef {
                        name: attr(&e, "name").filter(|n| !n.trim().is_empty()),
                        ..Default::default()
                    };
                    current = Some((id, def));
                    vertices.clear();
                    triangles.clear();
                    paint.clear();
                }
                RUN => match runs
                    .next()
                    .ok_or_else(|| err("bad XML: unexpected element"))?
                {
                    Run::Vertices(v) if vertices.is_empty() => vertices = v,
                    Run::Vertices(v) => vertices.extend(v),
                    Run::Triangles(t, p) => {
                        let before = triangles.len() as u32;
                        paint.extend(p.into_iter().map(|(i, c)| (i + before, c)));
                        if triangles.is_empty() {
                            triangles = t;
                        } else {
                            triangles.extend(t);
                        }
                    }
                },
                "component" => {
                    let (_, def) = current
                        .as_mut()
                        .ok_or_else(|| err("component outside an object"))?;
                    def.components.push(component(&e)?);
                }
                "build" => in_build = true,
                "item" if in_build => model.build.push(component(&e)?),
                _ => {}
            },
            Event::End(e) => match e.local_name().into_inner() {
                "mesh" => {
                    let (_, def) = current
                        .as_mut()
                        .ok_or_else(|| err("mesh outside an object"))?;
                    let n = vertices.len() as u32;
                    if triangles.iter().flatten().any(|&i| i >= n) {
                        return Err(err("triangle points to a vertex that does not exist"));
                    }
                    def.mesh = Some(Mesh {
                        vertices: std::mem::take(&mut vertices),
                        triangles: std::mem::take(&mut triangles),
                    });
                    def.paint = std::mem::take(&mut paint);
                }
                "object" => {
                    if let Some((id, def)) = current.take() {
                        model.objects.insert(id, def);
                    }
                }
                "build" => in_build = false,
                _ => {}
            },
            _ => {}
        }
        buf.clear();
    }
    Ok(model)
}

/// Stands in the outline for a run of vertices or triangles.
const RUN: &str = "brixell-run";
/// Bytes of XML each task reads.
const BLOCK: usize = 2 * 1024 * 1024;

enum Run {
    Vertices(Vec<Vec3>),
    Triangles(Vec<[u32; 3]>, Vec<TrianglePaint>),
}

/// Takes the vertices and triangles, nearly all of the file, out of the XML.
/// They are read block by block on every core while the package is still being
/// unpacked. What is left is a short outline with a [`RUN`] where each run was.
fn split_model<R: Read>(mut input: R) -> Result<(Vec<u8>, Vec<Run>), LoadError> {
    let (mut outline, mut runs) = (Vec::new(), Vec::new());
    let mut rest: Vec<u8> = Vec::new();
    let mut next_block = || -> Result<Option<Vec<u8>>, LoadError> {
        let mut block = std::mem::take(&mut rest);
        loop {
            let read = (&mut input)
                .take(BLOCK as u64)
                .read_to_end(&mut block)
                .map_err(|e| err(format!("bad XML: {e}")))?;
            if read == 0 {
                return Ok((!block.is_empty()).then_some(block));
            }
            // Cut after a whole element; the start of the next one waits, and so
            // does a comment that goes on in the next block.
            let mut end = memrchr(b'>', &block).map_or(0, |i| i + 1);
            if let Some(open) = memmem::rfind(&block[..end], b"<!--")
                && memmem::find(&block[open..end], b"-->").is_none()
            {
                end = open;
            }
            if end > 0 {
                rest = block.split_off(end);
                return Ok(Some(block));
            }
        }
    };
    let batch = rayon::current_num_threads() * 4;
    loop {
        // This thread unpacks the next blocks while the others read.
        let read: Vec<OnceLock<_>> = (0..batch).map(|_| OnceLock::new()).collect();
        rayon::in_place_scope(|tasks| -> Result<(), LoadError> {
            for slot in &read {
                let Some(block) = next_block()? else {
                    break;
                };
                tasks.spawn(move |_| {
                    let _ = slot.set(split_block(&block));
                });
            }
            Ok(())
        })?;
        for part in read.into_iter().map(OnceLock::into_inner) {
            let Some(part) = part else {
                return Ok((outline, runs));
            };
            let (text, found) = part?;
            outline.extend(text);
            runs.extend(found);
        }
    }
}

/// The outline and the runs of one block of XML (see [`split_model`]).
fn split_block(xml: &[u8]) -> Result<(Vec<u8>, Vec<Run>), LoadError> {
    let (mut outline, mut runs) = (Vec::new(), Vec::new());
    // Text before `kept` is already in the outline or in a run.
    let (mut at, mut kept) = (0, 0);
    // Whether the last run can still grow: nothing else came after it.
    let mut open = false;
    let keep = |text: &[u8], open: &mut bool, outline: &mut Vec<u8>| {
        if !text.iter().all(u8::is_ascii_whitespace) {
            outline.extend_from_slice(text);
            *open = false;
        }
    };
    while let Some(start) = memchr(b'<', &xml[at..]).map(|i| at + i) {
        let tag = &xml[start + 1..];
        at = start + 1;
        if tag.starts_with(b"!--") {
            at += memmem::find(tag, b"-->").unwrap_or(0);
            continue;
        }
        let closes = tag.first() == Some(&b'/');
        let name = &tag[usize::from(closes)..];
        let len = name
            .iter()
            .position(|b| b.is_ascii_whitespace() || matches!(b, b'/' | b'>'))
            .unwrap_or(name.len());
        let (name, inside) = name.split_at(len);
        let vertex = match local(name) {
            b"vertex" => true,
            b"triangle" => false,
            _ => continue,
        };
        let Some(end) = memchr(b'>', inside) else {
            return Err(err("bad XML: element without an end"));
        };
        keep(&xml[kept..start], &mut open, &mut outline);
        at = start + 1 + usize::from(closes) + len + end + 1;
        kept = at;
        if closes {
            continue;
        }
        let inside = &inside[..end];
        let grows = open
            && match runs.last() {
                Some(Run::Vertices(_)) => vertex,
                Some(Run::Triangles(..)) => !vertex,
                None => false,
            };
        if !grows {
            // About as many as fit in the rest of the block.
            let room = (xml.len() - start) / 40;
            outline.extend_from_slice(format!("<{RUN}/>").as_bytes());
            runs.push(if vertex {
                Run::Vertices(Vec::with_capacity(room))
            } else {
                Run::Triangles(Vec::with_capacity(room), Vec::new())
            });
            open = true;
        }
        match runs.last_mut() {
            Some(Run::Vertices(v)) => {
                let [x, y, z] = numbers::<f32>(inside, [b"x", b"y", b"z"])?;
                if !(x.is_finite() && y.is_finite() && z.is_finite()) {
                    return Err(err("vertex with a coordinate that is not a number"));
                }
                v.push(Vec3::new(x, y, z));
            }
            Some(Run::Triangles(t, paint)) => {
                // Nearly every triangle has its three corners and nothing else.
                if let Some(codes) = paint_codes(inside) {
                    paint.push((t.len() as u32, codes));
                }
                t.push(numbers(inside, [b"v1", b"v2", b"v3"])?);
            }
            None => {}
        }
    }
    keep(&xml[kept..], &mut open, &mut outline);
    Ok((outline, runs))
}

/// A name without its namespace prefix.
fn local(name: &[u8]) -> &[u8] {
    memchr(b':', name).map_or(name, |i| &name[i + 1..])
}

/// The paint on a triangle: Bambu Studio's and OrcaSlicer's names, then PrusaSlicer's.
fn paint_codes(mut text: &[u8]) -> Option<Codes> {
    memmem::find(text, b"paint_")
        .or_else(|| memmem::find(text, b"custom_"))
        .or_else(|| memmem::find(text, b"mmu_"))
        .or_else(|| memmem::find(text, b"fuzzy_skin"))?;
    let mut codes = Codes::default();
    while let Some(eq) = memchr(b'=', text) {
        let key = local(text[..eq].trim_ascii());
        let (&quote, value) = text[eq + 1..].trim_ascii_start().split_first()?;
        let end = memchr(quote, value)?;
        let channel = match key {
            b"paint_supports" | b"custom_supports" => Some(Channel::Support),
            b"paint_seam" | b"custom_seam" => Some(Channel::Seam),
            b"paint_color" | b"mmu_segmentation" => Some(Channel::Color),
            b"paint_fuzzy_skin" | b"fuzzy_skin" => Some(Channel::Fuzzy),
            _ => None,
        };
        if let (Some(channel), Ok(code)) = (channel, std::str::from_utf8(&value[..end]))
            && !code.is_empty()
        {
            codes[channel as usize] = Some(code.into());
        }
        text = &value[end + 1..];
    }
    codes.iter().any(Option::is_some).then_some(codes)
}

/// Three numeric attributes of an element, from the text after its name.
fn numbers<T: FromStr + Copy + Default>(
    mut text: &[u8],
    names: [&[u8]; 3],
) -> Result<[T; 3], LoadError> {
    let mut out = [T::default(); 3];
    let mut found = [false; 3];
    while let Some(eq) = memchr(b'=', text) {
        let key = local(text[..eq].trim_ascii());
        let value = text[eq + 1..].trim_ascii_start();
        let Some((&quote, value)) = value.split_first() else {
            break;
        };
        let Some(end) = memchr(quote, value) else {
            break;
        };
        if let Some(k) = names.iter().position(|n| *n == key) {
            let number = std::str::from_utf8(&value[..end]).ok();
            if let Some(n) = number.and_then(|v| v.trim().parse().ok()) {
                out[k] = n;
                found[k] = true;
            }
        }
        text = &value[end + 1..];
    }
    match found.iter().position(|f| !f) {
        Some(k) => Err(err(format!(
            "bad or missing attribute {}",
            String::from_utf8_lossy(names[k])
        ))),
        None => Ok(out),
    }
}

/// One object to write: its name, its mesh in its own coordinates, and where
/// it sits on the plate.
pub struct WriteItem<'a> {
    pub name: &'a str,
    pub mesh: &'a Mesh,
    pub transform: Transform,
}

const CONTENT_TYPES: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
  <Default Extension="json" ContentType="application/json"/>
</Types>"#;

const ROOT_RELS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>"#;

fn xml_escape(s: &str) -> String {
    // XML has no way to write most control characters.
    s.replace(
        |c: char| c.is_control() || c == '\u{fffe}' || c == '\u{ffff}',
        " ",
    )
    .replace('&', "&amp;")
    .replace('<', "&lt;")
    .replace('>', "&gt;")
    .replace('"', "&quot;")
}

/// Writes a core-spec 3MF that other slicers open with the parts in place,
/// plus `extra` files (such as the Brixell project settings) next to it.
pub fn write<W: std::io::Write + Seek>(
    out: W,
    items: &[WriteItem<'_>],
    extra: &[(&str, &[u8])],
) -> std::io::Result<()> {
    use std::fmt::Write as _;
    use std::io::Write as _;
    use zip::write::SimpleFileOptions;

    let mut model = String::from(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<resources>
"#,
    );
    for (i, item) in items.iter().enumerate() {
        let _ = write!(
            model,
            r#"<object id="{}" type="model" name="{}"><mesh><vertices>"#,
            i + 1,
            xml_escape(item.name)
        );
        for v in &item.mesh.vertices {
            let _ = write!(model, r#"<vertex x="{}" y="{}" z="{}"/>"#, v.x, v.y, v.z);
        }
        model.push_str("</vertices><triangles>");
        for [a, b, c] in &item.mesh.triangles {
            let _ = write!(model, r#"<triangle v1="{a}" v2="{b}" v3="{c}"/>"#);
        }
        model.push_str("</triangles></mesh></object>\n");
    }
    model.push_str("</resources>\n<build>\n");
    for (i, item) in items.iter().enumerate() {
        let _ = writeln!(
            model,
            r#"<item objectid="{}" transform="{}"/>"#,
            i + 1,
            item.transform.to_3mf()
        );
    }
    model.push_str("</build>\n</model>\n");

    let mut zip = zip::ZipWriter::new(out);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let io = |e: zip::result::ZipError| std::io::Error::other(e);
    zip.start_file("[Content_Types].xml", options).map_err(io)?;
    zip.write_all(CONTENT_TYPES.as_bytes())?;
    zip.start_file("_rels/.rels", options).map_err(io)?;
    zip.write_all(ROOT_RELS.as_bytes())?;
    zip.start_file(DEFAULT_MODEL_PATH, options).map_err(io)?;
    zip.write_all(model.as_bytes())?;
    for (name, bytes) in extra {
        zip.start_file(*name, options).map_err(io)?;
        zip.write_all(bytes)?;
    }
    zip.finish().map_err(io)?;
    Ok(())
}

/// Reads one extra file from a 3MF package, if it is there (and not absurdly big).
pub fn read_extra<R: Read + Seek>(reader: R, name: &str) -> Option<Vec<u8>> {
    let mut zip = ZipArchive::new(reader).ok()?;
    let file = zip.by_name(name).ok()?;
    let mut bytes = Vec::new();
    file.take(64 * 1024 * 1024).read_to_end(&mut bytes).ok()?;
    Some(bytes)
}

/// A filament of the project a 3MF was saved from.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct FileFilament {
    /// `#RRGGBB`.
    pub color: String,
    /// "PLA", "PETG"…; empty when the file has none.
    pub material: String,
}

/// The filaments of a Bambu Studio or OrcaSlicer project, slot 1 first.
pub fn filaments(path: &std::path::Path) -> Vec<FileFilament> {
    let read = || -> Option<Vec<FileFilament>> {
        let file = BufReader::new(std::fs::File::open(path).ok()?);
        let bytes = read_extra(file, "Metadata/project_settings.config")?;
        let all: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
        let list = |key: &str| -> Vec<String> {
            let values = all.get(key).and_then(|v| v.as_array());
            let text = |v: &serde_json::Value| v.as_str().unwrap_or_default().to_owned();
            values.into_iter().flatten().map(text).collect()
        };
        let materials = list("filament_type");
        let colors = list("filament_colour").into_iter().enumerate();
        Some(
            colors
                .map(|(i, c)| FileFilament {
                    color: hex_color(&c).unwrap_or_else(|| "#CCCCCC".to_owned()),
                    material: materials.get(i).cloned().unwrap_or_default(),
                })
                .collect(),
        )
    };
    read().unwrap_or_default()
}

/// `#RRGGBB` from a colour that may have its opacity after it.
fn hex_color(text: &str) -> Option<String> {
    let digits = text.trim().strip_prefix('#')?.get(..6)?;
    let ok = digits.bytes().all(|b| b.is_ascii_hexdigit());
    ok.then(|| format!("#{}", digits.to_ascii_uppercase()))
}

/// Extracts an embedded plate/model thumbnail from a `.3mf` archive, if present.
pub fn extract_thumbnail(path: &std::path::Path) -> Option<Vec<u8>> {
    const MAX_THUMB_BYTES: u64 = 4 * 1024 * 1024;
    const PRIORITY_NAMES: [&str; 4] = [
        "metadata/plate_1.png",
        "metadata/thumbnail.png",
        "metadata/top_1.png",
        "thumbnails/thumbnail.png",
    ];

    let ext = path.extension()?.to_str()?;
    if !ext.eq_ignore_ascii_case("3mf") {
        return None;
    }

    let file = std::fs::File::open(path).ok()?;
    let mut zip = ZipArchive::new(BufReader::new(file)).ok()?;

    let mut chosen: Option<(usize, usize)> = None;
    for idx in 0..zip.len() {
        let entry = zip.by_index(idx).ok()?;
        let Ok(raw_name) = entry.name() else {
            continue;
        };
        let normalized = raw_name.trim_start_matches('/').to_ascii_lowercase();
        if let Some(rank) = PRIORITY_NAMES.iter().position(|p| *p == normalized) {
            if chosen.is_none_or(|(best_rank, _)| rank < best_rank) {
                chosen = Some((rank, idx));
            }
            continue;
        }
        let in_thumb_dir =
            normalized.starts_with("metadata/") || normalized.starts_with("thumbnails/");
        let is_image = normalized.ends_with(".png")
            || normalized.ends_with(".jpg")
            || normalized.ends_with(".jpeg")
            || normalized.ends_with(".webp");
        if in_thumb_dir && is_image && chosen.is_none() {
            chosen = Some((PRIORITY_NAMES.len(), idx));
        }
    }

    let (_, idx) = chosen?;
    let entry = zip.by_index(idx).ok()?;
    let mut bytes = Vec::new();
    entry
        .take(MAX_THUMB_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.is_empty() || bytes.len() as u64 > MAX_THUMB_BYTES {
        return None;
    }
    Some(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::tests::cube;
    use approx::assert_relative_eq;
    use std::io::{Cursor, Write};
    use zip::write::SimpleFileOptions;

    const RELS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>"#;

    fn mesh_xml(m: &Mesh) -> String {
        let mut s = String::from("<mesh><vertices>");
        for v in &m.vertices {
            s.push_str(&format!(r#"<vertex x="{}" y="{}" z="{}"/>"#, v.x, v.y, v.z));
        }
        s.push_str("</vertices><triangles>");
        for t in &m.triangles {
            s.push_str(&format!(
                r#"<triangle v1="{}" v2="{}" v3="{}"/>"#,
                t[0], t[1], t[2]
            ));
        }
        s.push_str("</triangles></mesh>");
        s
    }

    pub fn package(parts: &[(&str, String)]) -> Cursor<Vec<u8>> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let opts = SimpleFileOptions::default();
        zip.start_file("_rels/.rels", opts).unwrap();
        zip.write_all(RELS.as_bytes()).unwrap();
        for (name, body) in parts {
            zip.start_file(*name, opts).unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        let mut cur = zip.finish().unwrap();
        cur.set_position(0);
        cur
    }

    #[test]
    fn reads_two_items_with_transforms() {
        let model = format!(
            r#"<?xml version="1.0"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<resources><object id="1" name="Cubo" type="model">{}</object></resources>
<build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 100 50 0"/><item objectid="1"/></build></model>"#,
            mesh_xml(&cube(10.0))
        );
        let objs = parse(package(&[("3D/3dmodel.model", model)]), "file").unwrap();
        assert_eq!(objs.len(), 2);
        assert_eq!(objs[0].name, "Cubo");
        let b = objs[0].mesh.bounds().unwrap();
        assert_eq!(b.min, Vec3::new(100.0, 50.0, 0.0));
        assert!(objs[1].mesh.report().is_watertight);
    }

    #[test]
    fn follows_components_in_other_files_and_converts_units() {
        let part = format!(
            r#"<model unit="centimeter"><resources><object id="7">{}</object></resources><build/></model>"#,
            mesh_xml(&cube(1.0))
        );
        let root = r#"<model unit="centimeter"><resources>
<object id="2"><components><component p:path="/3D/Objects/part.model" objectid="7" transform="1 0 0 0 1 0 0 0 1 2 0 0"/></components></object>
</resources><build><item objectid="2"/></build></model>"#
            .to_owned();
        let objs = parse(
            package(&[("3D/3dmodel.model", root), ("3D/Objects/part.model", part)]),
            "peça",
        )
        .unwrap();
        assert_eq!(objs.len(), 1);
        assert_eq!(objs[0].name, "peça");
        let r = objs[0].mesh.report();
        // 1 cm cube = 10 mm, moved 2 cm = 20 mm.
        assert_relative_eq!(r.volume_mm3, 1000.0, epsilon = 1e-2);
        assert_relative_eq!(r.bounds.min.x, 20.0, epsilon = 1e-4);
    }

    /// An object of two cubes, as Bambu Studio saves it.
    fn two_parts(parts: &str, paint: &str) -> Cursor<Vec<u8>> {
        let painted = mesh_xml(&cube(10.0)).replacen("/></triangles>", paint, 1);
        let objects = format!(
            r#"<model unit="millimeter"><resources><object id="1">{}</object><object id="2">{painted}</object></resources><build/></model>"#,
            mesh_xml(&cube(10.0))
        );
        let root = r#"<model unit="millimeter"><resources><object id="3"><components>
<component p:path="/3D/Objects/a.model" objectid="1"/>
<component p:path="/3D/Objects/a.model" objectid="2" transform="1 0 0 0 1 0 0 0 1 20 0 0"/>
</components></object></resources><build><item objectid="3" transform="1 0 0 0 1 0 0 0 1 100 50 0"/></build></model>"#;
        let setup = format!(
            r#"<?xml version="1.0"?><config><object id="3"><metadata key="name" value="Sign"/><metadata key="extruder" value="2"/><metadata key="wall_loops" value="4"/>{parts}</object></config>"#
        );
        package(&[
            ("3D/3dmodel.model", root.to_owned()),
            ("3D/Objects/a.model", objects),
            ("Metadata/model_settings.config", setup),
        ])
    }

    const PLAIN: &str = "/></triangles>";

    #[test]
    fn keeps_the_parts_filaments_and_settings_of_a_bambu_project() {
        let file = two_parts(
            r#"<part id="1" subtype="normal_part"><metadata key="name" value="Base"/></part>
<part id="2" subtype="normal_part"><metadata key="name" value="Letter"/><metadata key="extruder" value="3"/><metadata key="source_file" value="x.stl"/></part>"#,
            PLAIN,
        );
        let sign = parse(file, "file").unwrap().remove(0);
        assert_eq!((sign.name.as_str(), sign.extras.filament), ("Sign", 2));
        assert_eq!(sign.extras.settings.len(), 1);
        assert_eq!(sign.extras.settings["wall_loops"], "4");
        let parts = &sign.extras.parts;
        assert_eq!(parts.len(), 2);
        assert_eq!((parts[0].name.as_str(), parts[0].filament), ("Base", 2));
        assert_eq!((parts[1].name.as_str(), parts[1].filament), ("Letter", 3));
        assert_eq!(parts[1].mesh.bounds().unwrap().min.x, 120.0);
        // As one mesh, the letter is painted in its filament.
        assert_eq!(sign.mesh.triangle_count(), 24);
        let paint = crate::paint_on(&sign.mesh, &sign.extras.paint).color;
        assert_eq!(paint.len(), 12);
        assert!(
            paint
                .iter()
                .all(|(t, v)| *t >= 12 && *v == crate::PaintTree::Whole(3))
        );
    }

    #[test]
    fn modifiers_and_holes_are_not_part_of_the_mesh() {
        let file = two_parts(
            r#"<part id="1" subtype="normal_part"/><part id="2" subtype="modifier_part"><metadata key="sparse_infill_density" value="80%"/></part>"#,
            PLAIN,
        );
        let sign = parse(file, "file").unwrap().remove(0);
        assert_eq!(sign.mesh.triangle_count(), 12);
        let m = &sign.extras.parts[1];
        assert_eq!((m.kind, m.filament), (PartKind::Modifier, 0));
        assert_eq!(m.settings["sparse_infill_density"], "80%");
    }

    #[test]
    fn parts_that_print_alike_stay_one_mesh_with_their_paint() {
        let file = two_parts(
            r#"<part id="1" subtype="normal_part"/><part id="2" subtype="normal_part"/>"#,
            r#" paint_color="0C" paint_supports="4" paint_fuzzy_skin="4"/></triangles>"#,
        );
        let sign = parse(file, "file").unwrap().remove(0);
        assert!(sign.extras.parts.is_empty());
        let paint = crate::paint_on(&sign.mesh, &sign.extras.paint);
        assert_eq!(paint.color, vec![(23, crate::PaintTree::Whole(3))]);
        assert_eq!(paint.support, vec![(23, crate::PaintTree::Whole(1))]);
        assert_eq!(paint.fuzzy, vec![(23, crate::PaintTree::Whole(1))]);
        // A painted part in another filament is joined too: only whole objects hold paint.
        let file = two_parts(
            r#"<part id="1" subtype="normal_part"/><part id="2" subtype="normal_part"><metadata key="extruder" value="1"/></part>"#,
            r#" paint_color="0C"/></triangles>"#,
        );
        let sign = parse(file, "file").unwrap().remove(0);
        assert!(sign.extras.parts.is_empty());
        let color = crate::paint_on(&sign.mesh, &sign.extras.paint).color;
        assert_eq!(color.len(), 12);
        assert_eq!(color[11], (23, crate::PaintTree::Whole(3)));
        assert_eq!(color[0], (12, crate::PaintTree::Whole(1)));
    }

    #[test]
    fn refuses_copies_of_copies_without_end() {
        // Ten objects, each eight copies of the one before: a billion cubes.
        let mut model = String::from(
            r#"<model unit="millimeter"><resources><object id="1"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>"#,
        );
        for id in 2..=11 {
            let copy = format!(r#"<component objectid="{}"/>"#, id - 1);
            model += &format!(
                r#"<object id="{id}"><components>{}</components></object>"#,
                copy.repeat(8)
            );
        }
        model += r#"</resources><build><item objectid="11"/></build></model>"#;
        let pkg = package(&[("3D/3dmodel.model", model)]);
        assert!(parse(pkg, "x").is_err());
    }

    #[test]
    fn rejects_component_loops() {
        let root = r#"<model><resources>
<object id="1"><components><component objectid="2"/></components></object>
<object id="2"><components><component objectid="1"/></components></object>
</resources><build><item objectid="1"/></build></model>"#
            .to_owned();
        let e = parse(package(&[("3D/3dmodel.model", root)]), "x").unwrap_err();
        assert!(e.to_string().contains("nested too deep"));
    }

    #[test]
    fn reads_vertices_and_triangles_block_by_block() {
        // Comments, end tags, prefixes, extra attributes and elements between.
        let xml = r#"<?xml version="1.0"?>
<m:model xmlns:m="x" unit="centimeter"><metadata name="a">1 > 0</metadata>
<!-- <vertex x="9" y="9" z="9"/> --><m:object id="1" name="A"><m:mesh><m:vertices>
<m:vertex x="0" y="0" z="0"/><m:vertex z='1e0' y=" 2 " x="1"></m:vertex>
<!-- here --><m:vertex x="-1.5" y="0" z="0" /></m:vertices><m:triangles>
<m:triangle v1="0" v2="1" v3="2" pid="7" p1="3"/><m:triangle v1="2" v2="1" v3="0"/>
</m:triangles></m:mesh></m:object><m:build><m:item objectid="1"/></m:build></m:model>"#;
        let model = parse_model(xml.as_bytes()).unwrap();
        assert_eq!(model.unit_to_mm, 10.0);
        assert_eq!(model.build.len(), 1);
        let mesh = model.objects[&1].mesh.as_ref().unwrap();
        assert_eq!(
            mesh.vertices,
            [
                Vec3::new(0.0, 0.0, 0.0),
                Vec3::new(1.0, 2.0, 1.0),
                Vec3::new(-1.5, 0.0, 0.0)
            ]
        );
        assert_eq!(mesh.triangles, [[0, 1, 2], [2, 1, 0]]);
        for bad in [
            r#"x="1" y="2""#,
            r#"x="1" y="2" z="inf""#,
            r#"x="1" y="b" z="3""#,
        ] {
            assert!(split_block(format!("<vertex {bad}/>").as_bytes()).is_err());
        }
    }

    #[test]
    fn large_models_read_the_same_across_blocks() {
        let n = 90_000u32;
        let mut xml = String::from("<model><resources><object id=\"1\"><mesh><vertices>");
        for i in 0..n {
            xml += &format!("<vertex x=\"{i}\" y=\"0.5\" z=\"-{i}.25\"/>\n");
            if i % 1000 == 0 {
                xml += "<!-- a <vertex/> that does not count -->";
            }
        }
        xml += "</vertices><triangles>";
        for i in 2..n {
            xml += &format!("<triangle v1=\"0\" v2=\"{}\" v3=\"{i}\"/>", i - 1);
        }
        xml +=
            "</triangles></mesh></object></resources><build><item objectid=\"1\"/></build></model>";
        assert!(xml.len() > BLOCK * 2);
        let model = parse_model(xml.as_bytes()).unwrap();
        let mesh = model.objects[&1].mesh.as_ref().unwrap();
        assert_eq!(mesh.vertices.len(), n as usize);
        assert_eq!(mesh.vertices[77_777], Vec3::new(77_777.0, 0.5, -77_777.25));
        assert_eq!(mesh.triangles.len(), n as usize - 2);
        assert_eq!(mesh.triangles[50_000], [0, 50_001, 50_002]);
    }

    #[test]
    fn rejects_out_of_range_indices() {
        let root = r#"<model><resources><object id="1"><mesh><vertices><vertex x="0" y="0" z="0"/></vertices>
<triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources><build><item objectid="1"/></build></model>"#
            .to_owned();
        assert!(parse(package(&[("3D/3dmodel.model", root)]), "x").is_err());
    }

    #[test]
    fn rejects_non_zip() {
        assert!(parse(Cursor::new(b"not a zip".to_vec()), "x").is_err());
    }

    #[test]
    fn writes_a_package_that_reads_back_in_place() {
        let mesh = cube(10.0);
        let place = Transform {
            m: [
                [1.0, 0.0, 0.0, 100.0],
                [0.0, 1.0, 0.0, 50.0],
                [0.0, 0.0, 1.0, 0.0],
            ],
        };
        let mut buf = Cursor::new(Vec::new());
        write(
            &mut buf,
            &[WriteItem {
                name: "Cubo & cia",
                mesh: &mesh,
                transform: place,
            }],
            &[("Metadata/extra.json", b"{\"a\":1}")],
        )
        .unwrap();
        buf.set_position(0);
        let objects = parse(&mut buf, "x").unwrap();
        assert_eq!(objects.len(), 1);
        assert_eq!(objects[0].name, "Cubo & cia");
        let b = objects[0].mesh.bounds().unwrap();
        assert_relative_eq!(b.min.x, 100.0);
        assert_relative_eq!(b.max.y, 60.0);
        buf.set_position(0);
        assert_eq!(
            read_extra(&mut buf, "Metadata/extra.json").unwrap(),
            b"{\"a\":1}"
        );
        buf.set_position(0);
        assert!(read_extra(&mut buf, "nope").is_none());
    }

    #[test]
    fn extracts_embedded_thumbnail_from_3mf() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sample.3mf");
        let file = std::fs::File::create(&path).unwrap();
        let thumb_bytes = vec![0x89, b'P', b'N', b'G', 1, 2, 3, 4];
        write(
            file,
            &[WriteItem {
                name: "Part",
                mesh: &cube(10.0),
                transform: Transform::IDENTITY,
            }],
            &[("Metadata/plate_1.png", &thumb_bytes)],
        )
        .unwrap();

        assert_eq!(extract_thumbnail(&path), Some(thumb_bytes));
    }

    #[test]
    fn returns_none_when_3mf_has_no_thumbnail() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("plain.3mf");
        let file = std::fs::File::create(&path).unwrap();
        write(
            file,
            &[WriteItem {
                name: "Part",
                mesh: &cube(10.0),
                transform: Transform::IDENTITY,
            }],
            &[],
        )
        .unwrap();

        assert_eq!(extract_thumbnail(&path), None);
    }
}
