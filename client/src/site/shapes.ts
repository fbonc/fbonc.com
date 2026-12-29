/** Procedural 3D point sets for the projects, about −1 to 1 on each axis. */
export type ShapeName = 'network' | 'helix' | 'knot' | 'galaxy' | 'sphere';

type Rand = () => number;

function random(seed: number): Rand {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** A normal sample, by Box–Muller. */
function gauss(rand: Rand): number {
  return Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
}

type Emit = (x: number, y: number, z: number) => void;

/** Layers of nodes with edges between neighbouring layers, as dots along each edge. */
function network(n: number, rand: Rand, emit: Emit): void {
  const layers = [4, 7, 9, 7, 3];
  const nodes = layers.map((count, l) => Array.from({ length: count }, (_, k) => {
    const x = -0.95 + (1.9 * l) / (layers.length - 1);
    const y = count === 1 ? 0 : -0.8 + (1.6 * k) / (count - 1);
    return [x, y * (0.55 + 0.45 * Math.sin((Math.PI * (l + 0.5)) / layers.length)), (rand() - 0.5) * 0.5];
  }));

  const edges: [number[], number[]][] = [];
  for (let l = 0; l + 1 < nodes.length; l++) {
    for (const a of nodes[l]) for (const b of nodes[l + 1]) edges.push([a, b]);
  }

  const nodeShare = Math.floor(n * 0.45);
  const all = nodes.flat();
  for (let i = 0; i < nodeShare; i++) {
    const [x, y, z] = all[i % all.length];
    const r = 0.05 * Math.cbrt(rand());
    const u = rand() * 2 - 1;
    const t = rand() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    emit(x + r * s * Math.cos(t), y + r * s * Math.sin(t), z + r * u);
  }

  for (let i = nodeShare; i < n; i++) {
    const [a, b] = edges[Math.floor(rand() * edges.length)];
    const t = rand();
    emit(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
  }
}

/** Two strands and the rungs between them. */
function helix(n: number, rand: Rand, emit: Emit): void {
  const turns = 2.6;
  for (let i = 0; i < n; i++) {
    const t = rand();
    const a = t * turns * Math.PI * 2;
    const y = -1 + 2 * t;

    if (rand() < 0.72) {
      const strand = rand() < 0.5 ? 0 : Math.PI;
      const jitter = 0.045;
      emit(0.42 * Math.cos(a + strand) + gauss(rand) * jitter, y + gauss(rand) * jitter, 0.42 * Math.sin(a + strand) + gauss(rand) * jitter);
    } else {
      const rung = Math.round(t * 34) / 34;
      const ra = rung * turns * Math.PI * 2;
      const s = rand() * 2 - 1;
      emit(0.42 * s * Math.cos(ra), -1 + 2 * rung + gauss(rand) * 0.01, 0.42 * s * Math.sin(ra));
    }
  }
}

/** A (2, 3) torus knot as a tube. */
function knot(n: number, rand: Rand, emit: Emit): void {
  const at = (t: number) => {
    const r = 0.55 + 0.25 * Math.cos(3 * t);
    return [r * Math.cos(2 * t), r * Math.sin(2 * t), 0.3 * Math.sin(3 * t)];
  };

  for (let i = 0; i < n; i++) {
    const t = rand() * Math.PI * 2;
    const p = at(t);
    const q = at(t + 0.001);
    const tangent = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const len = Math.hypot(...tangent);
    const T = tangent.map((v) => v / len);

    // Any vector across the tangent, then a second one across both.
    const N = [T[1], -T[0], 0];
    const nl = Math.hypot(...N) || 1;
    const N1 = N.map((v) => v / nl);
    const B = [T[1] * N1[2] - T[2] * N1[1], T[2] * N1[0] - T[0] * N1[2], T[0] * N1[1] - T[1] * N1[0]];

    const a = rand() * Math.PI * 2;
    const r = 0.11 * (0.85 + 0.15 * rand());
    emit(
      p[0] + r * (Math.cos(a) * N1[0] + Math.sin(a) * B[0]),
      p[1] + r * (Math.cos(a) * N1[1] + Math.sin(a) * B[1]),
      p[2] + r * (Math.cos(a) * N1[2] + Math.sin(a) * B[2]),
    );
  }
}

/** Logarithmic arms around a bright core, seen tilted. */
function galaxy(n: number, rand: Rand, emit: Emit): void {
  const arms = 3;
  for (let i = 0; i < n; i++) {
    if (rand() < 0.18) {
      const r = Math.abs(gauss(rand)) * 0.12;
      const a = rand() * Math.PI * 2;
      emit(r * Math.cos(a), gauss(rand) * 0.05, r * Math.sin(a));
      continue;
    }

    const r = 0.1 + Math.pow(rand(), 0.8) * 0.9;
    const arm = Math.floor(rand() * arms);
    const a = Math.log(r / 0.1) * 2.2 + (arm * Math.PI * 2) / arms + gauss(rand) * 0.22 * (1.1 - r);
    const spread = 0.04 + 0.05 * r;
    emit(r * Math.cos(a) + gauss(rand) * spread, gauss(rand) * 0.04 * (1.2 - r), r * Math.sin(a) + gauss(rand) * spread);
  }
}

/** A globe: an even scatter over the sphere, with denser lines of latitude and longitude. */
function sphere(n: number, rand: Rand, emit: Emit): void {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const scatter = Math.floor(n * 0.55);

  for (let i = 0; i < scatter; i++) {
    const y = 1 - (2 * (i + 0.5)) / scatter;
    const r = Math.sqrt(1 - y * y);
    const a = golden * i;
    emit(0.85 * r * Math.cos(a), 0.85 * y, 0.85 * r * Math.sin(a));
  }

  for (let i = scatter; i < n; i++) {
    const t = rand() * Math.PI * 2;
    if (rand() < 0.5) {
      const lat = ((Math.floor(rand() * 7) + 1) / 8) * Math.PI - Math.PI / 2;
      emit(0.85 * Math.cos(lat) * Math.cos(t), 0.85 * Math.sin(lat), 0.85 * Math.cos(lat) * Math.sin(t));
    } else {
      const lon = (Math.floor(rand() * 9) / 9) * Math.PI;
      emit(0.85 * Math.sin(t) * Math.cos(lon), 0.85 * Math.cos(t), 0.85 * Math.sin(t) * Math.sin(lon));
    }
  }
}

const SHAPES: Record<ShapeName, (n: number, rand: Rand, emit: Emit) => void> = { network, helix, knot, galaxy, sphere };

export function shapePoints(name: ShapeName, n: number, seed = 7): Float32Array {
  const points = new Float32Array(n * 3);
  let k = 0;
  SHAPES[name](n, random(seed), (x, y, z) => {
    points[k++] = x;
    points[k++] = y;
    points[k++] = z;
  });

  return points;
}

/** Each shape's resting tilt, so it reads well before any spin: yaw, pitch, roll. */
export const SHAPE_TILT: Record<ShapeName, [number, number, number]> = {
  network: [0.5, 0.25, 0],
  helix: [0, 0.2, 0.35],
  knot: [0.3, 0.6, 0],
  galaxy: [0, 1.05, 0.2],
  sphere: [0, 0.35, 0.15],
};
