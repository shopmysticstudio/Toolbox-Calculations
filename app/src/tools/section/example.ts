// The worked example's model, made here rather than shipped as a file: an arm that tapers
// along its length, hollow, with a web down the middle.
import { ShapeUtils, Vector2 } from 'three';
import { packParts } from './engine';
import { EXAMPLE_LENGTH, exampleOutlines } from './model';

export function exampleModel(): Uint8Array {
  const near = exampleOutlines(0), far = exampleOutlines(EXAMPLE_LENGTH);
  const positions: number[] = [], triangles: number[] = [];
  const start: number[] = [];
  near.forEach((ring, r) => {
    start.push(positions.length / 3);
    ring.forEach(([y, z], k) => positions.push(0, y, z, EXAMPLE_LENGTH, far[r][k][0], far[r][k][1]));
  });
  // walls: the outside faces out, the cells face into themselves
  near.forEach((ring, r) => {
    for (let k = 0; k < ring.length; k++) {
      const a = start[r] + 2 * k, b = start[r] + 2 * ((k + 1) % ring.length);
      if (r === 0) triangles.push(a, b, b + 1, a, b + 1, a + 1); else triangles.push(a, b + 1, b, a, a + 1, b + 1);
    }
  });
  // ends: the outline with its two cells cut out
  const cap = (rings: [number, number][][], end: 0 | 1) => {
    const v = (ring: [number, number][]) => ring.map(([y, z]) => new Vector2(y, z));
    const faces = ShapeUtils.triangulateShape(v(rings[0]), rings.slice(1).map((h) => v(h).reverse()));
    // the triangulator numbers the outline's points first, then each hole's (which were reversed for it)
    const index: number[] = [];
    rings.forEach((ring, r) => ring.forEach((_, k) => index.push(start[r] + 2 * (r === 0 ? k : ring.length - 1 - k) + end)));
    for (const [a, b, c] of faces) { if (end === 0) triangles.push(index[a], index[c], index[b]); else triangles.push(index[a], index[b], index[c]); }
  };
  cap(near, 0);
  cap(far, 1);
  return packParts([{ name: 'Arm', positions, triangles }]);
}
