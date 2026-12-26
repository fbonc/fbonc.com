struct Op {
  mode: u32,
  fromTroupe: u32,
  toTroupe: u32,
  n: u32,
  inView: u32,         // spawn across the view and its band instead of only offscreen
  hw: u32,
  seed: u32,
  time: f32,
  view: vec2f,         // viewport size, CSS px
}

const MODE_SPAWN: u32 = 0u;
const MODE_TRANSFER: u32 = 1u;
const MODE_RELEASE: u32 = 2u;   // a transfer that also marks the particles leaving


// Slots per block: one workgroup, scanned with lib/scan.wgsl.
const BLOCK: u32 = SCAN_WIDTH;

// Blocks each scan_blocks thread handles: 256 threads × 64 blocks × 256 slots, the HARD_MAX_PARTICLES in state/particles.ts.
const BLOCKS_PER_THREAD: u32 = 64u;

@group(0) @binding(0) var<uniform> op: Op;
@group(0) @binding(1) var<storage, read_write> motion: array<Motion>;
@group(0) @binding(2) var<storage, read_write> look: array<Look>;
@group(0) @binding(3) var<storage, read_write> ctrl: array<Ctrl>;
@group(0) @binding(4) var<storage, read_write> prefix: array<u32>;
@group(0) @binding(5) var<storage, read_write> blocks: array<u32>;   // per-block offsets

fn selected(i: u32) -> bool {
  if (i >= op.hw) {
    return false;
  }

  let control = ctrl[i];
  let alive = (flags_of(control) & F_ALIVE) != 0u;

  if (op.mode == MODE_SPAWN) {
    return !alive;
  }

  return alive && troupe_of(control) == op.fromTroupe;
}

@compute @workgroup_size(256)
fn scan_local(
  @builtin(global_invocation_id) gid: vec3u,
  @builtin(local_invocation_index) li: u32,
  @builtin(workgroup_id) wid: vec3u,
) {
  let before = scan_exclusive(li, select(0u, 1u, selected(gid.x)));

  if (gid.x < op.hw) {
    prefix[gid.x] = before;
  }
  if (li == BLOCK - 1u) {
    blocks[wid.x] = scan_total();
  }
}

// One workgroup turns per-block counts into exclusive offsets.
@compute @workgroup_size(256)
fn scan_blocks(@builtin(local_invocation_index) li: u32) {
  let count = (op.hw + BLOCK - 1u) / BLOCK;

  // Exclusive scan of this thread's blocks.
  var local: array<u32, BLOCKS_PER_THREAD>;
  var sum = 0u;
  for (var k = 0u; k < BLOCKS_PER_THREAD; k++) {
    let j = li * BLOCKS_PER_THREAD + k;
    var x = 0u;
    if (j < count) {
      x = blocks[j];
    }

    local[k] = sum;
    sum += x;
  }

  // Scan the per-thread sums across the workgroup.
  let base = scan_exclusive(li, sum);
  for (var k = 0u; k < BLOCKS_PER_THREAD; k++) {
    let j = li * BLOCKS_PER_THREAD + k;
    if (j < count) {
      blocks[j] = base + local[k];
    }
  }
}

// Uniform over the view and its offscreen band, for the first fill.
fn fill_position(i: u32) -> vec2f {
  let seed = hash(op.seed ^ hash(i));
  let r = vec2f(rand(seed), rand(hash(seed)));
  let band = offscreen_band(op.view);

  return -band + r * (op.view + 2.0 * band);
}

fn spawn(i: u32) {
  // At rest and transparent. F_SNAP takes target rgb/size on the first update; alpha fades in.
  // Outside the first fill, F_ENTER has the troupe's behavior pick the position.
  var flags = F_ALIVE | F_SNAP;
  var pos = vec2f(0.0);
  if (op.inView != 0u) {
    pos = fill_position(i);
  } else {
    flags |= F_ENTER;
  }

  motion[i] = Motion(pos, vec2f(0.0), vec2f(0.0));

  look[i] = Look(
    pack4x8unorm(vec4f(1.0, 1.0, 1.0, 0.0)),
    pack4x8unorm(vec4f(1.0)),
    pack2x16float(vec2f(0.0, 2.0)),
  );

  ctrl[i] = Ctrl(op.time, pack_troupe_flags(op.toTroupe, flags));
}

fn transfer(i: u32) {
  var flags = flags_of(ctrl[i]);
  if (op.mode == MODE_RELEASE) {
    flags |= F_LEAVING;
  }

  ctrl[i] = Ctrl(op.time, pack_troupe_flags(op.toTroupe, flags));
}

@compute @workgroup_size(256)
fn apply(@builtin(global_invocation_id) gid: vec3u, @builtin(workgroup_id) wid: vec3u) {
  let i = gid.x;
  if (!selected(i)) {
    return;
  }

  // The first n selected. Slot order is unrelated to position, so they're a random sample.
  if (prefix[i] + blocks[wid.x] >= op.n) {
    return;
  }

  if (op.mode == MODE_SPAWN) {
    spawn(i);
  } else {
    transfer(i);
  }
}
