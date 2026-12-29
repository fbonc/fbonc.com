struct Frame {
  time: f32,           // sim seconds at this frame's first substep
  dt: f32,
  steps: u32,
  hw: u32,
  seed: u32,
  appearTau: f32,      // appearance relaxation, seconds
  leaveTimeout: f32,   // seconds; see LEAVE_TIMEOUT in state/troupeTable.ts
  leaveFade: f32,      // seconds; see LEAVE_FADE
  view: vec2f,         // viewport size, CSS px
}

// Seconds for acceleration to follow what a behavior asks for: smooths every change of force.
const ACCEL_TAU: f32 = 0.05;

@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var<storage, read_write> motion: array<Motion>;
@group(0) @binding(2) var<storage, read_write> look: array<Look>;
@group(0) @binding(3) var<storage, read_write> ctrl: array<Ctrl>;
@group(0) @binding(4) var<storage, read> troupes: array<Troupe, 64>;

// Live particles at the end of the frame, counted by the troupe row in each one's ctrl; the CPU reads it back.
@group(0) @binding(5) var<storage, read_write> troupeCounts: array<atomic<u32>, 64>;

// Each workgroup totals its own particles first, so the buffer above gets one add per row instead of one per particle.
var<workgroup> workgroupCounts: array<atomic<u32>, 64>;

const NOT_ALIVE: u32 = 0xffffffffu;

// Case ids match `BEHAVIOR_IDS` in state/troupeTable.ts.
fn dispatch(behavior: u32, particle: Particle, ctx: Ctx, troupeIndex: u32) -> Out {
  switch behavior {
    case 0u: { return drift(particle, ctx, drift_params(troupeIndex)); }
    case 1u: { return leave(particle, ctx, leave_params(troupeIndex)); }
    default: { return behavior_fallback(particle, ctx); }
  }
}

// Where a new particle starts, by its troupe's behavior.
fn dispatch_enter(behavior: u32, ctx: Ctx, troupeIndex: u32, r: vec2f) -> vec2f {
  switch behavior {
    case 0u: { return drift_enter(ctx, drift_params(troupeIndex), r); }
    case 1u: { return leave_enter(ctx, leave_params(troupeIndex), r); }
    default: { return around_view(ctx.view, r); }
  }
}

fn offscreen(particle: Particle, view: vec2f) -> bool {
  let r = particle.size * 0.5 + 1.0;

  return any(particle.pos < vec2f(-r)) || any(particle.pos > view + r);
}

fn relax_color(cur: vec4f, tgt: vec4f, k: f32) -> vec4f {
  let lab = mix(linear_to_oklab(srgb_to_linear(cur.rgb)), linear_to_oklab(srgb_to_linear(tgt.rgb)), k);
  let rgb = clamp(linear_to_srgb(max(oklab_to_linear(lab), vec3f(0.0))), vec3f(0.0), vec3f(1.0));
  let next = vec4f(rgb, mix(cur.a, tgt.a, k));

  // Storage is unorm8: guarantee one LSB of progress so values never stall short of the target.
  let lsb = 1.0 / 255.0;
  let d = tgt - cur;
  let stalled = (abs(next - cur) < vec4f(lsb)) & (abs(d) >= vec4f(0.5 * lsb));

  return select(next, cur + sign(d) * lsb, stalled);
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) li: u32) {
  let troupeIndex = update_particle(gid.x);
  if (troupeIndex != NOT_ALIVE) {
    atomicAdd(&workgroupCounts[troupeIndex], 1u);
  }

  workgroupBarrier();

  if (li < 64u) {
    let count = atomicLoad(&workgroupCounts[li]);
    if (count > 0u) {
      atomicAdd(&troupeCounts[li], count);
    }
  }
}

// Runs one particle's steps for this frame; returns its troupe row, or NOT_ALIVE if it is free afterwards.
fn update_particle(i: u32) -> u32 {
  if (i >= F.hw) {
    return NOT_ALIVE;
  }

  var control = ctrl[i];
  var flags = flags_of(control);
  if ((flags & F_ALIVE) == 0u) {
    return NOT_ALIVE;
  }

  let troupeIndex = troupe_of(control);
  let troupe = troupes[troupeIndex];
  let leaving = (flags & F_LEAVING) != 0u;

  // A setBehavior since this particle joined counts as its switch too.
  control.switchTime = max(control.switchTime, troupe.switchTime);

  var m = motion[i];
  let lk = look[i];
  let sizes = unpack2x16float(lk.size);

  var particle: Particle;
  particle.pos = m.pos;
  particle.vel = m.vel;
  particle.color = unpack4x8unorm(lk.color);
  particle.size = sizes.x;
  particle.index = i;

  var colorT = unpack4x8unorm(lk.colorT);
  var sizeT = sizes.y;

  var ctx: Ctx;
  ctx.dt = F.dt;
  ctx.view = F.view;

  if ((flags & F_ENTER) != 0u) {
    let seed = hash(i ^ hash(F.seed ^ 0x5bd1e995u));
    particle.pos = dispatch_enter(troupe.behavior, ctx, troupeIndex, vec2f(rand(seed), rand(hash(seed))));
    flags &= ~F_ENTER;
  }

  for (var step = 0u; step < F.steps; step++) {
    let now = F.time + f32(step) * F.dt;
    ctx.time = now;
    ctx.sinceSwitch = max(now - control.switchTime, 0.0);
    ctx.seed = hash(i ^ hash(F.seed + step));

    let o = dispatch(troupe.behavior, particle, ctx, troupeIndex);

    // Acceleration always eases from the last applied one, so motion has no jolts; more slowly during a switch.
    var tau = ACCEL_TAU;
    if (ctx.sinceSwitch < 3.0 * troupe.blendTau) {
      tau = max(tau, troupe.blendTau);
    }
    let a = mix(m.acc, o.accel, 1.0 - exp(-F.dt / tau));

    // Semi-implicit Euler.
    particle.vel += a * F.dt;
    particle.pos += particle.vel * F.dt;
    m.acc = a;

    if ((o.writes & WRITE_COLOR) != 0u) {
      colorT = o.colorTarget;
    }
    if ((o.writes & WRITE_SIZE) != 0u) {
      sizeT = o.sizeTarget;
    }
  }

  // A leaving particle that outstays its timeout fades out where it is.
  let sinceSwitch = F.time + f32(F.steps) * F.dt - control.switchTime;
  if (leaving && sinceSwitch > F.leaveTimeout) {
    colorT.a = 0.0;
  }

  // Appearance relaxes once per frame.
  var color = particle.color;
  var size = particle.size;
  if ((flags & F_SNAP) != 0u) {
    color = vec4f(colorT.rgb, color.a);
    size = sizeT;
    flags &= ~F_SNAP;
  }

  let k = 1.0 - exp(-f32(F.steps) * F.dt / F.appearTau);
  color = relax_color(color, colorT, k);
  size = mix(size, sizeT, k);

  if (leaving && (offscreen(particle, F.view) || sinceSwitch > F.leaveTimeout + F.leaveFade)) {
    flags &= ~F_ALIVE;
  }

  m.pos = particle.pos;
  m.vel = particle.vel;
  motion[i] = m;

  look[i] = Look(pack4x8unorm(color), pack4x8unorm(colorT), pack2x16float(vec2f(size, sizeT)));

  control.troupeFlags = pack_troupe_flags(troupeIndex, flags);
  ctrl[i] = control;

  return select(NOT_ALIVE, troupeIndex, (flags & F_ALIVE) != 0u);
}
