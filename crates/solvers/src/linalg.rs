//! Small sparse symmetric positive-definite solver: reverse Cuthill–McKee ordering to keep the
//! band narrow, then Cholesky factorisation in skyline (variable band) storage.

/// Order `n` vertices so that connected ones get nearby numbers. Returns `pos[old] = new`.
pub fn rcm_order(adj: &[Vec<usize>]) -> Vec<usize> {
    let n = adj.len();
    let mut visited = vec![false; n];
    let mut order: Vec<usize> = Vec::with_capacity(n);
    let mut by_degree: Vec<usize> = (0..n).collect();
    by_degree.sort_by_key(|&v| adj[v].len());
    for &start in &by_degree {
        if visited[start] {
            continue;
        }
        visited[start] = true;
        let mut head = order.len();
        order.push(start);
        while head < order.len() {
            let v = order[head];
            head += 1;
            let mut next: Vec<usize> = adj[v].iter().copied().filter(|&w| !visited[w]).collect();
            next.sort_by_key(|&w| adj[w].len());
            for w in next {
                if !visited[w] {
                    visited[w] = true;
                    order.push(w);
                }
            }
        }
    }
    let mut pos = vec![0; n];
    for (i, &old) in order.iter().rev().enumerate() {
        pos[old] = i;
    }
    pos
}

/// Lower triangle of a symmetric matrix; row `i` holds columns `first[i]..=i`.
pub struct Skyline {
    n: usize,
    first: Vec<usize>,
    ptr: Vec<usize>,
    val: Vec<f64>,
}

impl Skyline {
    /// `pairs` lists every off-diagonal position that will receive a value.
    pub fn new(n: usize, pairs: &[(usize, usize)]) -> Self {
        let mut first: Vec<usize> = (0..n).collect();
        for &(a, b) in pairs {
            let (r, c) = if a >= b { (a, b) } else { (b, a) };
            if c < first[r] {
                first[r] = c;
            }
        }
        let mut ptr = Vec::with_capacity(n + 1);
        let mut total = 0;
        for i in 0..n {
            ptr.push(total);
            total += i - first[i] + 1;
        }
        ptr.push(total);
        Skyline { n, first, ptr, val: vec![0.0; total] }
    }

    #[inline]
    fn at(&self, r: usize, c: usize) -> usize {
        self.ptr[r] + (c - self.first[r])
    }

    pub fn clear(&mut self) {
        self.val.iter_mut().for_each(|v| *v = 0.0);
    }

    pub fn add(&mut self, i: usize, j: usize, v: f64) {
        let (r, c) = if i >= j { (i, j) } else { (j, i) };
        let k = self.at(r, c);
        self.val[k] += v;
    }

    /// Cholesky factorisation in place. `Err(row)` if the matrix is not positive definite.
    pub fn factor(&mut self) -> Result<(), usize> {
        for i in 0..self.n {
            let fi = self.first[i];
            for j in fi..=i {
                let k0 = fi.max(self.first[j]);
                let (ri, rj) = (self.ptr[i] - fi, self.ptr[j] - self.first[j]);
                let mut s = self.val[ri + j];
                for k in k0..j {
                    s -= self.val[ri + k] * self.val[rj + k];
                }
                if j < i {
                    self.val[ri + j] = s / self.val[rj + j];
                } else {
                    if !(s > 0.0) {
                        return Err(i);
                    }
                    self.val[ri + i] = s.sqrt();
                }
            }
        }
        Ok(())
    }

    /// Solve with the factorised matrix; `b` is replaced by the solution.
    pub fn solve(&self, b: &mut [f64]) {
        for i in 0..self.n {
            let fi = self.first[i];
            let ri = self.ptr[i] - fi;
            let mut s = b[i];
            for k in fi..i {
                s -= self.val[ri + k] * b[k];
            }
            b[i] = s / self.val[ri + i];
        }
        for i in (0..self.n).rev() {
            let fi = self.first[i];
            let ri = self.ptr[i] - fi;
            b[i] /= self.val[ri + i];
            let x = b[i];
            for k in fi..i {
                b[k] -= self.val[ri + k] * x;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solves_a_small_system() {
        // [4 1 0; 1 3 1; 0 1 2] x = [1 2 3]
        let mut m = Skyline::new(3, &[(0, 1), (1, 2)]);
        m.add(0, 0, 4.0);
        m.add(1, 1, 3.0);
        m.add(2, 2, 2.0);
        m.add(0, 1, 1.0);
        m.add(2, 1, 1.0);
        m.factor().unwrap();
        let mut b = [1.0, 2.0, 3.0];
        m.solve(&mut b);
        let x = b;
        assert!((4.0 * x[0] + x[1] - 1.0).abs() < 1e-12);
        assert!((x[0] + 3.0 * x[1] + x[2] - 2.0).abs() < 1e-12);
        assert!((x[1] + 2.0 * x[2] - 3.0).abs() < 1e-12);
    }

    #[test]
    fn ordering_is_a_permutation_and_narrows_the_band() {
        // a path 0-5-1-4-2-3 numbered badly
        let edges = [(0, 5), (5, 1), (1, 4), (4, 2), (2, 3)];
        let mut adj = vec![Vec::new(); 6];
        for &(a, b) in &edges {
            adj[a].push(b);
            adj[b].push(a);
        }
        let pos = rcm_order(&adj);
        let mut seen = pos.clone();
        seen.sort();
        assert_eq!(seen, vec![0, 1, 2, 3, 4, 5]);
        let band = edges.iter().map(|&(a, b)| pos[a].abs_diff(pos[b])).max().unwrap();
        assert_eq!(band, 1);
    }

    #[test]
    fn rejects_a_singular_matrix() {
        let mut m = Skyline::new(2, &[(0, 1)]);
        m.add(0, 0, 1.0);
        m.add(1, 1, 1.0);
        m.add(0, 1, -1.0);
        assert!(m.factor().is_err());
    }
}
