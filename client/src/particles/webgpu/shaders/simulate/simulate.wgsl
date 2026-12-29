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
  fieldDims: vec2u,    // the phase field's cells
  fieldCell: f32,      // CSS px per field cell
}

// Seconds for acceleration to follow what a behavior asks for: smooths every change of force.
const ACCEL_TAU: f32 = 0.05;

@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var<storage, read_write> motion: array<Motion>;
@group(0) @binding(2) var<storage, read_write> look: array<Look>;
@group(0) @binding(3) var<storage, read_write> ctrl: array<Ctrl>;
@group(0) @binding(4) var<storage, read> troupes: array<Troupe, TROUPE_COUNT>;

// At the end of the frame, counted by the troupe row in each particle's ctrl: live particles in the first
// TROUPE_COUNT entries, arrived ones in the next. The CPU reads it back.
@group(0) @binding(5) var<storage, read_write> troupeCounts: array<atomic<u32>, 2 * TROUPE_COUNT>;

@group(0) @binding(6) var<storage, read_write> targets: array<Target>;
@group(0) @binding(7) var<storage, read> figures: array<Figure, FIGURE_COUNT>;
@group(0) @binding(8) var<storage, read_write> states: array<vec2f>;
@group(0) @binding(9) var<storage, read_write> fieldSums: array<atomic<i32>>;
@group(0) @binding(10) var<storage, read> field: array<vec4f>;

fn field_cell(pos: vec2f) -> u32 {
  let c = clamp(vec2i(floor(pos / F.fieldCell)), vec2i(0), vec2i(F.fieldDims) - 1);

  return u32(c.y) * F.fieldDims.x + u32(c.x);
}

// Part of the behavior ABI: the mean phase vector around pos, from last frame (see shaders/field.wgsl).
fn local_field(pos: vec2f) -> vec2f {
  return field[field_cell(pos)].xy;
}

// Each workgroup totals its own particles first, so the buffer above gets one add per row instead of one per particle.
var<workgroup> workgroupCounts: array<atomic<u32>, 2 * TROUPE_COUNT>;

// update_particle's result: its troupe row, and whether it has arrived.
struct Counted {
  troupe: u32,
  arrived: bool,
}

const NOT_ALIVE: u32 = 0xffffffffu;

// Case ids match `BEHAVIOR_IDS` in state/troupeTable.ts.
fn dispatch(behavior: u32, particle: Particle, ctx: Ctx, troupeIndex: u32) -> Out {
  switch behavior {
    case 0u: { return drift(particle, ctx, drift_params(troupeIndex)); }
    case 1u: { return leave(particle, ctx, leave_params(troupeIndex)); }
    case 2u: { return arrive(particle, ctx, arrive_params(troupeIndex)); }
    case 3u: { return relax(particle, ctx, relax_params(troupeIndex)); }
    case 4u: { return explode(particle, ctx, explode_params(troupeIndex)); }
    case 5u: { return oscillate(particle, ctx, oscillate_params(troupeIndex)); }
    default: { return behavior_fallback(particle, ctx); }
  }
}

// Where a new particle starts, by its troupe's behavior.
fn dispatch_enter(behavior: u32, particle: Particle, ctx: Ctx, troupeIndex: u32, r: vec2f) -> vec2f {
  switch behavior {
    case 0u: { return drift_enter(particle, ctx, drift_params(troupeIndex), r); }
    case 1u: { return leave_enter(particle, ctx, leave_params(troupeIndex), r); }
    case 2u: { return arrive_enter(particle, ctx, arrive_params(troupeIndex), r); }
    case 3u: { return relax_enter(particle, ctx, relax_params(troupeIndex), r); }
    case 4u: { return explode_enter(particle, ctx, explode_params(troupeIndex), r); }
    case 5u: { return oscillate_enter(particle, ctx, oscillate_params(troupeIndex), r); }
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
  let counted = update_particle(gid.x);
  if (counted.troupe != NOT_ALIVE) {
    atomicAdd(&workgroupCounts[counted.troupe], 1u);
    if (counted.arrived) {
      atomicAdd(&workgroupCounts[TROUPE_COUNT + counted.troupe], 1u);
    }
  }

  workgroupBarrier();

  if (li < 2u * TROUPE_COUNT) {
    let count = atomicLoad(&workgroupCounts[li]);
    if (count > 0u) {
      atomicAdd(&troupeCounts[li], count);
    }
  }
}

// Where the particle's target is `t` seconds into the frame, and how it looks there.
fn place_target(particle: ptr<function, Particle>, matched: Target, figure: Figure, t: f32) {
  let here = project(figure, matched.local.xyz, t);
  let next = project(figure, matched.local.xyz, t + F.dt);

  (*particle).targetPos = here.xy;
  (*particle).targetVel = (next.xy - here.xy) / F.dt;
  (*particle).depth = here.z;
  (*particle).targetSize = matched.size * figure.sizeScale * here.z;

  var color = figure.color;
  if (figure.colorMap != 0u) {
    color = unpack4x8unorm(matched.color);
  }
  color.a *= pow(min(here.z, 1.0), figure.fog);
  (*particle).targetColor = color;
}

// Runs one particle's steps for this frame; returns its troupe row, or NOT_ALIVE if it is free afterwards.
fn update_particle(i: u32) -> Counted {
  if (i >= F.hw) {
    return Counted(NOT_ALIVE, false);
  }

  var control = ctrl[i];
  var flags = flags_of(control);
  if ((flags & F_ALIVE) == 0u) {
    return Counted(NOT_ALIVE, false);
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
  particle.state = states[i];

  var colorT = unpack4x8unorm(lk.colorT);
  var sizeT = sizes.y;
  var state = particle.state;

  var ctx: Ctx;
  ctx.dt = F.dt;
  ctx.view = F.view;
  ctx.hasTarget = (flags & F_HAS_TARGET) != 0u && troupe.figure < FIGURE_COUNT;

  var matched: Target;
  var figure: Figure;
  if (ctx.hasTarget) {
    matched = targets[i];
    figure = figures[troupe.figure];
    particle.order = matched.order;
    place_target(&particle, matched, figure, 0.0);
  }

  if ((flags & F_ENTER) != 0u) {
    let seed = hash(i ^ hash(F.seed ^ 0x5bd1e995u));
    particle.pos = dispatch_enter(troupe.behavior, particle, ctx, troupeIndex, vec2f(rand(seed), rand(hash(seed))));
    flags &= ~F_ENTER;
  }

  // The distance at matching, measured on the first update after it.
  if (ctx.hasTarget && matched.local.w < 0.0) {
    matched.local.w = max(distance(particle.pos, particle.targetPos), 1.0);
    targets[i].local.w = matched.local.w;
  }
  particle.startDistance = matched.local.w;

  var arrived = (flags & F_ARRIVED) != 0u;
  var lookRate = 0.0;
  var splatPhase = false;

  for (var step = 0u; step < F.steps; step++) {
    let now = F.time + f32(step) * F.dt;
    ctx.time = now;
    ctx.sinceSwitch = max(now - control.switchTime, 0.0);
    ctx.firstStep = now - control.switchTime < F.dt * 0.5 && now >= control.switchTime;
    ctx.seed = hash(i ^ hash(F.seed + step));

    if (ctx.hasTarget && step > 0u) {
      place_target(&particle, matched, figure, f32(step) * F.dt);
    }

    // The figure's look is the default; a behavior's own color or size wins.
    if (ctx.hasTarget) {
      colorT = particle.targetColor;
      sizeT = particle.targetSize;
    }

    let o = dispatch(troupe.behavior, particle, ctx, troupeIndex);

    // Acceleration always eases from the last applied one, so motion has no jolts; more slowly during a switch.
    var tau = ACCEL_TAU;
    if (ctx.sinceSwitch < 3.0 * troupe.blendTau) {
      tau = max(tau, troupe.blendTau);
    }
    let a = mix(m.acc, o.accel, 1.0 - exp(-F.dt / tau));

    // Semi-implicit Euler; a kick lands whole, outside the blend.
    particle.vel += a * F.dt + o.kick;
    particle.pos += particle.vel * F.dt;
    m.acc = a;

    if ((o.writes & WRITE_COLOR) != 0u) {
      colorT = o.colorTarget;
    }
    if ((o.writes & WRITE_SIZE) != 0u) {
      sizeT = o.sizeTarget;
    }
    if ((o.writes & WRITE_STATE) != 0u) {
      state = o.state;
      particle.state = state;
    }
    if ((o.writes & WRITE_ARRIVED) != 0u) {
      arrived = o.arrived;
    }
    lookRate = o.lookRate;
    splatPhase = (o.writes & WRITE_PHASE) != 0u;
  }

  if (splatPhase) {
    let k = field_cell(particle.pos) * 3u;
    atomicAdd(&fieldSums[k], i32(cos(state.x) * FIELD_FIXED));
    atomicAdd(&fieldSums[k + 1u], i32(sin(state.x) * FIELD_FIXED));
    atomicAdd(&fieldSums[k + 2u], i32(FIELD_FIXED));
  }

  flags = select(flags & ~F_ARRIVED, flags | F_ARRIVED, arrived);
  states[i] = state;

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

  let k = 1.0 - exp(-f32(F.steps) * F.dt * select(1.0 / F.appearTau, lookRate, lookRate > 0.0));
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

  return Counted(select(NOT_ALIVE, troupeIndex, (flags & F_ALIVE) != 0u), arrived);
}
