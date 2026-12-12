import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { shaftLength } from '@tbx/core';
import { shaftAngle, type EndScene } from './endview';
import { bearingOf, useGearboxUi, type GearboxDoc } from './model';

// The 3D scene uses the layout's own axes: x along the shafts, y across them, z up out of the
// section plane. A positive shaft speed turns from +y towards +z, as in the end view.

/** Local x, y of a shape become world y, z; the extrusion direction becomes world x. */
const TO_AXIS = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0));

function revolve(profile: [number, number][], segments = 48): THREE.BufferGeometry {
  // profile points are (radius, x); LatheGeometry turns about its y axis, so swing that onto x
  const g = new THREE.LatheGeometry(profile.map(([r, x]) => new THREE.Vector2(r, x)), segments);
  g.rotateZ(-Math.PI / 2);
  return g;
}

function buildScene(doc: GearboxDoc, scene: EndScene) {
  const root = new THREE.Group();
  const spinners: { obj: THREE.Object3D; speed: number; phase: number }[] = [];
  const steel = new THREE.MeshStandardMaterial({ color: 0xaab6c1, metalness: 0.75, roughness: 0.38 });
  const brass = new THREE.MeshStandardMaterial({ color: 0xc9a566, metalness: 0.65, roughness: 0.42 });
  const idle = new THREE.MeshStandardMaterial({ color: 0x9c9482, metalness: 0.5, roughness: 0.55 });
  const ring = new THREE.MeshStandardMaterial({ color: 0x70859a, metalness: 0.8, roughness: 0.3 });
  const ball = new THREE.MeshStandardMaterial({ color: 0xe4eaef, metalness: 0.9, roughness: 0.15 });
  const speedOf = (id: string) => scene.shafts.find((s) => s.id === id)?.speed ?? 0;

  for (const s of doc.shafts) {
    const profile: [number, number][] = [[0, 0]];
    let pos = 0;
    for (const seg of s.segs) { profile.push([seg.d / 2, pos], [seg.d / 2, pos + seg.len]); pos += seg.len; }
    profile.push([0, pos]);
    const mesh = new THREE.Mesh(revolve(profile), steel);
    // a keyway mark so the turning shows on a plain shaft
    const d0 = s.segs[0].d, key = new THREE.Mesh(new THREE.BoxGeometry(Math.min(0.03, s.segs[0].len * 0.8), d0 * 0.22, d0 * 0.12), ring);
    key.position.set(Math.min(0.03, s.segs[0].len * 0.8) / 2, 0, d0 / 2);
    const g = new THREE.Group();
    g.add(mesh, key);
    g.position.set(s.x0, s.y, 0);
    root.add(g);
    spinners.push({ obj: g, speed: speedOf(s.id), phase: 0 });
  }

  for (const eg of scene.gears) {
    const g = doc.gears.find((q) => q.id === eg.id)!;
    const shape = new THREE.Shape(eg.pts.map(([x, y]) => new THREE.Vector2(x, y)));
    const bore = new THREE.Path();
    bore.absarc(0, 0, eg.rBore, 0, 2 * Math.PI, true);
    shape.holes.push(bore);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: g.b, bevelEnabled: false, steps: g.beta ? 10 : 1, curveSegments: 24 });
    if (g.beta) {
      // twist the teeth along the face width into a helix
      const p = geo.attributes.position as THREE.BufferAttribute, lead = Math.tan(g.beta) / eg.rPitch;
      for (let i = 0; i < p.count; i++) {
        const a = (p.getZ(i) - g.b / 2) * lead, x = p.getX(i), y = p.getY(i);
        p.setXY(i, x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a));
      }
      geo.computeVertexNormals();
    }
    geo.applyMatrix4(TO_AXIS);
    const mesh = new THREE.Mesh(geo, eg.idle ? idle : brass);
    mesh.position.set(g.x - g.b / 2, eg.cx, 0);
    root.add(mesh);
    spinners.push({ obj: mesh, speed: speedOf(eg.shaftId), phase: eg.phase });
  }

  for (const b of doc.bearings) {
    const s = doc.shafts.find((q) => q.id === b.shaftId);
    if (!s) continue;
    const c = bearingOf(b), ri = c.d / 2, ro = c.D / 2, h = ro - ri, w = c.B, t = h * 0.27;
    const grp = new THREE.Group();
    const tube = (r0: number, r1: number, xa: number, xb: number) => new THREE.Mesh(revolve([[r0, xa], [r1, xa], [r1, xb], [r0, xb], [r0, xa]], 40), ring);
    if (c.type === 'thrust') grp.add(tube(ri, ro, -w / 2, -w * 0.2), tube(ri, ro, w * 0.2, w / 2));
    else grp.add(tube(ri, ri + t, -w / 2, w / 2), tube(ro - t, ro, -w / 2, w / 2));
    const rm = ri + h / 2, n = Math.max(7, Math.floor((2 * Math.PI * rm) / (h * 0.62)));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI;
      const el = c.type === 'ball' || c.type === 'thrust'
        ? new THREE.Mesh(new THREE.SphereGeometry(Math.min(h * 0.27, w * 0.36), 14, 10), ball)
        : new THREE.Mesh(new THREE.CylinderGeometry(h * 0.21, h * 0.21, w * 0.62, 12).rotateZ(Math.PI / 2), ball);
      el.position.set(0, rm * Math.cos(a), rm * Math.sin(a));
      grp.add(el);
    }
    grp.position.set(b.x, s.y, 0);
    root.add(grp);
  }

  const box = new THREE.Box3().setFromObject(root);
  return { root, spinners, box, dispose: () => root.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); }) };
}

/** Live 3D view of the gearbox. The canvas is exposed through `canvasRef` for image and video export. */
export default function Gearbox3D({ doc, scene, canvasRef }: { doc: GearboxDoc; scene: EndScene; canvasRef?: { current: HTMLCanvasElement | null } }) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef<{ world: THREE.Scene; built?: ReturnType<typeof buildScene>; frame: (first: boolean) => void } | null>(null);
  const clock = useRef(0);

  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' }); }
    catch { el.textContent = '3D needs WebGL, which is not available on this device.'; el.className = 'canvas-msg'; return; }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    el.appendChild(renderer.domElement);
    if (canvasRef) canvasRef.current = renderer.domElement;
    const world = new THREE.Scene();
    world.background = new THREE.Color(0x1b2026);
    const camera = new THREE.PerspectiveCamera(32, 1, 0.005, 50);
    camera.up.set(0, 0, 1);
    world.add(new THREE.HemisphereLight(0xdfe9f2, 0x2a3038, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(0.6, -0.9, 1.4); world.add(sun);
    const fill = new THREE.DirectionalLight(0x9fc4e0, 0.9); fill.position.set(-1, 0.8, 0.5); world.add(fill);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    let raf = 0, last = performance.now(), dirty = true;
    const resize = () => { const w = el.clientWidth || 1, h = el.clientHeight || 1; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); dirty = true; };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    controls.addEventListener('change', () => { dirty = true; });
    const frame = (first: boolean) => {
      const built = live.current?.built;
      if (!built) return;
      dirty = true;
      if (first) {
        const c = built.box.getCenter(new THREE.Vector3()), size = built.box.getSize(new THREE.Vector3()).length();
        controls.target.copy(c);
        camera.position.copy(c).add(new THREE.Vector3(0.55, -0.72, 0.42).normalize().multiplyScalar(size * 1.75));
        camera.near = size / 200; camera.far = size * 20; camera.updateProjectionMatrix();
      }
    };
    live.current = { world, frame };
    // Draw only when something changed: the gears turned, the camera moved, or the parts were rebuilt.
    // A paused, untouched view costs nothing.
    const tick = (now: number) => {
      const ui = useGearboxUi.getState();
      if (ui.playing) { clock.current += ((now - last) / 1000) * ui.playRate; dirty = true; }
      last = now;
      controls.update(); // may raise 'change' while damping settles
      if (dirty) {
        dirty = false;
        const built = live.current?.built;
        if (built) for (const s of built.spinners) s.obj.rotation.x = s.phase + shaftAngle(sceneRef.current, s.speed, clock.current, 1);
        renderer.render(world, camera);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); controls.dispose(); live.current?.built?.dispose(); renderer.dispose(); renderer.domElement.remove(); live.current = null; if (canvasRef) canvasRef.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const sceneRef = useRef(scene); sceneRef.current = scene;
  // rebuild the parts when the layout changes; keep the camera where the user left it
  useEffect(() => {
    const l = live.current;
    if (!l) return;
    const first = !l.built;
    if (l.built) { l.world.remove(l.built.root); l.built.dispose(); }
    l.built = buildScene(doc, scene);
    l.world.add(l.built.root);
    l.frame(first);
  }, [doc, scene]);

  return <div className="view3d" ref={host} />;
}

/** Length of the longest shaft, used by callers that want a sense of scale. */
export const longestShaft = (doc: GearboxDoc) => Math.max(0, ...doc.shafts.map(shaftLength));
