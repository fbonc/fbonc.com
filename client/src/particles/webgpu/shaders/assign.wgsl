// One assign: gather a troupe's members with their curve keys, radix-sort them by key, then hand the member at
// rank i the target at rank i. The targets arrive already sorted by the same key, from the CPU.

struct Job {
  round: u32,          // ROUND_*: which step this dispatch belongs to
  troupe: u32,
  n: u32,              // members, as the CPU counts them; also the number of targets
  hw: u32,
  shift: u32,          // the sort pass's digit, as a bit shift
  source: u32,         // the sort pass reads pairsA (0) or pairsB (1)
  curve: u32,          // CURVE_HILBERT or CURVE_MORTON
  targetBase: u32,     // where this job's targets start in `assigned`
  view: vec2f,         // viewport size, CSS px
}

const ROUND_GATHER: u32 = 0u;
const ROUND_SORT: u32 = 1u;

const CURVE_HILBERT: u32 = 0u;
const CURVE_MORTON: u32 = 1u;

// Keys use 12 bits per axis over the view and its offscreen band: 24-bit keys, sorted 4 bits a pass.
const KEY_BITS_PER_AXIS: u32 = 12u;
const DIGITS: u32 = 16u;

@group(0) @binding(0) var<uniform> job: Job;
@group(0) @binding(1) var<storage, read_write> ctrl: array<Ctrl>;
@group(0) @binding(2) var<storage, read> motion: array<Motion>;
// Gathering: each slot's rank among the members. Sorting: the digit counts per block, then their offsets.
@group(0) @binding(3) var<storage, read_write> prefix: array<u32>;
@group(0) @binding(4) var<storage, read_write> blocks: array<u32>;
@group(0) @binding(5) var<storage, read_write> pairsA: array<vec2u>;   // (key, slot + 1); zeroed pairs are empty
@group(0) @binding(6) var<storage, read_write> pairsB: array<vec2u>;
@group(0) @binding(7) var<storage, read> assigned: array<Target>;      // sorted by key
@group(0) @binding(8) var<storage, read_write> targets: array<Target>;

fn is_member(i: u32) -> bool {
  if (i >= job.hw) {
    return false;
  }

  let flags = flags_of(ctrl[i]);

  return (flags & F_ALIVE) != 0u && (flags & F_LEAVING) == 0u && troupe_of(ctrl[i]) == job.troupe;
}

fn sort_blocks() -> u32 {
  return (job.n + BLOCK - 1u) / BLOCK;
}

// Sorting scans the digit counts, laid out digit-major: all blocks' counts of digit 0, then of digit 1, …
fn scan_value(i: u32) -> u32 {
  if (job.round == ROUND_GATHER) {
    return select(0u, 1u, is_member(i));
  }

  return prefix[i];
}

fn scan_count() -> u32 {
  if (job.round == ROUND_GATHER) {
    return job.hw;
  }

  return DIGITS * sort_blocks();
}

// ----- Curve keys -----

fn hilbert_key(x: u32, y: u32) -> u32 {
  var rx: u32;
  var ry: u32;
  var d = 0u;
  var px = x;
  var py = y;
  let n = 1u << KEY_BITS_PER_AXIS;

  for (var s = n >> 1u; s > 0u; s >>= 1u) {
    rx = select(0u, 1u, (px & s) > 0u);
    ry = select(0u, 1u, (py & s) > 0u);
    d += s * s * ((3u * rx) ^ ry);

    if (ry == 0u) {
      if (rx == 1u) {
        px = n - 1u - px;
        py = n - 1u - py;
      }
      let t = px;
      px = py;
      py = t;
    }
  }

  return d;
}

fn spread_bits(v: u32) -> u32 {
  var x = v & 0xfffu;
  x = (x | (x << 8u)) & 0x00ff00ffu;
  x = (x | (x << 4u)) & 0x0f0f0f0fu;
  x = (x | (x << 2u)) & 0x33333333u;
  x = (x | (x << 1u)) & 0x55555555u;

  return x;
}

// Must match curveKey in engine/sampling.ts.
fn curve_key(pos: vec2f) -> u32 {
  let band = offscreen_band(job.view);
  let span = job.view + 2.0 * band;
  let maxCell = f32((1u << KEY_BITS_PER_AXIS) - 1u);
  let q = vec2u(clamp((pos + band) / span, vec2f(0.0), vec2f(1.0)) * maxCell);

  if (job.curve == CURVE_MORTON) {
    return spread_bits(q.x) | (spread_bits(q.y) << 1u);
  }

  return hilbert_key(q.x, q.y);
}

// ----- Rounds -----

// After scan_local and scan_blocks over the members: each member writes its key at its rank.
@compute @workgroup_size(256)
fn gather(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (!is_member(i)) {
    return;
  }

  let rank = block_scan_result(i);
  if (rank < job.n) {
    pairsA[rank] = vec2u(curve_key(motion[i].pos), i + 1u);
  }
}

fn sort_source(k: u32) -> vec2u {
  if (job.source == 0u) {
    return pairsA[k];
  }

  return pairsB[k];
}

fn digit_of(k: u32) -> u32 {
  if (k >= job.n) {
    return DIGITS;
  }

  return (sort_source(k).x >> job.shift) & (DIGITS - 1u);
}

var<workgroup> digitCounts: array<atomic<u32>, 16>;

// Counts each digit within this block of 256 pairs.
@compute @workgroup_size(256)
fn count_digits(
  @builtin(global_invocation_id) gid: vec3u,
  @builtin(local_invocation_index) li: u32,
  @builtin(workgroup_id) wid: vec3u,
) {
  let d = digit_of(gid.x);
  if (d < DIGITS) {
    atomicAdd(&digitCounts[d], 1u);
  }

  workgroupBarrier();

  if (li < DIGITS) {
    prefix[li * sort_blocks() + wid.x] = atomicLoad(&digitCounts[li]);
  }
}

// Moves each pair to its place: the offset of its digit in its block, plus how many pairs before it in the block
// share its digit, so equal digits keep their order and the sort is stable.
@compute @workgroup_size(256)
fn scatter(
  @builtin(global_invocation_id) gid: vec3u,
  @builtin(local_invocation_index) li: u32,
  @builtin(workgroup_id) wid: vec3u,
) {
  let k = gid.x;
  let d = digit_of(k);

  // Eight scans, each counting two digits packed in the low and high 16 bits.
  var rank = 0u;
  for (var p = 0u; p < DIGITS / 2u; p++) {
    let mine = d < DIGITS && d / 2u == p;
    let shift = 16u * (d & 1u);
    let before = scan_exclusive(li, select(0u, 1u << shift, mine));
    if (mine) {
      rank = (before >> shift) & 0xffffu;
    }
  }

  if (d >= DIGITS) {
    return;
  }

  let at = block_scan_result(d * sort_blocks() + wid.x) + rank;
  if (job.source == 0u) {
    pairsB[at] = pairsA[k];
  } else {
    pairsA[at] = pairsB[k];
  }
}

// The member at rank k gets the target at rank k.
@compute @workgroup_size(256)
fn match_targets(@builtin(global_invocation_id) gid: vec3u) {
  let k = gid.x;
  if (k >= job.n) {
    return;
  }

  let pair = sort_source(k);
  if (pair.y == 0u) {
    return;
  }

  let slot = pair.y - 1u;
  var t = assigned[job.targetBase + k];
  t.local.w = -1.0;
  targets[slot] = t;

  let control = ctrl[slot];
  let flags = (flags_of(control) | F_HAS_TARGET) & ~F_ARRIVED;
  ctrl[slot] = Ctrl(control.switchTime, pack_troupe_flags(troupe_of(control), flags));
}
