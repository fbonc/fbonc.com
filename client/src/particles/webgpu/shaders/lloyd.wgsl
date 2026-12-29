// One Lloyd step for a relaxing troupe: every target moves to the density-weighted center of the cells nearest it.
// The cells are a grid over the figure's local frame; finding each cell's nearest target is a jump flood.

struct Lloyd {
  troupe: u32,
  hw: u32,
  width: u32,          // grid cells
  height: u32,
  step: u32,           // the jump flood's offset, in cells
  source: u32,         // the flood reads gridA (0) or gridB (1)
  halfSize: vec2f,     // the local frame's half extents
  rate: f32,           // the share of the way to its centroid a target moves this step
  time: f32,           // seconds, for the breathing density
}

// Sums are fixed point, so the accumulation can use integer atomics.
const FIXED: f32 = 65536.0;

// How far the density each target relaxes toward swells and ebbs, as a share of it: the stipple keeps drifting
// toward a slowly moving balance instead of freezing once it's even.
const BREATH: f32 = 0.3;

// Slow, smooth noise over the local frame, in [-1, 1].
fn breath(p: vec2f, t: f32) -> f32 {
  let a = sin(p.x * 7.0 + t * 0.21) * sin(p.y * 6.0 - t * 0.17);
  let b = sin((p.x - p.y) * 11.0 + t * 0.29 + 1.3) * sin((p.x + p.y) * 4.0 - t * 0.13);

  return 0.65 * a + 0.35 * b;
}

@group(0) @binding(0) var<uniform> lloyd: Lloyd;
@group(0) @binding(1) var<storage, read> ctrl: array<Ctrl>;
@group(0) @binding(2) var<storage, read_write> targets: array<Target>;
@group(0) @binding(3) var<storage, read> density: array<f32>;
// The nearest target per cell, as slot + 1; 0 is none yet.
@group(0) @binding(4) var<storage, read_write> gridA: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> gridB: array<atomic<u32>>;
// Per slot: Σρx, Σρy, Σρ.
@group(0) @binding(6) var<storage, read_write> sums: array<atomic<i32>>;

fn is_member(i: u32) -> bool {
  if (i >= lloyd.hw) {
    return false;
  }

  let flags = flags_of(ctrl[i]);

  return (flags & (F_ALIVE | F_HAS_TARGET)) == (F_ALIVE | F_HAS_TARGET) && (flags & F_LEAVING) == 0u
    && troupe_of(ctrl[i]) == lloyd.troupe;
}

fn cell_center(c: vec2u) -> vec2f {
  let size = vec2f(f32(lloyd.width), f32(lloyd.height));

  return -lloyd.halfSize + (vec2f(c) + 0.5) / size * 2.0 * lloyd.halfSize;
}

fn cell_of(local: vec2f) -> vec2i {
  let size = vec2f(f32(lloyd.width), f32(lloyd.height));

  return vec2i(floor((local + lloyd.halfSize) / (2.0 * lloyd.halfSize) * size));
}

fn read_grid(k: u32) -> u32 {
  if (lloyd.source == 0u) {
    return atomicLoad(&gridA[k]);
  }

  return atomicLoad(&gridB[k]);
}

@compute @workgroup_size(256)
fn seed(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (!is_member(i)) {
    return;
  }

  let c = cell_of(targets[i].local.xy);
  if (c.x < 0 || c.y < 0 || c.x >= i32(lloyd.width) || c.y >= i32(lloyd.height)) {
    return;
  }

  atomicMax(&gridA[u32(c.y) * lloyd.width + u32(c.x)], i + 1u);
}

// Each cell looks 8 ways at `step` cells' distance and keeps whichever target is nearest its center.
@compute @workgroup_size(16, 16)
fn flood(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= lloyd.width || gid.y >= lloyd.height) {
    return;
  }

  let here = cell_center(gid.xy);
  var best = 0u;
  var bestDistance = 1e30;
  let step = i32(lloyd.step);

  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let c = vec2i(gid.xy) + vec2i(dx, dy) * step;
      if (c.x < 0 || c.y < 0 || c.x >= i32(lloyd.width) || c.y >= i32(lloyd.height)) {
        continue;
      }

      let seedSlot = read_grid(u32(c.y) * lloyd.width + u32(c.x));
      if (seedSlot == 0u) {
        continue;
      }

      let d = distance(targets[seedSlot - 1u].local.xy, here);
      if (d < bestDistance) {
        bestDistance = d;
        best = seedSlot;
      }
    }
  }

  let k = gid.y * lloyd.width + gid.x;
  if (lloyd.source == 0u) {
    atomicStore(&gridB[k], best);
  } else {
    atomicStore(&gridA[k], best);
  }
}

// Each cell adds its mass and moment to its nearest target.
@compute @workgroup_size(16, 16)
fn accumulate(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= lloyd.width || gid.y >= lloyd.height) {
    return;
  }

  let k = gid.y * lloyd.width + gid.x;
  let owner = read_grid(k);
  if (owner == 0u || density[k] <= 0.0) {
    return;
  }

  let p = cell_center(gid.xy);
  let rho = density[k] * (1.0 + BREATH * breath(p, lloyd.time));
  let slot = owner - 1u;
  atomicAdd(&sums[slot * 3u], i32(rho * p.x * FIXED));
  atomicAdd(&sums[slot * 3u + 1u], i32(rho * p.y * FIXED));
  atomicAdd(&sums[slot * 3u + 2u], i32(rho * FIXED));
}

// Each target moves to its centroid; targets that own no mass stay where they are.
@compute @workgroup_size(256)
fn move_targets(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (!is_member(i)) {
    return;
  }

  let mass = atomicLoad(&sums[i * 3u + 2u]);
  if (mass > 0) {
    let centroid = vec2f(f32(atomicLoad(&sums[i * 3u])), f32(atomicLoad(&sums[i * 3u + 1u]))) / f32(mass);
    // Part of the way each step, by time: the targets glide to an even spacing instead of hopping cell to cell.
    targets[i].local = vec4f(mix(targets[i].local.xy, centroid, lloyd.rate), targets[i].local.z, targets[i].local.w);
  }

  atomicStore(&sums[i * 3u], 0);
  atomicStore(&sums[i * 3u + 1u], 0);
  atomicStore(&sums[i * 3u + 2u], 0);
}
