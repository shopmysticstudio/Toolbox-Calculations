import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { formatNumber, fromSI } from '@tbx/core';
import { Icon } from '../../design/icons';
import { Segmented } from '../../design/ui';
import { useSize } from '../beam/BeamCanvas';
import { BELOW_LIMIT, cameraLayout, fitLayout, PipeDrawing, pressureColour, velocityColour, type PipeUnits } from './PipeDrawing';
import { addLink, addNode, alongPipe, linkById, moveNode, nodeById, splitPipe, usePipes, usePipesUi, type ColourBy, type NodeType, type PipesAnalysis, type PipesDoc } from './model';

interface Drag { kind: 'node' | 'pan'; id?: string; hit: boolean; px: number; py: number; orig: PipesDoc; cam: { x: number; y: number; k: number }; moved: boolean }

const COLOUR: { value: ColourBy; label: string }[] = [{ value: 'velocity', label: 'Velocity' }, { value: 'pressure', label: 'Pressure' }, { value: 'none', label: 'Plain' }];
const STEPS = [0.25, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500];
const NODE_TOOLS: readonly string[] = ['junction', 'tank', 'boundary'];

export function PipesCanvas({ analysis, units, snap }: { analysis: PipesAnalysis; units: PipeUnits; snap: number }) {
  const doc = usePipes((s) => s.doc);
  const { live, checkpoint, commit } = usePipes.getState();
  const { selection, tool, pending: pendingId, camera, colourBy, playing, select, setTool, set } = usePipesUi();
  // an undo can remove the point a pipe was being drawn from
  const pending = nodeById(doc, pendingId)?.id ?? null;
  const [ref, size] = useSize<HTMLDivElement>();
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; cam: { x: number; y: number; k: number } } | null>(null);

  const fit = useMemo(() => fitLayout(doc, size.w, size.h), [doc, size.w, size.h]);
  const lay = camera ? cameraLayout(camera) : fit;
  const cam = camera ?? { x: fit.sx(0), y: fit.sy(0), k: fit.k };
  const camRef = useRef(cam); camRef.current = cam;
  // one unit of the length shown on screen (a metre or a foot), in metres
  const unit = fromSI(1, units.length) === 1 ? 1 : 1 / fromSI(1, units.length);

  const zoomAt = (px: number, py: number, factor: number, from = camRef.current) => {
    const k = Math.max(2, Math.min(900, from.k * factor));
    set({ camera: { k, x: px - ((px - from.x) / from.k) * k, y: py - ((py - from.y) / from.k) * k } });
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015)); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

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
    const id = ((e.target as Element).closest('[data-id]') as SVGElement | null)?.dataset.id;
    const hitNode = nodeById(doc, id), hitLink = linkById(doc, id);
    const wx = lay.xAt(px), wy = lay.yAt(py), gx = grid(wx, e.altKey), gy = grid(wy, e.altKey);
    const hold = () => set({ camera: cam }); // keep the view still while the network grows

    if (NODE_TOOLS.includes(tool)) {
      if (hitNode) { select(hitNode.id); setTool('select'); return; }
      const cut = tool === 'junction' && hitLink?.type === 'pipe' ? alongPipe(doc, hitLink, wx, wy) : null;
      const made = cut && hitLink ? splitPipe(doc, hitLink.id, cut.t, 'junction') : addNode(doc, tool as NodeType, gx, gy);
      if (made) { hold(); commit(() => made.doc); select(made.id); }
      setTool('select');
      return;
    }
    if (tool === 'pipe' || tool === 'pump' || tool === 'valve') {
      // a pump or valve dropped on a pipe goes into that pipe
      if (tool !== 'pipe' && !pending && hitLink?.type === 'pipe') {
        const cut = alongPipe(doc, hitLink, wx, wy);
        const made = cut && splitPipe(doc, hitLink.id, cut.t, tool, Math.min(1, 46 / lay.k));
        if (made) { hold(); commit(() => made.doc); select(made.id); }
        setTool('select');
        return;
      }
      let next = doc, end = hitNode?.id;
      if (!end) {
        const cut = hitLink?.type === 'pipe' ? alongPipe(doc, hitLink, wx, wy) : null;
        const made = cut && hitLink ? splitPipe(doc, hitLink.id, cut.t, 'junction') : addNode(doc, 'junction', gx, gy);
        if (!made) return;
        next = made.doc; end = made.id;
      }
      hold();
      if (!pending) { if (next !== doc) commit(() => next); set({ pending: end }); return; }
      if (end === pending) { setTool('select'); return; }
      const made = addLink(next, tool, pending, end);
      if (!made) return;
      commit(() => made.doc);
      select(made.id);
      // pipes carry on from where the last one ended; Esc or a click on the last point stops
      if (tool === 'pipe') set({ pending: end }); else setTool('select');
      return;
    }
    if (id) select(id);
    drag.current = { kind: hitNode ? 'node' : 'pan', id: hitNode?.id, hit: !!id, px, py, orig: doc, cam, moved: false };
  };

  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    const { px, py } = local(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: px, y: py });
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, Math.hypot(a.x - b.x, a.y - b.y) / pinch.current.dist, pinch.current.cam);
      return;
    }
    if (tool !== 'select') { setCursor({ x: grid(lay.xAt(px), e.altKey), y: grid(lay.yAt(py), e.altKey) }); return; }
    const d = drag.current;
    if (!d) return;
    if (!d.moved) {
      if (Math.hypot(px - d.px, py - d.py) < 3) return;
      d.moved = true;
      set({ camera: d.cam });
      if (d.kind === 'node') checkpoint();
    }
    if (d.kind === 'pan') { set({ camera: { ...d.cam, x: d.cam.x + px - d.px, y: d.cam.y + py - d.py } }); return; }
    const n = nodeById(d.orig, d.id);
    if (n) live(() => moveNode(d.orig, n.id, grid(n.x + (px - d.px) / d.cam.k, e.altKey), grid(n.y + (py - d.py) / d.cam.k, e.altKey)));
  };

  const onUp = (e: RPointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    const d = drag.current;
    drag.current = null;
    if (d && d.kind === 'pan' && !d.moved && !d.hit) select(null);
  };

  // background grid in whole units of length, and elevations down the left edge of a side view
  const backdrop = useMemo(() => {
    const step = (STEPS.find((s) => s * unit * lay.k >= 22) ?? 1000) * unit;
    const out: ReactNode[] = [];
    const i0 = Math.floor(lay.xAt(0) / step), i1 = Math.ceil(lay.xAt(size.w) / step), j0 = Math.floor(lay.yAt(0) / step), j1 = Math.ceil(lay.yAt(size.h) / step);
    if ((i1 - i0) + (j1 - j0) > 400) return { out, step };
    for (let i = i0; i <= i1; i++) { const x = Math.round(lay.sx(i * step)) + 0.5; out.push(<line key={`v${i}`} className={`p-grid${i % 5 === 0 ? ' major' : ''}`} x1={x} y1={0} x2={x} y2={size.h} />); }
    for (let j = j0; j <= j1; j++) {
      const y = Math.round(lay.sy(j * step)) + 0.5;
      out.push(<line key={`h${j}`} className={`p-grid${j % 5 === 0 ? ' major' : ''}`} x1={0} y1={y} x2={size.w} y2={y} />);
      if (doc.layout === 'side' && j % 5 === 0 && y > 54 && y < size.h - 8) out.push(<text key={`e${j}`} className="p-ruler" x={6} y={y - 3}>{formatNumber((-j * step) / unit, 4)} {units.length}</text>);
    }
    return { out, step };
  }, [lay.k, cam.x, cam.y, size.w, size.h, unit, doc.layout, units.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const from = nodeById(doc, pending);
  const centreZoom = (f: number) => zoomAt(size.w / 2, size.h / 2, f);
  const q = (si: number, u: string) => `${formatNumber(fromSI(si, u), 3)} ${u}`;
  const empty = doc.nodes.length === 0;

  return (
    <div className="canvas" ref={ref}>
      <svg className="drawing t-cad" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} style={{ cursor: tool === 'select' ? 'default' : 'crosshair' }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={() => setCursor(null)}>
        {backdrop.out}
        <PipeDrawing doc={doc} analysis={analysis} lay={lay} units={units} selection={selection} interactive colourBy={colourBy} playing={playing} bounds={{ x: 0, y: 44, w: size.w, h: size.h - 44 }} />
        {tool !== 'select' && cursor && from && <line className="p-ghost" x1={lay.sx(from.x)} y1={lay.sy(from.y)} x2={lay.sx(cursor.x)} y2={lay.sy(cursor.y)} />}
        {tool !== 'select' && cursor && <circle className="p-ghost-node" cx={lay.sx(cursor.x)} cy={lay.sy(cursor.y)} r={4} />}
      </svg>
      <div className="canvas-bar left"><Segmented value={colourBy} options={COLOUR} onChange={(v) => set({ colourBy: v })} /></div>
      <div className="canvas-bar right">
        <span className="num" title="Spacing of the background grid">grid {formatNumber(backdrop.step / unit, 3)} {units.length}</span>
        <button onClick={() => set({ playing: !playing })} title="Show the flow moving along the pipes"><Icon name={playing ? 'pause' : 'play'} />{playing ? 'Pause flow' : 'Show flow'}</button>
        <button onClick={() => centreZoom(1 / 1.25)} aria-label="Zoom out">−</button>
        <button onClick={() => centreZoom(1.25)} aria-label="Zoom in">+</button>
        <button onClick={() => set({ camera: null })} title="Show the whole network"><Icon name="fit" />Fit</button>
      </div>
      {colourBy !== 'none' && analysis.solved && !empty && (
        <div className="legend" aria-label={colourBy === 'velocity' ? 'Velocity colours' : 'Pressure colours'}>
          <span>{colourBy === 'velocity' ? 'Velocity' : 'Pressure'}</span>
          <i style={{ background: colourBy === 'velocity'
            ? `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.7, 0.85, 1].map((t) => velocityColour(t)).join(', ')})`
            : `linear-gradient(90deg, ${pressureColour(0)}, ${pressureColour(1)})` }} />
          {colourBy === 'velocity'
            ? <><b className="num">0</b><b className="num end">{q(doc.maxVelocity, units.velocity)} limit</b></>
            : <><b className="num">{q(Math.min(analysis.minPressure ?? 0, 0), units.pressure)}</b><b className="num end">{q(analysis.maxPressure ?? 0, units.pressure)}</b></>}
          {colourBy === 'pressure' && analysis.minPressure !== null && analysis.minPressure < doc.minPressure && <em><u style={{ background: BELOW_LIMIT }} />below the limit</em>}
        </div>
      )}
      {empty && <div className="canvas-empty">Pick <b>Tank</b> and click to place where the fluid comes from. Then pick <b>Pipe</b> and click from point to point to draw the line.</div>}
      {analysis.error && !empty && <div className="canvas-msg low" role="alert">{analysis.error}</div>}
    </div>
  );
}
