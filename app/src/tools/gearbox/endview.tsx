import { useEffect, useRef } from 'react';
import { gearGeometry, gearOutline, type GbGear } from '@tbx/core';
import { THEMES, type DrawingThemeId } from '../../drawing/theme';
import { bearingOf, type GearboxAnalysis, type GearboxDoc } from './model';

// End view: looking along the shafts from the +x side. The across-shafts direction (y) runs to
// the right and z runs up, so a positive shaft speed turns counter-clockwise on screen.

export interface EndGear { id: string; shaftId: string; cx: number; depth: number; pts: [number, number][]; rPitch: number; rTip: number; rBore: number; phase: number; idle: boolean }
export interface EndShaft { id: string; cx: number; r: number; speed: number; brgR: number[] }
export interface EndScene { gears: EndGear[]; shafts: EndShaft[]; x0: number; x1: number; rMax: number; inputSpeed: number }

export function endScene(doc: GearboxDoc, analysis: GearboxAnalysis): EndScene {
  const res = analysis.result;
  const shaftY = new Map(doc.shafts.map((s) => [s.id, s.y]));
  const valid = doc.gears.filter((g) => { try { gearGeometry(g); return shaftY.has(g.shaftId); } catch { return false; } });
  // phase of tooth 0 on every gear so that meshing teeth interlock
  const phase = new Map<string, number>();
  const queue: GbGear[] = [];
  const seed = (g: GbGear, p: number) => { if (!phase.has(g.id)) { phase.set(g.id, p); queue.push(g); } };
  const order = [...valid].sort((a, b) => Number(b.shaftId === doc.inputShaftId) - Number(a.shaftId === doc.inputShaftId));
  for (const start of order) {
    seed(start, 0);
    while (queue.length) {
      const a = queue.shift()!;
      valid.filter((g) => g.shaftId === a.shaftId).forEach((g) => seed(g, 0));
      for (const m of res.meshes) {
        const otherId = m.driver === a.id ? m.driven : m.driven === a.id ? m.driver : null;
        const b = otherId && valid.find((g) => g.id === otherId);
        if (!b) continue;
        const phiA = shaftY.get(b.shaftId)! > shaftY.get(a.shaftId)! ? 0 : Math.PI;
        // rolling without slip at the pitch point, and a tooth of one gear faces a gap of the other
        seed(b, phiA + Math.PI - ((phase.get(a.id)! - phiA) * a.z) / b.z + Math.PI / b.z);
      }
    }
  }
  const meshed = new Set(res.meshes.flatMap((m) => [m.driver, m.driven]));
  const gears: EndGear[] = valid.map((g) => {
    const geo = gearGeometry(g), s = doc.shafts.find((q) => q.id === g.shaftId)!;
    let pos = s.x0, d = s.segs[0].d;
    for (const seg of s.segs) { if (g.x <= pos + seg.len + 1e-9) { d = seg.d; break; } pos += seg.len; }
    return { id: g.id, shaftId: g.shaftId, cx: s.y, depth: g.x, pts: gearOutline(g, 0, 6), rPitch: geo.d / 2, rTip: geo.da / 2, rBore: d / 2, phase: phase.get(g.id) ?? 0, idle: !meshed.has(g.id) };
  }).sort((a, b) => a.depth - b.depth);
  const shafts: EndShaft[] = doc.shafts.map((s) => ({
    id: s.id, cx: s.y, r: Math.max(...s.segs.map((q) => q.d)) / 2, speed: res.shafts.find((q) => q.id === s.id)?.speed ?? 0,
    brgR: [...new Set(doc.bearings.filter((b) => b.shaftId === s.id).map((b) => bearingOf(b).D / 2))],
  }));
  const reach = (s: EndShaft) => Math.max(s.r, ...s.brgR, ...gears.filter((g) => g.shaftId === s.id).map((g) => g.rTip));
  return {
    gears, shafts, rMax: Math.max(0.01, ...shafts.map(reach)), inputSpeed: res.shafts.find((q) => q.id === doc.inputShaftId)?.speed ?? 0,
    x0: Math.min(...shafts.map((s) => s.cx - reach(s))), x1: Math.max(...shafts.map((s) => s.cx + reach(s))),
  };
}

export interface EndLayout { k: number; ox: number; oy: number }
export function endLayout(scene: EndScene, W: number, H: number, pad = 28): EndLayout {
  const k = Math.max(1, Math.min((W - 2 * pad) / Math.max(1e-6, scene.x1 - scene.x0), (H - 2 * pad) / (2 * scene.rMax)));
  return { k, ox: W / 2 - ((scene.x0 + scene.x1) / 2) * k, oy: H / 2 };
}

const outlinePath = (g: EndGear, k: number) => g.pts.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * k).toFixed(2)} ${(-y * k).toFixed(2)}`).join('') + 'Z';

/** Shaft angle on screen after `t` seconds when the input turns `rate` times per second. */
export const shaftAngle = (scene: EndScene, speed: number, t: number, rate: number) =>
  scene.inputSpeed ? (speed / Math.abs(scene.inputSpeed)) * 2 * Math.PI * rate * t : 0;

interface Props { scene: EndScene; lay: EndLayout; selection?: string | null; interactive?: boolean; playing?: boolean; rate?: number; time?: number }

/** End view of the train with true involute teeth. When `playing`, the gears turn in mesh. */
export function EndView({ scene, lay, selection, interactive, playing, rate = 0.25, time = 0 }: Props) {
  const root = useRef<SVGGElement>(null);
  const clock = useRef(time);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const place = () => el.querySelectorAll<SVGGElement>('[data-spin]').forEach((g) => {
      const a = shaftAngle(scene, Number(g.dataset.spin), clock.current, 1) + Number(g.dataset.phase);
      g.setAttribute('transform', `rotate(${(-a * 180 / Math.PI).toFixed(3)})`);
    });
    place();
    if (!playing) return;
    let raf = 0, last = performance.now();
    const tick = (now: number) => { clock.current += ((now - last) / 1000) * rate; last = now; place(); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [scene, playing, rate]);

  const { k, ox, oy } = lay;
  const speedOf = (id: string) => scene.shafts.find((s) => s.id === id)?.speed ?? 0;
  return (
    <g ref={root}>
      <line className="g-centre" x1={ox + scene.x0 * k - 10} x2={ox + scene.x1 * k + 10} y1={oy} y2={oy} />
      {scene.shafts.map((s) => s.brgR.map((r) => <circle key={s.id + r} className="g-end-brg" cx={ox + s.cx * k} cy={oy} r={r * k} />))}
      {scene.gears.map((g) => (
        <g key={g.id} transform={`translate(${ox + g.cx * k} ${oy})`} className={selection === g.id ? 'd-selected' : undefined}>
          <g data-spin={speedOf(g.shaftId)} data-phase={g.phase} transform={`rotate(${(-(g.phase + shaftAngle(scene, speedOf(g.shaftId), time, 1)) * 180 / Math.PI).toFixed(3)})`}>
            <path className={`g-end-gear g-gear-teeth${g.idle ? ' idle' : ''}`} d={`${outlinePath(g, k)}M${g.rBore * k} 0A${g.rBore * k} ${g.rBore * k} 0 1 0 ${-g.rBore * k} 0A${g.rBore * k} ${g.rBore * k} 0 1 0 ${g.rBore * k} 0Z`} fillRule="evenodd" data-id={interactive ? g.id : undefined} />
          </g>
          <circle className="g-end-pitch" r={g.rPitch * k} />
        </g>
      ))}
      {scene.shafts.map((s) => {
        const r = Math.min(s.r, ...scene.gears.filter((g) => g.shaftId === s.id).map((g) => g.rBore)) * k;
        const dir = Math.sign(s.speed), ra = r + 9;
        return (
          <g key={s.id} transform={`translate(${ox + s.cx * k} ${oy})`} className={selection === s.id ? 'd-selected' : undefined}>
            <g data-spin={s.speed} data-phase={0}><circle className="g-end-shaft g-shaft" r={r} data-id={interactive ? s.id : undefined} /><line className="g-end-key" x1={0} y1={0} x2={r} y2={0} /></g>
            {dir !== 0 && <>
              <path className="g-end-arrow" d={`M${-ra * 0.71} ${-ra * 0.71}A${ra} ${ra} 0 0 1 ${ra * 0.71} ${-ra * 0.71}`} />
              <path className="g-end-arrow head" d={dir > 0 ? `M${-ra * 0.71 - 4} ${-ra * 0.71 + 5}l1 -7l7 2z` : `M${ra * 0.71 + 4} ${-ra * 0.71 + 5}l-1 -7l-7 2z`} />
            </>}
          </g>
        );
      })}
    </g>
  );
}

/** Paint one frame of the end view on a canvas (used for video export). */
export function paintEndView(ctx: CanvasRenderingContext2D, scene: EndScene, W: number, H: number, t: number, rate: number, theme: DrawingThemeId) {
  const th = THEMES[theme], draft = theme === 'drafting';
  const lay = endLayout(scene, W, H, 36);
  ctx.fillStyle = th.paper; ctx.fillRect(0, 0, W, H);
  const speedOf = (id: string) => scene.shafts.find((s) => s.id === id)?.speed ?? 0;
  ctx.lineJoin = 'round';
  for (const s of scene.shafts) for (const r of s.brgR) {
    ctx.beginPath(); ctx.setLineDash([5, 3]); ctx.strokeStyle = draft ? th.ink : '#6f7f8f'; ctx.lineWidth = 1;
    ctx.arc(lay.ox + s.cx * lay.k, lay.oy, r * lay.k, 0, 2 * Math.PI); ctx.stroke();
  }
  ctx.setLineDash([]);
  for (const g of scene.gears) {
    const a = g.phase + shaftAngle(scene, speedOf(g.shaftId), t, rate);
    ctx.save(); ctx.translate(lay.ox + g.cx * lay.k, lay.oy); ctx.rotate(-a);
    ctx.beginPath();
    g.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * lay.k, -y * lay.k) : ctx.moveTo(x * lay.k, -y * lay.k)));
    ctx.closePath();
    ctx.moveTo(g.rBore * lay.k, 0); ctx.arc(0, 0, g.rBore * lay.k, 0, 2 * Math.PI, true);
    ctx.globalAlpha = 0.92; ctx.fillStyle = draft ? th.paper : g.idle ? '#9c9482' : '#c9a566'; ctx.fill('evenodd');
    ctx.globalAlpha = 1; ctx.strokeStyle = draft ? th.ink : '#221a0f'; ctx.lineWidth = draft ? 1.3 : 1; ctx.stroke();
    ctx.restore();
  }
  for (const s of scene.shafts) {
    const r = Math.min(s.r, ...scene.gears.filter((g) => g.shaftId === s.id).map((g) => g.rBore)) * lay.k;
    ctx.save(); ctx.translate(lay.ox + s.cx * lay.k, lay.oy); ctx.rotate(-shaftAngle(scene, s.speed, t, rate));
    ctx.beginPath(); ctx.arc(0, 0, r, 0, 2 * Math.PI); ctx.fillStyle = draft ? th.paper : '#aeb9c4'; ctx.fill();
    ctx.strokeStyle = draft ? th.ink : '#14181c'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(r, 0); ctx.stroke();
    ctx.restore();
  }
}

/** Record the turning train as a WebM video. Resolves with the file once `seconds` have been captured. */
export function recordEndView(scene: EndScene, opts: { seconds: number; rate: number; theme: DrawingThemeId; width?: number; height?: number }): Promise<Blob> {
  const W = opts.width ?? 1280, H = opts.height ?? 720;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));
  if (!type) return Promise.reject(new Error('This device cannot record video.'));
  return new Promise((resolve, reject) => {
    const rec = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 6e6 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    rec.onerror = () => reject(new Error('Recording failed.'));
    const start = performance.now();
    const frame = (now: number) => {
      const t = (now - start) / 1000;
      paintEndView(ctx, scene, W, H, t, opts.rate, opts.theme);
      if (t < opts.seconds) requestAnimationFrame(frame); else rec.stop();
    };
    paintEndView(ctx, scene, W, H, 0, opts.rate, opts.theme);
    rec.start();
    requestAnimationFrame(frame);
  });
}
