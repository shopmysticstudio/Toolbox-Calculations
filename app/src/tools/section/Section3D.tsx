import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Region } from '@tbx/core';
import type { MeshEngine } from './engine';
import { axisIndex, useSectionUi, type Axis, type PlaneFrame, type V3 } from './model';

// The model's own axes are used as they are, with z up, as CAD programs export them.

const ACCENT = 0xf0a63a, STEEL = 0xaab6c1, INK = 0x10151a;

/** A picture of the model as it is being looked at, `w` by `h` pixels, for the drawing sheet. Set while the tool is open. */
export const modelView: { capture: ((w: number, h: number) => string | null) | null } = { capture: null };

interface Props {
  engine: MeshEngine | null;
  /** Changes when a different model has been loaded into the engine */
  revision: number;
  hidden: boolean[];
  frame: PlaneFrame | null;
  axis: Axis;
  /** The cut, in the plane's own coordinates and the file's units */
  regions: Region[];
  onDragStart: () => void;
  /** The plane dragged to a new place along its axis */
  onDrag: (at: number) => void;
}

/** Made once: a new material each time the plane moved would have its shader built again each time. */
const planeMaterials = () => ({
  cap: new THREE.MeshBasicMaterial({ color: ACCENT, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  capEdge: new THREE.LineBasicMaterial({ color: 0x3a2706 }),
  border: new THREE.LineBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.85 }),
  sheet: new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.06, side: THREE.DoubleSide, depthWrite: false }),
  arrow: new THREE.MeshBasicMaterial({ color: ACCENT }),
  grip: new THREE.MeshBasicMaterial({ visible: false }),
});

interface Scene3D {
  renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.OrthographicCamera; controls: OrbitControls;
  mats: ReturnType<typeof planeMaterials>;
  model: THREE.Group; plane: THREE.Group; handle: THREE.Group;
  back: THREE.Plane; front: THREE.Plane;
  centre: THREE.Vector3; radius: number;
  draw: () => void;
}

const vec = (v: V3) => new THREE.Vector3(v[0], v[1], v[2]);

export function Section3D({ engine, revision, hidden, frame, axis, regions, onDragStart, onDrag }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const triad = useRef<SVGSVGElement>(null);
  const s3 = useRef<Scene3D | null>(null);
  const live = useRef({ frame, axis, onDragStart, onDrag, summary: engine?.summary ?? null });
  live.current = { frame, axis, onDragStart, onDrag, summary: engine?.summary ?? null };
  const [broken, setBroken] = useState(false);
  const look = useSectionUi((s) => s.look);
  const engineRef = useRef(engine);
  engineRef.current = engine;

  // ---- the scene, once ----
  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    // a computer with no 3D graphics to offer still gets the section and its numbers
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' }); } catch { setBroken(true); return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.localClippingEnabled = true;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
    camera.up.set(0, 0, 1);
    camera.position.set(3, -3, 2.4);
    // light that travels with the eye, so a face never goes dark as the model is turned
    const key = new THREE.DirectionalLight(0xffffff, 2.1), fill = new THREE.DirectionalLight(0xdfe9f5, 0.7);
    key.position.set(-0.6, 0.9, 1.5);
    fill.position.set(1.2, -0.4, 0.6);
    camera.add(key, fill);
    scene.add(camera, new THREE.HemisphereLight(0xffffff, 0x39424d, 1.0));
    const model = new THREE.Group(), plane = new THREE.Group(), handle = new THREE.Group();
    scene.add(model, plane, handle);

    let queued = 0;
    const paintTriad = () => {
      const svg = triad.current;
      if (!svg) return;
      const m = camera.matrixWorld.elements; // columns: the eye's right, up and back
      (['x', 'y', 'z'] as const).forEach((name, i) => {
        const dx = m[i] * 24, dy = -m[4 + i] * 24;
        const line = svg.querySelector<SVGLineElement>(`line.${name}`), text = svg.querySelector<SVGTextElement>(`text.${name}`);
        line?.setAttribute('x2', dx.toFixed(1)); line?.setAttribute('y2', dy.toFixed(1));
        text?.setAttribute('x', (dx * 1.38).toFixed(1)); text?.setAttribute('y', (dy * 1.38 + 3.5).toFixed(1));
      });
    };
    const frameNow = () => {
      queued = 0;
      const s = s3.current;
      if (!s) return;
      // the handle keeps its size on screen however far the view is zoomed
      handle.scale.setScalar(((camera.top - camera.bottom) / camera.zoom) * 0.05);
      renderer.render(scene, camera);
      paintTriad();
    };
    const draw = () => { if (!queued) queued = requestAnimationFrame(frameNow); };
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = false;
    controls.zoomToCursor = true;
    controls.addEventListener('change', draw);

    const state: Scene3D = { renderer, scene, camera, controls, mats: planeMaterials(), model, plane, handle, back: new THREE.Plane(), front: new THREE.Plane(), centre: new THREE.Vector3(), radius: 1, draw };
    s3.current = state;
    // the model from where the eye is now, but filling a picture of the size asked for
    modelView.capture = (w, h) => {
      const sum = live.current.summary;
      if (!model.children.length || !sum) return null;
      const keep = { position: camera.position.clone(), zoom: camera.zoom, ratio: renderer.getPixelRatio() };
      camera.updateMatrixWorld();
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let c = 0; c < 8; c++) {
        const p = new THREE.Vector3(c & 1 ? sum.max[0] : sum.min[0], c & 2 ? sum.max[1] : sum.min[1], c & 4 ? sum.max[2] : sum.min[2]).sub(camera.position);
        x0 = Math.min(x0, p.dot(right)); x1 = Math.max(x1, p.dot(right)); y0 = Math.min(y0, p.dot(up)); y1 = Math.max(y1, p.dot(up));
      }
      camera.position.addScaledVector(right, (x0 + x1) / 2).addScaledVector(up, (y0 + y1) / 2);
      camera.left = -w / 2; camera.right = w / 2; camera.top = h / 2; camera.bottom = -h / 2;
      camera.zoom = 0.8 * Math.min(w / Math.max(x1 - x0, 1e-12), h / Math.max(y1 - y0, 1e-12));
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(1);
      renderer.setSize(w, h, false);
      handle.visible = false;
      renderer.render(scene, camera);
      const url = renderer.domElement.toDataURL('image/png');
      handle.visible = !!live.current.frame;
      camera.position.copy(keep.position);
      camera.zoom = keep.zoom;
      renderer.setPixelRatio(keep.ratio);
      size();
      frameNow();
      return url;
    };

    const size = () => {
      const w = el.clientWidth || 1, h = el.clientHeight || 1;
      renderer.setSize(w, h);
      camera.left = -w / 2; camera.right = w / 2; camera.top = h / 2; camera.bottom = -h / 2;
      camera.updateProjectionMatrix();
      draw();
    };
    const ro = new ResizeObserver(size);
    ro.observe(el);
    size();

    // ---- dragging the plane by its arrow ----
    const ray = new THREE.Raycaster();
    const overHandle = (e: PointerEvent) => {
      if (!handle.visible || !handle.children.length) return false;
      const r = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      return ray.intersectObject(handle, true).length > 0;
    };
    let drag: { x: number; y: number; at: number } | null = null;
    const down = (e: PointerEvent) => {
      const f = live.current.frame;
      if (e.button !== 0 || !f || !overHandle(e)) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      controls.enabled = false;
      renderer.domElement.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, at: f.origin[axisIndex(live.current.axis)] };
      live.current.onDragStart();
    };
    const move = (e: PointerEvent) => {
      const f = live.current.frame;
      if (!drag || !f) { renderer.domElement.style.cursor = overHandle(e) ? 'grab' : ''; return; }
      // how far the pointer has gone along the plane's normal as it appears on screen
      const a = vec(f.origin).project(camera), b = vec(f.origin).add(vec(f.normal).multiplyScalar(state.radius)).project(camera);
      const r = renderer.domElement.getBoundingClientRect();
      const sx = ((b.x - a.x) * r.width) / 2, sy = (-(b.y - a.y) * r.height) / 2, len2 = sx * sx + sy * sy;
      if (len2 < 4) return; // looking straight along the normal: nothing to drag against
      const along = (((e.clientX - drag.x) * sx + (e.clientY - drag.y) * sy) / len2) * state.radius;
      const share = f.normal[axisIndex(live.current.axis)];
      if (Math.abs(share) > 0.05) live.current.onDrag(drag.at + along / share);
    };
    const up = (e: PointerEvent) => {
      if (!drag) return;
      drag = null;
      controls.enabled = true;
      renderer.domElement.releasePointerCapture(e.pointerId);
    };
    // ahead of the orbit controls, so a drag that starts on the arrow never turns the view
    renderer.domElement.addEventListener('pointerdown', down, { capture: true });
    renderer.domElement.addEventListener('pointermove', move);
    renderer.domElement.addEventListener('pointerup', up);
    renderer.domElement.addEventListener('pointercancel', up);

    return () => {
      cancelAnimationFrame(queued);
      ro.disconnect();
      controls.dispose();
      modelView.capture = null;
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        for (const mat of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) mat.dispose();
      });
      for (const mat of Object.values(state.mats)) mat.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      s3.current = null;
    };
  }, []);

  // ---- the model ----
  useEffect(() => {
    const s = s3.current;
    if (!s) return;
    for (const o of [...s.model.children]) { s.model.remove(o); const m = o as THREE.Mesh; m.geometry.dispose(); for (const mat of m.material as THREE.Material[]) mat.dispose(); }
    const sum = engine?.summary;
    if (!engine || !sum) { s.handle.visible = false; s.draw(); return; }
    const faces = new THREE.BufferGeometry();
    faces.setAttribute('position', new THREE.BufferAttribute(engine.positions(), 3));
    faces.setIndex(new THREE.BufferAttribute(engine.triangles(), 1));
    const lines = new THREE.BufferGeometry();
    lines.setAttribute('position', new THREE.BufferAttribute(engine.edges(), 3));
    // behind the plane: solid, with the inside of anything cut open shown dark. In front: a ghost.
    const solid = new THREE.Mesh(faces, [
      new THREE.MeshStandardMaterial({ color: STEEL, flatShading: true, roughness: 0.72, metalness: 0.08, clippingPlanes: [s.back] }),
      new THREE.MeshBasicMaterial({ color: 0x2b333c, side: THREE.BackSide, clippingPlanes: [s.back] }),
      new THREE.MeshStandardMaterial({ color: STEEL, flatShading: true, roughness: 0.72, metalness: 0.08, transparent: true, opacity: 0.13, depthWrite: false, side: THREE.DoubleSide, clippingPlanes: [s.front] }),
    ]);
    const edges = new THREE.LineSegments(lines, [
      new THREE.LineBasicMaterial({ color: INK, clippingPlanes: [s.back] }),
      new THREE.LineBasicMaterial({ color: 0x9fb0c0, transparent: true, opacity: 0.4, depthWrite: false, clippingPlanes: [s.front] }),
    ]);
    solid.name = 'faces'; edges.name = 'edges';
    s.model.add(solid, edges);
    s.centre.set((sum.min[0] + sum.max[0]) / 2, (sum.min[1] + sum.max[1]) / 2, (sum.min[2] + sum.max[2]) / 2);
    s.radius = Math.max(1e-9, vec(sum.max).sub(vec(sum.min)).length() / 2);
    useSectionUi.getState().set({ look: { dir: 'fit', n: useSectionUi.getState().look.n + 1 } });
  }, [engine, revision]);

  // ---- which parts show ----
  useEffect(() => {
    const s = s3.current, sum = engine?.summary;
    if (!s || !sum || !s.model.children.length) return;
    const faces = (s.model.getObjectByName('faces') as THREE.Mesh).geometry, lines = (s.model.getObjectByName('edges') as THREE.LineSegments).geometry;
    faces.clearGroups();
    lines.clearGroups();
    sum.parts.forEach((p, i) => {
      if (hidden[i]) return;
      for (const m of [0, 1, 2]) faces.addGroup(3 * p.first, 3 * p.count, m);
      for (const m of [0, 1]) lines.addGroup(2 * p.edgeFirst, 2 * p.edgeCount, m);
    });
    s.draw();
  }, [engine, revision, hidden]);

  // ---- the plane and the cut ----
  useEffect(() => {
    const s = s3.current, sum = engine?.summary;
    if (!s) return;
    for (const o of [...s.plane.children, ...s.handle.children]) { o.parent?.remove(o); (o as THREE.Mesh).geometry?.dispose(); }
    if (!frame || !sum) { s.back.set(new THREE.Vector3(0, 0, -1), 1e30); s.front.set(new THREE.Vector3(0, 0, 1), -1e30); s.handle.visible = false; s.draw(); return; }
    const o = vec(frame.origin), n = vec(frame.normal), u = vec(frame.u), v = vec(frame.v);
    s.back.setFromNormalAndCoplanarPoint(n.clone().negate(), o);
    s.front.setFromNormalAndCoplanarPoint(n, o);
    const basis = new THREE.Matrix4().makeBasis(u, v, n).setPosition(o);

    // the cut face
    for (const r of regions) {
      const shape = new THREE.Shape(r.outer.map(([x, y]) => new THREE.Vector2(x, y)));
      for (const h of r.holes) shape.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
      const cap = new THREE.Mesh(new THREE.ShapeGeometry(shape), s.mats.cap);
      cap.applyMatrix4(basis);
      s.plane.add(cap);
      for (const ring of [r.outer, ...r.holes]) {
        const pts = ring.map(([x, y]) => new THREE.Vector3(x, y, 0));
        const loop = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), s.mats.capEdge);
        loop.applyMatrix4(basis);
        s.plane.add(loop);
      }
    }
    // the plane itself: a frame a little larger than the model as seen along the normal
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let c = 0; c < 8; c++) {
      const p = new THREE.Vector3(c & 1 ? sum.max[0] : sum.min[0], c & 2 ? sum.max[1] : sum.min[1], c & 4 ? sum.max[2] : sum.min[2]).sub(o);
      const x = p.dot(u), y = p.dot(v);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const pad = 0.12 * Math.max(x1 - x0, y1 - y0);
    x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
    const corners = [new THREE.Vector3(x0, y0, 0), new THREE.Vector3(x1, y0, 0), new THREE.Vector3(x1, y1, 0), new THREE.Vector3(x0, y1, 0)];
    const border = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(corners), s.mats.border);
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), s.mats.sheet);
    sheet.position.set((x0 + x1) / 2, (y0 + y1) / 2, 0);
    border.applyMatrix4(basis);
    sheet.applyMatrix4(basis);
    s.plane.add(border, sheet);

    // an arrow on the top edge to drag the plane by; unit size, scaled to the screen when drawn
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.1, 12), s.mats.arrow), tip = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.6, 16), s.mats.arrow);
    const grip = new THREE.Mesh(new THREE.SphereGeometry(0.75, 12, 8), s.mats.grip);
    shaft.position.y = 0.55; tip.position.y = 1.4; grip.position.y = 0.8;
    s.handle.add(shaft, tip, grip);
    s.handle.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
    s.handle.position.copy(new THREE.Vector3((x0 + x1) / 2, y1, 0).applyMatrix4(basis));
    s.handle.visible = true;
    s.draw();
  }, [engine, revision, frame, regions]);

  // ---- looking from a named direction ----
  useEffect(() => {
    const s = s3.current;
    if (!s || !s.model.children.length) return;
    const f = live.current.frame;
    const dirs: Record<string, [number, number, number]> = { fit: [1, -1.25, 0.8], iso: [1, -1.25, 0.8], front: [0, -1, 0], right: [1, 0, 0], top: [0, -1e-4, 1] };
    let d = look.dir === 'cut' && f ? vec(f.normal) : new THREE.Vector3(...(dirs[look.dir] ?? dirs.iso));
    if (look.dir === 'cut' && Math.abs(d.z) > 0.9999) d = new THREE.Vector3(0, -1e-4 * Math.sign(d.z), d.z);
    d.normalize();
    const w = s.camera.right - s.camera.left, h = s.camera.top - s.camera.bottom;
    s.camera.near = 0.01 * s.radius;
    s.camera.far = 20 * s.radius;
    s.camera.position.copy(s.centre).addScaledVector(d, 8 * s.radius);
    s.controls.target.copy(s.centre);
    s.controls.update();
    // fill the pane with the model as it appears from here, not with the ball round it
    const sum = engineRef.current?.summary;
    let ex = s.radius, ey = s.radius;
    if (sum) {
      s.camera.updateMatrixWorld();
      const right = new THREE.Vector3().setFromMatrixColumn(s.camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(s.camera.matrixWorld, 1);
      ex = ey = 0;
      for (let c = 0; c < 8; c++) {
        const p = new THREE.Vector3(c & 1 ? sum.max[0] : sum.min[0], c & 2 ? sum.max[1] : sum.min[1], c & 4 ? sum.max[2] : sum.min[2]).sub(s.centre);
        ex = Math.max(ex, Math.abs(p.dot(right))); ey = Math.max(ey, Math.abs(p.dot(up)));
      }
    }
    s.camera.zoom = 0.8 * Math.min(w / (2 * Math.max(ex, 1e-12)), h / (2 * Math.max(ey, 1e-12)));
    s.camera.updateProjectionMatrix();
    s.controls.update();
    s.draw();
  }, [look]);

  return (
    <div className="view3d" ref={host}>
      {broken && <div className="canvas-empty">This computer’s graphics cannot show the model in 3D. The section beside it and its properties still work.</div>}
      <svg className="triad" ref={triad} width="84" height="84" viewBox="-42 -42 84 84" aria-hidden="true">
        {(['x', 'y', 'z'] as const).map((a) => <g key={a}><line className={a} x1="0" y1="0" x2="0" y2="0" /><text className={a} textAnchor="middle">{a.toUpperCase()}</text></g>)}
      </svg>
    </div>
  );
}
