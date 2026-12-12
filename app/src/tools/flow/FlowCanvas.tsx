import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { formatNumber, fromSI, type Pt } from '@tbx/core';
import { Icon } from '../../design/icons';
import { Segmented } from '../../design/ui';
import { notify } from '../../design/Shell';
import { useSize } from '../beam/BeamCanvas';
import { fitFlow, FlowDrawing, flowLayout, ShapeHandles, type Camera, type FlowUnits } from './FlowDrawing';
import { addShape, finishSketch, moveCorner, patchShape, shapeById, useFlow, useFlowUi, type FieldView, type FlowDoc } from './model';
import { CP_RANGE, cssRamp, drawTunnel, SCREEN, Smoke, SPEED_TOP } from './render';
import { bodyScale, watchPace } from './runner';
import { extendRun, flowRunner, flowView, publishStats, useFlowSim } from './sim';

interface Drag { kind: 'move' | 'turn' | 'corner' | 'pan' | 'sketch'; id?: string; corner?: number; hit: boolean; px: number; py: number; orig: FlowDoc; cam: Camera; moved: boolean; trail: Pt[] }

const FIELDS: { value: FieldView; label: string }[] = [{ value: 'speed', label: 'Speed' }, { value: 'pressure', label: 'Pressure' }, { value: 'vorticity', label: 'Vorticity' }, { value: 'none', label: 'Plain' }];
const nice = (v: number) => { const p = 10 ** Math.floor(Math.log10(v)), m = v / p; return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p; };

export function FlowCanvas({ units }: { units: FlowUnits }) {
  const doc = useFlow((s) => s.doc);
  const { live, checkpoint, commit } = useFlow.getState();
  const { selection, tool, sketch, camera, field, smoke, running, fast, select, setTool, set } = useFlowUi();
  const stats = useFlowSim((s) => s.stats);
  const [ref, size] = useSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [cursor, setCursor] = useState<Pt | null>(null);
  const drag = useRef<Drag | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; cam: Camera } | null>(null);

  const fit = useMemo(() => fitFlow(doc, size.w, size.h), [doc.length, doc.height, size.w, size.h]); // eslint-disable-line react-hooks/exhaustive-deps
  const cam = camera ?? fit, lay = flowLayout(cam);
  // the drawing loop outlives renders: it reads the latest of everything through this
  const live_ = useRef({ cam, field, smoke, running, fast, w: size.w, h: size.h });
  live_.current = { cam, field, smoke, running, fast, w: size.w, h: size.h };
  const snap = nice(doc.length / 200);

  // ---- the simulation and its picture ----
  useEffect(() => {
    let raf = 0, lastStats = 0, generation = -1, drawn = '';
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const cv = canvas.current, r = flowRunner, v = live_.current;
      if (!cv) return;
      if (r.ready) {
        if (generation !== r.generation) {
          generation = r.generation;
          flowView.smoke = new Smoke(r.engine!.grid.nx, r.engine!.grid.ny, r.setup!.latticeSpeed);
          // the graphics card carries the smoke along itself; on the processor it is done here
          if (r.engine!.kind === 'gpu') r.engine!.attachSmoke(flowView.smoke);
          drawn = '';
        }
        const go = v.running && !document.hidden;
        r.pace = v.fast ? Infinity : watchPace(r.setup!);
        const done = r.tick(r.engine!.kind === 'gpu' ? 12 : 9, go);
        if (done && r.ready && generation === r.generation && r.engine!.kind === 'cpu') flowView.smoke?.advance(r.engine!, done);
        if (go && r.time >= useFlowSim.getState().until) useFlowUi.getState().set({ running: false });
      }
      const dpr = window.devicePixelRatio || 1;
      const key = [generation, r.ready ? r.engine!.steps : -1, r.engine?.kind === 'gpu' ? r.engine.pictureVersion : 0, v.field, v.smoke, v.cam.x, v.cam.y, v.cam.k, v.w, v.h, dpr].join();
      if (key !== drawn) {
        drawn = key;
        if (cv.width !== Math.round(v.w * dpr) || cv.height !== Math.round(v.h * dpr)) { cv.width = Math.round(v.w * dpr); cv.height = Math.round(v.h * dpr); }
        const ctx = cv.getContext('2d')!;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, v.w, v.h);
        if (r.ready && r.doc && r.setup && generation === r.generation) {
          const d = r.doc, l = flowLayout(v.cam);
          drawTunnel(ctx, r.engine!, {
            field: v.field, palette: SCREEN, x: l.sx(0), y: l.sy(d.height), w: d.length * l.k, h: d.height * l.k,
            stream: r.setup.latticeSpeed, scaleCells: bodyScale(r), smoke: v.smoke ? flowView.smoke : null,
          });
        }
      }
      if (now - lastStats > 250) { lastStats = now; publishStats(); }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  // ---- pointer work ----
  const camRef = useRef(cam); camRef.current = cam;
  const zoomAt = (px: number, py: number, factor: number, from = camRef.current) => {
    const k = Math.max(fit.k * 0.3, Math.min(fit.k * 40, from.k * factor));
    set({ camera: { k, x: px - ((px - from.x) / from.k) * k, y: py - ((py - from.y) / from.k) * k } });
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015)); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [fit.k]); // eslint-disable-line react-hooks/exhaustive-deps

  const local = (e: RPointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); return { px: e.clientX - r.left, py: e.clientY - r.top }; };
  const grid = (v: number, free: boolean) => (free ? v : Math.round(v / snap) * snap);
  const inside = (x: number, y: number): Pt => [Math.max(0, Math.min(doc.length, x)), Math.max(0, Math.min(doc.height, y))];
  const closeSketch = (points: Pt[], freehand: boolean) => {
    const problem = finishSketch(points, freehand, 1.5 / lay.k);
    if (problem) { notify(problem); set({ sketch: [] }); }
  };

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
    const target = e.target as Element;
    const handle = (target.closest('[data-handle]') as SVGElement | null)?.dataset.handle;
    const id = (target.closest('[data-id]') as SVGElement | null)?.dataset.id;
    const wx = lay.xAt(px), wy = lay.yAt(py);
    const base = { hit: !!id || !!handle, px, py, orig: doc, cam, moved: false, trail: [] as Pt[] };
    if (tool === 'ellipse' || tool === 'rect' || tool === 'airfoil') {
      const [x, y] = inside(grid(wx, e.altKey), grid(wy, e.altKey));
      const made = addShape(doc, tool, x, y);
      commit(() => made.doc);
      select(made.id);
      setTool('select');
      return;
    }
    if (tool === 'draw') { drag.current = { ...base, kind: 'sketch', trail: [inside(wx, wy)] }; return; }
    if (handle && selection) {
      drag.current = handle === 'turn' ? { ...base, kind: 'turn', id: selection } : { ...base, kind: 'corner', id: selection, corner: Number(handle.slice(7)) };
      return;
    }
    if (id) select(id);
    drag.current = { ...base, kind: id ? 'move' : 'pan', id };
  };

  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    const { px, py } = local(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: px, y: py });
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, Math.hypot(a.x - b.x, a.y - b.y) / pinch.current.dist, pinch.current.cam);
      return;
    }
    const wx = lay.xAt(px), wy = lay.yAt(py);
    if (tool !== 'select') setCursor(inside(wx, wy));
    const d = drag.current;
    if (!d) return;
    if (!d.moved) {
      if (Math.hypot(px - d.px, py - d.py) < 4) return;
      d.moved = true;
      set({ camera: d.cam });
      if (d.kind === 'move' || d.kind === 'turn' || d.kind === 'corner') checkpoint();
    }
    if (d.kind === 'pan') { set({ camera: { ...d.cam, x: d.cam.x + px - d.px, y: d.cam.y + py - d.py } }); return; }
    if (d.kind === 'sketch') {
      // a stroke: lay down points as the pointer travels
      const last = d.trail[d.trail.length - 1];
      if (Math.hypot(lay.sx(last[0]) - px, lay.sy(last[1]) - py) >= 5) { d.trail.push(inside(wx, wy)); set({ sketch: d.trail.slice() }); }
      return;
    }
    const s = shapeById(d.orig, d.id);
    if (!s) return;
    if (d.kind === 'move') {
      const [x, y] = inside(grid(s.x + (px - d.px) / d.cam.k, e.altKey), grid(s.y - (py - d.py) / d.cam.k, e.altKey));
      live(() => patchShape(d.orig, s.id, { x, y }));
    } else if (d.kind === 'turn') {
      let a = (-Math.atan2(wy - s.y, wx - s.x) * 180) / Math.PI;
      if (!e.altKey) a = Math.round(a * 2) / 2;
      live(() => patchShape(d.orig, s.id, { angle: Object.is(a, -0) ? 0 : a }));
    } else if (d.kind === 'corner' && d.corner !== undefined) {
      live(() => moveCorner(d.orig, s.id, d.corner!, inside(wx, wy)));
    }
  };

  const onUp = (e: RPointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.kind === 'pan' && !d.moved && !d.hit) select(null);
    if (d.kind === 'sketch') {
      if (d.moved && d.trail.length >= 6) { closeSketch(d.trail, true); return; }
      // a click: another corner, or the end of the outline if it lands back on the first corner
      const p = d.trail[0], first = sketch[0];
      if (sketch.length >= 3 && first && Math.hypot(lay.sx(first[0]) - lay.sx(p[0]), lay.sy(first[1]) - lay.sy(p[1])) < 11) closeSketch(sketch, false);
      else set({ sketch: [...sketch, [grid(p[0], e.altKey), grid(p[1], e.altKey)]] });
    }
  };

  const centreZoom = (f: number) => zoomAt(size.w / 2, size.h / 2, f);
  const chosen = shapeById(doc, selection);
  const q = (si: number, unit: string, sig = 3) => `${formatNumber(fromSI(si, unit), sig)} ${unit}`;
  const bar = nice((size.w * 0.16) / lay.k), barUnit = fromSI(bar, units.length) >= 0.1 ? units.length : units.small;
  const pressure = 0.5 * doc.density * doc.speed ** 2;
  const sketchPath = sketch.length ? `M${sketch.map(([x, y]) => `${lay.sx(x)} ${lay.sy(y)}`).join('L')}${cursor && !drag.current?.moved ? `L${lay.sx(cursor[0])} ${lay.sy(cursor[1])}` : ''}` : '';
  const toggleRun = () => { if (!running) extendRun(); set({ running: !running }); };

  return (
    <div className="canvas flow" ref={ref}>
      <canvas ref={canvas} className="flow-field" style={{ width: size.w, height: size.h }} />
      <svg className="drawing t-cad" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} style={{ cursor: tool === 'select' ? 'default' : 'crosshair' }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={() => setCursor(null)}
        onDoubleClick={() => { if (tool === 'draw' && sketch.length >= 3) closeSketch(sketch.slice(0, -1).length >= 3 ? sketch.slice(0, -1) : sketch, false); }}>
        <FlowDrawing doc={doc} lay={lay} units={units} stats={stats} selection={selection} interactive />
        {chosen && tool === 'select' && <ShapeHandles shape={chosen} lay={lay} />}
        {sketchPath && <path className="f-sketch" d={sketchPath} />}
        {tool === 'draw' && sketch.length >= 3 && <circle className="f-sketch-close" cx={lay.sx(sketch[0][0])} cy={lay.sy(sketch[0][1])} r={6} />}
        <g className="f-scale" transform={`translate(${size.w - 22 - bar * lay.k} ${size.h - 18})`}>
          <path d={`M0 -5V0H${bar * lay.k}V-5`} /><text x={(bar * lay.k) / 2} y={-6} textAnchor="middle">{q(bar, barUnit, 3)}</text>
        </g>
      </svg>
      <div className="canvas-bar left">
        <Segmented value={field} options={FIELDS} onChange={(v) => set({ field: v })} />
        <button aria-pressed={smoke} onClick={() => set({ smoke: !smoke })} title="Lines of smoke let go at the inlet and carried along by the flow">Smoke</button>
      </div>
      <div className="canvas-bar right">
        <button onClick={toggleRun} title={running ? 'Hold the flow where it is' : 'Carry on from here'}><Icon name={running ? 'pause' : 'play'} />{running ? 'Pause' : 'Run'}</button>
        <button aria-pressed={fast} onClick={() => set({ fast: !fast })} title="Run as fast as this machine can, to get to the settled forces sooner. Off, the flow is held to a pace that is easy to watch.">Fast</button>
        <button onClick={() => { void flowRunner.restart(doc).then(() => { extendRun(); set({ running: true }); }); }} title="Start the stream again from rest">Restart</button>
        <button onClick={() => centreZoom(1 / 1.25)} aria-label="Zoom out">−</button>
        <button onClick={() => centreZoom(1.25)} aria-label="Zoom in">+</button>
        <button onClick={() => set({ camera: null })} title="Show the whole tunnel"><Icon name="fit" />Fit</button>
      </div>
      {field !== 'none' && stats.state !== 'failed' && (
        <div className="legend" aria-label="Colour scale">
          <span>{field === 'speed' ? 'Speed' : field === 'pressure' ? 'Pressure against the stream' : 'Vorticity'}</span>
          <i style={{ background: cssRamp(field === 'speed' ? SCREEN.speed : SCREEN.diverging) }} />
          {field === 'speed' ? <><b className="num">0</b><b className="num end">{q(doc.speed * SPEED_TOP, units.speed)}</b></>
            : field === 'pressure' ? <><b className="num">−{q(pressure * CP_RANGE, units.pressure)}</b><b className="num end">+{q(pressure * CP_RANGE, units.pressure)}</b></>
            : <><b>clockwise</b><b className="end">anticlockwise</b></>}
        </div>
      )}
      {doc.shapes.length === 0 && tool === 'select' && <div className="canvas-empty">Pick <b>Circle</b>, <b>Rectangle</b> or <b>Airfoil</b> and click in the tunnel to place one, <b>Draw</b> your own outline, or <b>Import</b> an airfoil or a drawing from a file.</div>}
      {tool === 'draw' && <div className="canvas-msg info" role="status">{sketch.length === 0 ? 'Click to set corners one at a time, or press and drag to draw the outline in one stroke.' : sketch.length < 3 ? 'Click the next corner.' : 'Click the first corner again, double-click or press Enter to finish.'}</div>}
      {stats.state === 'failed' && <div className="canvas-msg low" role="alert">{stats.error}</div>}
    </div>
  );
}
