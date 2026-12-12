// Airfoil coordinate files (.dat) and plain lists of x, y points.
import type { Pt } from '../sections';
import { cleanRing, ringArea, ringBox } from './geometry';

export interface PointFile {
  name: string;
  /** Closed outline, last point not repeated */
  points: Pt[];
  /** Reads as an airfoil: starts and ends at the tail, with the chord along x */
  airfoil: boolean;
}

const pair = (line: string): Pt | null => {
  const parts = line.trim().split(/[\s,;]+/).filter(Boolean);
  if (parts.length < 2 || parts.length > 3) return null;
  const x = Number(parts[0]), y = Number(parts[1]);
  return Number.isFinite(x) && Number.isFinite(y) && /\d/.test(parts[0]) && /\d/.test(parts[1]) ? [x, y] : null;
};

/** A line of column headings such as "x,y" or "X (mm); Y (mm)", which is not a name for the shape. */
function columnHeads(line: string): boolean {
  const cells = line.split(/[,;\t]/.test(line) ? /[,;\t]/ : /\s+/).map((c) => c.replace(/["']/g, '').trim()).filter(Boolean);
  return cells.length >= 2 && cells.length <= 3 && cells.every((c) => /^[xyz](\b|_)/i.test(c));
}

/**
 * Read an outline from text: an airfoil file in Selig order (tail, upper surface, nose, lower
 * surface, tail) or Lednicer order (point counts, then upper and lower surfaces each from the
 * nose), or any list of x, y pairs separated by spaces, tabs, commas or semicolons.
 */
export function parsePointFile(text: string, fallbackName = 'Imported outline'): PointFile {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  let name = '';
  const blocks: Pt[][] = [[]];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { if (blocks[blocks.length - 1].length) blocks.push([]); continue; }
    if (line.startsWith('#') || line.startsWith('%')) continue;
    const p = pair(line);
    if (p) blocks[blocks.length - 1].push(p);
    else if (!name && blocks.every((b) => !b.length) && !columnHeads(line)) name = line.replace(/^["']|["']$/g, '').slice(0, 60);
  }
  let groups = blocks.filter((b) => b.length);
  let points: Pt[];
  const first = groups[0]?.[0];
  // Lednicer files open with the number of points on each surface
  if (first && groups[0].length === 1 && first[0] > 2 && first[1] > 2 && Number.isInteger(first[0]) && Number.isInteger(first[1]) && groups.length >= 3) {
    groups = groups.slice(1);
    points = [...groups[0].slice().reverse(), ...groups[1].slice(1)];
  } else if (first && first[0] > 2 && first[1] > 2 && Number.isInteger(first[0]) && Number.isInteger(first[1]) && groups[0].length === first[0] + first[1] + 1) {
    const all = groups[0].slice(1);
    points = [...all.slice(0, first[0]).reverse(), ...all.slice(first[0] + 1)];
  } else {
    points = groups.flat();
  }
  const ring = cleanRing(points);
  if (ring.length < 3) throw new Error('No outline found: the file needs at least three lines of x and y values.');
  const box = ringBox(ring);
  if (!(Math.abs(ringArea(ring)) > 1e-9 * box.w * box.h)) throw new Error('The points in the file lie on one line.');
  // an airfoil file starts and ends at the tail (largest x) and is much longer than it is deep
  const start = points[0], end = points[points.length - 1];
  const airfoil = box.h < 0.5 * box.w && start[0] > box.x1 - 0.02 * box.w && end[0] > box.x1 - 0.05 * box.w;
  return { name: name || fallbackName, points: ring, airfoil };
}
