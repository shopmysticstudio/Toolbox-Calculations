import { lazy, Suspense, useEffect, useMemo, useRef, type PointerEvent as RPointerEvent } from 'react';
import { shaftLength } from '@tbx/core';
import { Icon } from '../../design/icons';
import { Segmented } from '../../design/ui';
import { DRAWING_DEFS } from '../../drawing/theme';
import { useSize } from '../beam/BeamCanvas';
import { EndView, endLayout, endScene } from './endview';
import { cameraLayout, fitLayout, GearboxDrawing, type GbUnits } from './GearboxDrawing';
import { addPart, bearingOf, findPart, meshPositions, moveShaft, useGearbox, useGearboxUi, type GearboxAnalysis, type GearboxDoc, type GearboxView } from './model';

interface Drag { kind: 'part' | 'pan'; id?: string; px: number; py: number; orig: GearboxDoc; cam: { x: number; y: number; k: number }; moved: boolean }

const Gearbox3D = lazy(() => import('./Gearbox3D'));
/** The 3D view's canvas, for image and video export. */
export const canvas3d: { current: HTMLCanvasElement | null } = { current: null };

const VIEWS: { value: GearboxView; label: string }[] = [{ value: 'section', label: 'Section' }, { value: 'end', label: 'End view' }, { value: '3d', label: '3D' }];

export function GearboxCanvas({ analysis, units, snap }: { analysis: GearboxAnalysis; units: GbUnits; snap: number }) {
  const doc = useGearbox((s) => s.doc);
  const { live, checkpoint, commit } = useGearbox.getState();
  const { selection, tool, view, camera, playing, playRate, select, setTool, set } = useGearboxUi();
  const [ref, size] = useSize<HTMLDivElement>();
  const drag = useRef<Drag | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; cam: { x: number; y: number; k: number } } | null>(null);

  const fit = useMemo(() => fitLayout(doc, size.w, size.h, size.w < 640 ? { l: 26, r: 26, t: 44, b: 30 } : undefined), [doc, size.w, size.h]);
  const lay = camera ? cameraLayout(camera) : fit;
  const cam = camera ?? { x: fit.sx(0), y: fit.sy(0), k: fit.k };
  const camRef = useRef(cam); camRef.current = cam;
  // tooth outlines are only needed by the end and 3D views; skip the work while editing the section
  const scene = useMemo(() => (view === 'section' ? null : endScene(doc, analysis)), [doc, analysis, view]);

  const zoomAt = (px: number, py: number, factor: number, from = camRef.current) => {
    const k = Math.max(150, Math.min(40000, from.k * factor));
    set({ camera: { k, x: px - ((px - from.x) / from.k) * k, y: py - ((py - from.y) / from.k) * k } });
  };
  // wheel zoom needs a non-passive listener to keep the page still
  useEffect(() => {
    const el = ref.current;
    if (!el || view !== 'section') return;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015)); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [view]); // eslint-disable-line react-hooks/exhaustive-deps

  const local = (e: RPointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); return { px: e.clientX - r.left, py: e.clientY - r.top }; };
  const grid = (v: number, free: boolean) => (free || snap <= 0 ? v : Math.round(v / snap) * snap);

  const onDown = (e: RPointerEvent<SVGSVGElement>) => {
    const { px, py } = local(e);
    pointers.current.set(e.pointerId, { x: px, y: py });
    e.currentTarget.setPointerCapture(e.pointerId);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), cam };
      drag.current = null;
      return;
    }
    if (tool !== 'select') {
      const added = addPart(doc, tool, lay.xAt(px), lay.yAt(py));
      if (added) { set({ camera: cam }); commit(() => added.doc); select(added.id); }
      setTool('select');
      return;
    }
    const id = ((e.target as Element).closest('[data-id]') as SVGElement | null)?.dataset.id;
    if (id) select(id);
    drag.current = { kind: id ? 'part' : 'pan', id, px, py, orig: doc, cam, moved: false };
  };

  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    const { px, py } = local(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: px, y: py });
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, Math.hypot(a.x - b.x, a.y - b.y) / pinch.current.dist, pinch.current.cam);
      return;
    }
    const d = drag.current;
    if (!d) return;
    if (!d.moved) {
      if (Math.hypot(px - d.px, py - d.py) < 3) return;
      d.moved = true;
      set({ camera: d.cam }); // hold the view still while things move
      if (d.kind === 'part') checkpoint();
    }
    if (d.kind === 'pan') { set({ camera: { ...d.cam, x: d.cam.x + px - d.px, y: d.cam.y + py - d.py } }); return; }
    const k = d.cam.k, dx = (px - d.px) / k, dy = (py - d.py) / k, free = e.altKey;
    const part = findPart(d.orig, d.id!);
    if (!part) return;
    if (part.type === 'shaft') {
      const moved = moveShaft(d.orig, part.item.id, grid(part.item.x0 + dx, free), part.item.y + dy);
      let y = grid(part.item.y + dy, free);
      if (!free) {
        // snap the axis to a centre distance at which its gears mesh
        const near = meshPositions(moved, part.item.id).map((q) => ({ q, d: Math.abs(q - (part.item.y + dy)) })).sort((a, b) => a.d - b.d)[0];
        if (near && near.d * k < 9) y = near.q;
      }
      live(() => moveShaft(moved, part.item.id, moved.shafts.find((s) => s.id === part.item.id)!.x0, y));
      return;
    }
    const s = d.orig.shafts.find((q) => q.id === part.item.shaftId);
    if (!s) return;
    const half = part.type === 'gear' ? part.item.b / 2 : bearingOf(part.item).type === 'thrust' ? 0 : bearingOf(part.item).B / 2;
    let x = grid(part.item.x + dx, free);
    if (!free && part.type === 'gear') {
      // line the face up with a gear on another shaft
      const mate = d.orig.gears.filter((g) => g.shaftId !== s.id).map((g) => ({ x: g.x, d: Math.abs(g.x - (part.item.x + dx)) })).sort((a, b) => a.d - b.d)[0];
      if (mate && mate.d * k < 7) x = mate.x;
    }
    x = Math.max(s.x0 + half, Math.min(s.x0 + shaftLength(s) - half, x));
    live((cur) => (part.type === 'gear'
      ? { ...cur, gears: cur.gears.map((g) => (g.id === part.item.id ? { ...g, x } : g)) }
      : { ...cur, bearings: cur.bearings.map((b) => (b.id === part.item.id ? { ...b, x } : b)) }));
  };

  const onUp = (e: RPointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    const d = drag.current;
    drag.current = null;
    if (d && d.kind === 'pan' && !d.moved) select(null);
  };

  const centreZoom = (f: number) => zoomAt(size.w / 2, size.h / 2, f);
  const endLay = scene ? endLayout(scene, size.w, size.h, size.w < 640 ? 18 : 48) : null;
  const scale = lay.k / 3779.5; // screen px per metre at 96 dpi is 1:1

  return (
    <div className="canvas" ref={ref}>
      {view === 'section' && (
        <svg className="drawing t-cad" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} style={{ cursor: tool === 'select' ? 'default' : 'crosshair' }}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <defs dangerouslySetInnerHTML={{ __html: DRAWING_DEFS }} />
          <GearboxDrawing doc={doc} analysis={analysis} lay={lay} units={units} selection={selection} interactive />
        </svg>
      )}
      {view === 'end' && scene && endLay && (
        <svg className="drawing t-cad" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`}
          onPointerDown={(e) => select(((e.target as Element).closest('[data-id]') as SVGElement | null)?.dataset.id ?? null)}>
          <EndView scene={scene} lay={endLay} selection={selection} interactive playing={playing} rate={playRate} />
        </svg>
      )}
      {view === '3d' && scene && <Suspense fallback={<div className="canvas-msg">Loading the 3D view…</div>}><Gearbox3D doc={doc} scene={scene} canvasRef={canvas3d} /></Suspense>}
      <div className="canvas-bar left"><Segmented value={view} options={VIEWS} onChange={(v) => set({ view: v })} /></div>
      {view === 'section' && (
        <div className="canvas-bar right">
          <span className="num" title="Scale on a 96 dpi screen">{scale >= 1 ? `${+scale.toFixed(2)} : 1` : `1 : ${+(1 / scale).toFixed(2)}`}</span>
          <button onClick={() => centreZoom(1 / 1.25)} aria-label="Zoom out">−</button>
          <button onClick={() => centreZoom(1.25)} aria-label="Zoom in">+</button>
          <button onClick={() => set({ camera: null })} title="Show the whole layout"><Icon name="fit" />Fit</button>
        </div>
      )}
      {view !== 'section' && (
        <div className="canvas-bar right">
          <button onClick={() => set({ playing: !playing })}><Icon name={playing ? 'pause' : 'play'} />{playing ? 'Pause' : 'Play'}</button>
          <label>Speed<input type="range" min={0.05} max={1.5} step={0.05} value={playRate} aria-label="Animation speed" onChange={(e) => set({ playRate: Number(e.target.value) })} /></label>
          <span className="num">{playRate.toFixed(2)} rev/s in</span>
        </div>
      )}
      {analysis.result.issues.filter((i) => i.severity === 'error').slice(0, 1).map((i) => <div key={i.text} className="canvas-msg low" role="alert">{i.text}</div>)}
    </div>
  );
}
