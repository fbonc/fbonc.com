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

fn scan_value(i: u32) -> u32 {
  return select(0u, 1u, selected(i));
}

fn scan_count() -> u32 {
  return op.hw;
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
  // The new troupe has its own figure, or none.
  var flags = flags_of(ctrl[i]) & ~(F_HAS_TARGET | F_ARRIVED);
  if (op.mode == MODE_RELEASE) {
    flags |= F_LEAVING;
  }

  ctrl[i] = Ctrl(op.time, pack_troupe_flags(op.toTroupe, flags));
}

@compute @workgroup_size(256)
fn apply(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (!selected(i)) {
    return;
  }

  // The first n selected. Slot order is unrelated to position, so they're a random sample.
  if (block_scan_result(i) >= op.n) {
    return;
  }

  if (op.mode == MODE_SPAWN) {
    spawn(i);
  } else {
    transfer(i);
  }
}
