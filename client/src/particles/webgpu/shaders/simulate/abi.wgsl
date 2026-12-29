struct Particle {
  pos: vec2f,          // viewport CSS px
  vel: vec2f,          // px/s
  color: vec4f,        // current appearance
  size: f32,
  index: u32,
  state: vec2f,        // the behavior's own memory, kept between steps (see WRITE_STATE)

  // Valid when ctx.hasTarget.
  targetPos: vec2f,    // viewport px, where its target is this step
  targetVel: vec2f,    // px/s, how fast the target moves (a spinning or scrolling figure)
  targetColor: vec4f,  // the figure's appearance at the target
  targetSize: f32,
  depth: f32,          // the target's depth scale: above 1 nearer than the figure's origin
  order: f32,          // 0–1, the target's place along the matching curve
  startDistance: f32,  // px from the target when it was matched
}

struct Ctx {
  dt: f32,             // fixed step, 1/120 s
  time: f32,           // seconds since init
  sinceSwitch: f32,    // seconds since this particle's behavior switch
  view: vec2f,         // viewport size, CSS px
  seed: u32,           // per particle and step; pass to rand()
  firstStep: bool,     // the first step since the switch
  hasTarget: bool,
}

struct Out {
  accel: vec2f,        // eased during the switch window
  kick: vec2f,         // added to velocity once, never eased
  colorTarget: vec4f,
  sizeTarget: f32,
  state: vec2f,
  arrived: bool,
  lookRate: f32,       // 1/s, how fast color and size follow their targets; 0 = the engine's default
  writes: u32,         // WRITE_* flags
}

const WRITE_COLOR: u32 = 1u;
const WRITE_SIZE: u32 = 2u;
const WRITE_STATE: u32 = 4u;
const WRITE_ARRIVED: u32 = 8u;   // o.arrived is this step's arrival test
const WRITE_PHASE: u32 = 16u;    // state.x is a phase, added to the field neighbors read through local_field

// Sets o's color and size targets, except one packed as keep (negative).
fn with_look(o: Out, color: vec4f, size: f32) -> Out {
  var r = o;

  if (color.a >= 0.0) {
    r.colorTarget = color;
    r.writes |= WRITE_COLOR;
  }
  if (size >= 0.0) {
    r.sizeTarget = size;
    r.writes |= WRITE_SIZE;
  }

  return r;
}

fn with_arrived(o: Out, arrived: bool) -> Out {
  var r = o;
  r.arrived = arrived;
  r.writes |= WRITE_ARRIVED;

  return r;
}

fn out_default() -> Out {
  var o: Out;
  return o;
}

// 0 when the particle was matched, 1 at its target.
fn flight_progress(particle: Particle) -> f32 {
  if (particle.startDistance <= 0.0) {
    return 1.0;
  }

  return clamp(1.0 - distance(particle.pos, particle.targetPos) / particle.startDistance, 0.0, 1.0);
}

// What dispatch runs for a troupe with no behavior set.
fn behavior_fallback(particle: Particle, ctx: Ctx) -> Out {
  var o = out_default();
  o.accel = -particle.vel * 2.0;

  return o;
}
