import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { drawingCss } from '../drawing/theme';
import font500 from '@fontsource/barlow-semi-condensed/files/barlow-semi-condensed-latin-500-normal.woff2?inline';
import font600 from '@fontsource/barlow-semi-condensed/files/barlow-semi-condensed-latin-600-normal.woff2?inline';

export const SHEET = { W: 1123, H: 794, margin: 22, titleH: 50 }; // A4 landscape at 96 dpi
export const sheetArea = () => ({ x: SHEET.margin, y: SHEET.margin, w: SHEET.W - 2 * SHEET.margin, h: SHEET.H - 2 * SHEET.margin - SHEET.titleH });

export interface TitleCell { k: string; v: string; flex?: number }

/**
 * Wrap drawing content in a drafting sheet: paper, border, grid and a title block.
 * Returns a standalone SVG string with fonts embedded, ready to save or rasterise.
 */
export function draftingSheet(content: ReactNode, cells: TitleCell[]): string {
  const { W, H, margin: m, titleH } = SHEET;
  const a = sheetArea();
  const total = cells.reduce((s, c) => s + (c.flex ?? 1), 0);
  let cx = m;
  const tbY = H - m - titleH;
  const css = `@font-face{font-family:"Barlow Semi Condensed";font-weight:500;src:url(${font500}) format("woff2");}
@font-face{font-family:"Barlow Semi Condensed";font-weight:600;src:url(${font600}) format("woff2");}
.drawing.t-drafting text{font-weight:500;}
${drawingCss('drafting')}`;
  const grid: ReactNode[] = [];
  for (let x = m + 20; x < W - m; x += 20) grid.push(<line key={`v${x}`} className="d-gridline" x1={x} y1={m} x2={x} y2={tbY} />);
  for (let y = m + 20; y < tbY; y += 20) grid.push(<line key={`h${y}`} className="d-gridline" x1={m} y1={y} x2={W - m} y2={y} />);

  return '<?xml version="1.0" encoding="UTF-8"?>\n' + renderToStaticMarkup(
    <svg xmlns="http://www.w3.org/2000/svg" className="drawing t-drafting" width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
      <style dangerouslySetInnerHTML={{ __html: css }} />
      <rect className="d-sheet" width={W} height={H} />
      {grid}
      <svg x={a.x} y={a.y} width={a.w} height={a.h} viewBox={`0 0 ${a.w} ${a.h}`}>{content}</svg>
      <rect className="d-frame" x={m} y={m} width={W - 2 * m} height={H - 2 * m} />
      <g className="d-tb">
        <rect className="d-sheet" x={m} y={tbY} width={W - 2 * m} height={titleH} />
        <line x1={m} y1={tbY} x2={W - m} y2={tbY} style={{ strokeWidth: 1.5 }} />
        {cells.map((c, i) => {
          const w = ((W - 2 * m) * (c.flex ?? 1)) / total, x = cx;
          cx += w;
          return <g key={i}>{i > 0 && <line x1={x} y1={tbY} x2={x} y2={H - m} />}<text className="k" x={x + 9} y={tbY + 15}>{c.k}</text><text className="v" x={x + 9} y={tbY + 36}>{c.v}</text></g>;
        })}
      </g>
    </svg>,
  );
}
