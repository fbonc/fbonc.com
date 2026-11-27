// Membership ops over the pool, one op per uniform entry (dynamic offset).
//
// Each op is three dispatches: an ordered scan of the selected particles (local, then blocks),
// then `apply`, which acts on particles by their rank among the selection.
//   SPAWN:    selection = dormant particles below the high-water mark; the n lowest activate.
//   TRANSFER: selection = members of `fromTroupe`; n of them, evenly by rank, move to `toTroupe`.

struct Op {
  mode: u32,
  fromTroupe: u32,
  toTroupe: u32,
  n: u32,
  origin: u32,
  hw: u32,
  seed: u32,
  time: f32,
  behavior: u32,
  _p0: u32,
  _p1: u32,
  _p2: u32,
  geo: vec4f,          // rect: x, y, w, h · disc: cx, cy, r, _
}

const MODE_SPAWN: u32 = 0u;
const MODE_TRANSFER: u32 = 1u;

const ORIGIN_RECT: u32 = 0u;
const ORIGIN_DISC: u32 = 1u;

const BLOCK: u32 = 256u;
const MAX_BLOCKS: u32 = 1024u;

@group(0) @binding(0) var<uniform> op: Op;
@group(0) @binding(1) var<storage, read_write> motion: array<Motion>;
@group(0) @binding(2) var<storage, read_write> look: array<Look>;
@group(0) @binding(3) var<storage, read_write> ctrl: array<Ctrl>;
@group(0) @binding(4) var<storage, read_write> prefix: array<u32>;
@group(0) @binding(5) var<storage, read_write> blocks: array<u32>;   // MAX_BLOCKS offsets + total

var<workgroup> sh: array<u32, BLOCK>;

fn selected(i: u32) -> bool {
  if (i >= op.hw) {
    return false;
  }

  let c = ctrl[i];
  let alive = (flags_of(c) & F_ALIVE) != 0u;

  if (op.mode == MODE_SPAWN) {
    return !alive;
  }

  return alive && troupe_of(c) == op.fromTroupe;
}

// ---- ordered scan

// Inclusive Hillis–Steele scan of sh[0..BLOCK).
fn scan_shared(li: u32) {
  for (var off = 1u; off < BLOCK; off <<= 1u) {
    var add = 0u;
    if (li >= off) {
      add = sh[li - off];
    }

    workgroupBarrier();
    sh[li] += add;
    workgroupBarrier();
  }
}

@compute @workgroup_size(256)
fn scan_local(
  @builtin(global_invocation_id) gid: vec3u,
  @builtin(local_invocation_index) li: u32,
  @builtin(workgroup_id) wid: vec3u,
) {
  let v = select(0u, 1u, selected(gid.x));
  sh[li] = v;
  workgroupBarrier();

  scan_shared(li);

  if (gid.x < op.hw) {
    prefix[gid.x] = sh[li] - v;
  }
  if (li == BLOCK - 1u) {
    blocks[wid.x] = sh[li];
  }
}

// One workgroup turns per-block counts into exclusive offsets, 4 blocks per thread.
@compute @workgroup_size(256)
fn scan_blocks(@builtin(local_invocation_index) li: u32) {
  let count = (op.hw + BLOCK - 1u) / BLOCK;

  // Exclusive scan of this thread's 4 blocks.
  var local: array<u32, 4>;
  var sum = 0u;
  for (var k = 0u; k < 4u; k++) {
    let j = li * 4u + k;
    var x = 0u;
    if (j < count) {
      x = blocks[j];
    }

    local[k] = sum;
    sum += x;
  }

  // Scan the per-thread sums across the workgroup.
  sh[li] = sum;
  workgroupBarrier();
  scan_shared(li);

  let base = sh[li] - sum;
  for (var k = 0u; k < 4u; k++) {
    let j = li * 4u + k;
    if (j < count) {
      blocks[j] = base + local[k];
    }
  }

  if (li == BLOCK - 1u) {
    blocks[MAX_BLOCKS] = sh[li];
  }
}

// ---- apply

// (a · b) mod m without overflow for a, b, m < 2^18.
fn mulmod(a: u32, b: u32, m: u32) -> u32 {
  let hi = ((a >> 9u) * b) % m;

  return (hi * 512u + (a & 511u) * b) % m;
}

fn spawn_position(i: u32) -> vec2f {
  let h = hash(op.seed ^ hash(i));
  let r = vec2f(rand(h), rand(hash(h)));

  if (op.origin == ORIGIN_DISC) {
    let radius = op.geo.z * sqrt(r.x);
    let theta = 6.28318530718 * r.y;

    return op.geo.xy + radius * vec2f(cos(theta), sin(theta));
  }

  return op.geo.xy + r * op.geo.zw;
}

fn spawn(i: u32) {
  // At rest and transparent. F_SNAP takes target rgb/size on the first update; alpha fades in.
  motion[i] = Motion(spawn_position(i), vec2f(0.0), vec2f(0.0));

  look[i] = Look(
    pack4x8unorm(vec4f(1.0, 1.0, 1.0, 0.0)),
    pack4x8unorm(vec4f(1.0)),
    pack2x16float(vec2f(0.0, 2.0)),
  );

  ctrl[i] = Ctrl(op.behavior, op.time, pack_troupe_flags(op.toTroupe, F_ALIVE | F_KICK | F_SNAP), NO_TARGET);
}

fn transfer(i: u32) {
  var c = ctrl[i];
  c.troupeFlags = pack_troupe_flags(op.toTroupe, (flags_of(c) | F_KICK) & ~F_ARRIVED);
  c.beh = (c.beh & 0xffff0000u) | op.behavior;
  c.switchTime = op.time;
  c.tgt = NO_TARGET;
  ctrl[i] = c;

  // Retiring: keep the current color, fade alpha to zero.
  if (op.toTroupe == TROUPE_RETIRE) {
    var lk = look[i];
    lk.colorT = pack4x8unorm(vec4f(unpack4x8unorm(lk.color).rgb, 0.0));
    look[i] = lk;
  }
}

@compute @workgroup_size(256)
fn apply(@builtin(global_invocation_id) gid: vec3u, @builtin(workgroup_id) wid: vec3u) {
  let i = gid.x;
  if (!selected(i)) {
    return;
  }

  let rank = prefix[i] + blocks[wid.x];
  let total = blocks[MAX_BLOCKS];

  if (op.mode == MODE_SPAWN) {
    if (rank < op.n) {
      spawn(i);
    }
    return;
  }

  // Pick rank r iff floor((r+1)·n/total) > floor(r·n/total), i.e. n evenly spaced ranks.
  let n = min(op.n, total);
  if (n > 0u && mulmod(rank, n, total) + n >= total) {
    transfer(i);
  }
}
