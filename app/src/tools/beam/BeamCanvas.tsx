import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { BeamDrawing, beamLayout, type BeamUnits } from './BeamDrawing';
import { addItem, useBeam, useBeamUi, type BeamAnalysis, type BeamDoc } from './model';
import { DRAWING_DEFS } from '../../drawing/theme';

interface Drag { id: string; handle?: 'x0' | 'x1'; startX: number; orig: BeamDoc; moved: boolean }

export function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

export function BeamCanvas({ analysis, units, snap }: { analysis: BeamAnalysis; units: BeamUnits; snap: number }) {
  const doc = useBeam((s) => s.doc);
  const { live, checkpoint, commit } = useBeam.getState();
  const { selection, tool, select, setTool } = useBeamUi();
  const [ref, size] = useSize<HTMLDivElement>();
  const [cursor, setCursor] = useState<number | null>(null);
  const drag = useRef<Drag | null>(null);
  const lay = beamLayout(size.w, size.h, doc.length);

  const xFromEvent = (e: RPointerEvent, free = false) => {
    const rect = e.currentTarget.getBoundingClientRect();
    let x = lay.xAt(e.clientX - rect.left);
    if (!free && snap > 0) x = Math.round(x / snap) * snap;
    // stick to the ends and to supports when close
    for (const t of [0, doc.length, ...doc.supports.map((s) => s.x)]) if (Math.abs(lay.sx(t) - lay.sx(x)) < 5) x = t;
    return Math.min(doc.length, Math.max(0, x));
  };

  const onDown = (e: RPointerEvent<SVGSVGElement>) => {
    const target = (e.target as Element).closest('[data-id]') as SVGElement | null;
    if (tool !== 'select') {
      const added = addItem(doc, tool, xFromEvent(e));
      if (added) { commit(() => added.doc); select(added.id); }
      setTool('select');
      return;
    }
    if (!target) { select(null); return; }
    const id = target.dataset.id!;
    select(id);
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id, handle: target.dataset.handle as Drag['handle'], startX: xFromEvent(e, true), orig: doc, moved: false };
  };

  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = lay.xAt(e.clientX - rect.left), y = e.clientY - rect.top;
      setCursor(e.pointerType === 'mouse' && x >= 0 && x <= doc.length && y > lay.S ? x : null);
      return;
    }
    const free = e.altKey;
    const x = xFromEvent(e, free);
    if (!d.moved) { if (Math.abs(lay.sx(x) - lay.sx(d.startX)) < 3) return; d.moved = true; checkpoint(); }
    const L = d.orig.length;
    live((cur) => ({
      ...cur,
      supports: cur.supports.map((s) => (s.id === d.id ? { ...s, x } : s)),
      loads: cur.loads.map((l) => {
        if (l.id !== d.id) return l;
        if (l.type !== 'dist') return { ...l, x };
        if (d.handle) return { ...l, [d.handle]: x };
        const o = d.orig.loads.find((q) => q.id === d.id);
        if (!o || o.type !== 'dist') return l;
        const rawShift = lay.xAt(e.clientX - e.currentTarget.getBoundingClientRect().left) - d.startX;
        const snapped = free || snap <= 0 ? rawShift : Math.round(rawShift / snap) * snap;
        const shift = Math.max(-Math.min(o.x0, o.x1), Math.min(L - Math.max(o.x0, o.x1), snapped));
        return { ...l, x0: o.x0 + shift, x1: o.x1 + shift };
      }),
    }));
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    // keep a distributed load's ends in order after a handle was dragged past the other
    live((cur) => ({ ...cur, loads: cur.loads.map((l) => (l.type === 'dist' && l.x0 > l.x1 ? { ...l, x0: l.x1, x1: l.x0, w0: l.w1, w1: l.w0 } : l)) }));
  };

  return (
    <div className="canvas" ref={ref}>
      <svg className="drawing t-cad" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`}
        style={{ cursor: tool === 'select' ? 'default' : 'crosshair' }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={() => setCursor(null)}>
        <defs dangerouslySetInnerHTML={{ __html: DRAWING_DEFS }} />
        <BeamDrawing doc={doc} analysis={analysis} lay={lay} units={units} selection={selection} cursorX={drag.current ? null : cursor} interactive />
      </svg>
      {analysis.error && <div className="canvas-msg" role="alert">{analysis.error}</div>}
    </div>
  );
}
