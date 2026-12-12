/**
 * Solve K u = f for a banded matrix by Gaussian elimination without pivoting
 * (K is symmetric positive definite once the beam is properly supported).
 * K[i] holds row i's entries for columns i-bw .. i+bw at indices 0 .. 2*bw.
 * Throws if a pivot is not positive; callers check for mechanisms before calling.
 */
export function solveBanded(K: Float64Array[], f: Float64Array, bw: number): Float64Array {
  const n = f.length;
  const A = K.map((row) => Float64Array.from(row));
  const b = Float64Array.from(f);

  for (let i = 0; i < n; i++) {
    const pivot = A[i][bw];
    if (!(pivot > 0) || !Number.isFinite(pivot)) throw new Error('The stiffness matrix is singular');
    const last = Math.min(n - 1, i + bw);
    for (let r = i + 1; r <= last; r++) {
      const factor = A[r][i - r + bw] / pivot;
      if (factor === 0) continue;
      for (let c = i; c <= last; c++) A[r][c - r + bw] -= factor * A[i][c - i + bw];
      b[r] -= factor * b[i];
    }
  }
  const u = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    const last = Math.min(n - 1, i + bw);
    for (let c = i + 1; c <= last; c++) s -= A[i][c - i + bw] * u[c];
    u[i] = s / A[i][bw];
  }
  return u;
}
