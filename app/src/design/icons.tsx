import type { ReactNode } from 'react';

const cog = (cx: number, cy: number, z: number, r: number, m: number): string => {
  const rt = r + m, rr = r - 1.25 * m, p = (2 * Math.PI) / z;
  let d = '';
  for (let i = 0; i < z; i++) {
    const a = i * p;
    ([[-0.5, rr], [-0.3, rr], [-0.13, rt], [0.13, rt], [0.3, rr], [0.5, rr]] as const).forEach(([k, rad], j) => {
      const t = a + k * p;
      d += `${i === 0 && j === 0 ? 'M' : 'L'}${(cx + rad * Math.cos(t)).toFixed(2)} ${(cy + rad * Math.sin(t)).toFixed(2)} `;
    });
  }
  return d + 'Z';
};
const COG = cog(10, 10, 9, 6.975, 1.55);

const PATHS: Record<string, ReactNode> = {
  select: <path d="M5 3l9 7-4.2.8L8 15z" />,
  shaft: <><path d="M2 8h4V6h6v2h6v4h-6v2H6v-2H2z" /><path d="M1 10h18" strokeDasharray="2 1.5" strokeWidth=".8" /></>,
  gear: <><path d={COG} /><circle cx="10" cy="10" r="2.2" /></>,
  helical: <><path d={COG} /><path d="M7.5 7.5l5 5M7.5 10.5l2 2M10.5 7.5l2 2" strokeWidth="1" /></>,
  ball: <><circle cx="10" cy="10" r="7.5" /><circle cx="10" cy="10" r="3" /><circle cx="10" cy="4.8" r="1.2" /><circle cx="10" cy="15.2" r="1.2" /><circle cx="4.8" cy="10" r="1.2" /><circle cx="15.2" cy="10" r="1.2" /></>,
  roller: <><circle cx="10" cy="10" r="7.5" /><circle cx="10" cy="10" r="3" /><rect x="8.8" y="3.6" width="2.4" height="2.6" /><rect x="8.8" y="13.8" width="2.4" height="2.6" /><rect x="3.6" y="8.8" width="2.6" height="2.4" /><rect x="13.8" y="8.8" width="2.6" height="2.4" /></>,
  thrust: <><path d="M3 5h14M3 15h14" /><circle cx="6" cy="10" r="2.2" /><circle cx="14" cy="10" r="2.2" /><path d="M10 2v16" strokeDasharray="2 1.5" strokeWidth=".8" /></>,
  dim: <path d="M3 5v10M17 5v10M3 10h14M6 8l-3 2 3 2M14 8l3 2-3 2" />,
  play: <path d="M6 4l10 6-10 6z" />,
  pause: <path d="M6 4v12M14 4v12" />,
  check: <path d="M4 10.5l4 4 8-9" />,
  export: <path d="M10 13V3M6 7l4-4 4 4M4 12v5h12v-5" />,
  beam: <path d="M2 8h16v3H2zM4 11l-2 4h4zM16 11l-2 4h4zM10 2v5M8 5l2 2 2-2" />,
  rod: <path d="M4 16L16 4M3 13l4 4M13 3l4 4" />,
  flow: <path d="M2 7h7v6h9M2 11h3v6h13" />,
  section: <path d="M4 3h12v3h-4.5v8H16v3H4v-3h4.5V6H4z" />,
  pin: <path d="M10 5l-6 10h12z" />,
  rollerSupport: <><path d="M10 4l-5 8h10z" /><circle cx="7" cy="15" r="1.6" /><circle cx="13" cy="15" r="1.6" /></>,
  fixed: <path d="M5 3v14M5 10h12M5 5l-3 3M5 9l-3 3M5 13l-3 3" />,
  spring: <path d="M10 2v3l-4 1.5 8 2.5-8 2.5 8 2.5-4 1.5v2.5M5 18h10" />,
  load: <path d="M10 2v13M6 11l4 4 4-4" />,
  udl: <path d="M3 4h14M4 4v10M10 4v10M16 4v10M2.5 12l1.5 2 1.5-2M8.5 12l1.5 2 1.5-2M14.5 12l1.5 2 1.5-2" />,
  moment: <><path d="M15 13a6 6 0 1 1 1-5" /><path d="M13 7.5l3 .7.6-3" /></>,
  undo: <path d="M7 5L3 9l4 4M3 9h9a4 4 0 0 1 0 8h-2" />,
  redo: <path d="M13 5l4 4-4 4M17 9H8a4 4 0 0 0 0 8h2" />,
  cube: <><path d="M10 2l7 4v8l-7 4-7-4V6z" /><path d="M3 6l7 4 7-4M10 10v8" /></>,
  trash: <path d="M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11" />,
  report: <path d="M5 2h7l4 4v12H5zM12 2v4h4M8 10h5M8 13h5" />,
  image: <><rect x="3" y="4" width="14" height="12" /><path d="M3 13l4-4 4 4 2-2 4 4" /><circle cx="13" cy="8" r="1.2" /></>,
  column: <path d="M10 6v11M6 17h8M10 2v4M8 4l2 2 2-2" />,
  torque: <><path d="M4 10a6 6 0 1 1 6 6" /><path d="M10 13v6l-3-3" /></>,
  folder: <path d="M2 5h6l2 2h8v9H2z" />,
  folderOpen: <path d="M2 16V5h6l2 2h7v3M2 16l2.5-6H19l-2.5 6z" />,
  pipes: <path d="M2 6h6v8h10M8 10h4" />,
  pipe: <path d="M2 8h16M2 12h16M5 8v4M15 8v4" />,
  junction: <><circle cx="10" cy="10" r="2.4" /><path d="M2 10h5.6M12.4 10H18M10 12.4V18" /></>,
  tank: <><path d="M4 3v14h12V3" /><path d="M4 8h12" /><path d="M7 11h6M8 14h4" strokeWidth="1" /></>,
  boundary: <><path d="M10 3l7 7-7 7-7-7z" /><path d="M10 7v6M7.5 10.5L10 13l2.5-2.5" strokeWidth="1.1" /></>,
  pump: <><circle cx="10" cy="10" r="7" /><path d="M7 5.5L15 10l-8 4.5z" /></>,
  valve: <><path d="M3 5l7 5-7 5zM17 5l-7 5 7 5z" /><path d="M10 10V4M7.5 4h5" /></>,
  flip: <path d="M4 7h12l-3-3M16 13H4l3 3" />,
  fit: <path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" />,
  circle: <circle cx="10" cy="10" r="6.5" />,
  rect: <rect x="3.5" y="5.5" width="13" height="9" />,
  airfoil: <path d="M2 11c2.2-4.2 7.5-5.4 16-1.2-8.6 1.8-13.6 2.6-16 1.2z" />,
  outline: <><path d="M4.5 13.5l2-8 6-1.5 4 6.5-4.5 5z" /><path d="M4.5 13.5h.01M6.5 5.5h.01M12.5 4h.01M16.5 10.5h.01M12 15.5h.01" strokeWidth="2.6" /></>,
  import: <path d="M10 3v9M6 8l4 4 4-4M4 14v3h12v-3" />,
  eye: <><path d="M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5z" /><circle cx="10" cy="10" r="2.3" /></>,
  eyeOff: <><path d="M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5z" opacity=".45" /><path d="M4.5 15.5l11-11" /></>,
  turn: <path d="M15.5 10a5.5 5.5 0 1 1-2-4.2M14 2.4V6h-3.6" />,
  middle: <><path d="M3 5v10M17 5v10" /><path d="M10 3v14" strokeDasharray="2.5 1.6" /><path d="M6 10h8M7.6 8.6L6 10l1.6 1.4M12.4 8.6L14 10l-1.6 1.4" strokeWidth="1" /></>,
};

export function Icon({ name }: { name: keyof typeof PATHS | string }) {
  return (
    <svg className="ico" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
