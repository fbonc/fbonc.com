struct Particle {
  pos: vec2f,          // viewport CSS px
  vel: vec2f,          // px/s
  color: vec4f,        // current appearance
  size: f32,
  tgt: vec2f,          // assigned target (`target` is reserved), viewport px; valid if ctx.hasTarget
  centroid: vec2f,     // live Voronoi centroid; valid if ctx.hasCentroid
  index: u32,
}

struct Ctx {
  dt: f32,             // fixed step, 1/120 s
  time: f32,           // seconds since init
  sinceSwitch: f32,    // seconds since this particle's behavior switch
  view: vec2f,         // viewport size, CSS px
  firstStep: bool,
  hasTarget: bool,
  hasCentroid: bool,
  hasFigure: bool,
  troupeCenter: vec2f, // members' mean position, previous frame
  seed: u32,           // per particle and step; pass to rand()
}

struct Out {
  accel: vec2f,        // eased during the switch window
  kick: vec2f,         // added to velocity once, never eased
  colorTarget: vec4f,
  sizeTarget: f32,
  writes: u32,         // WRITE_COLOR | WRITE_SIZE
}

const WRITE_COLOR: u32 = 1u;
const WRITE_SIZE: u32 = 2u;

fn out_default() -> Out {
  return Out(vec2f(0.0), vec2f(0.0), vec4f(0.0), 0.0, 0u);
}

// What dispatch runs for a troupe with no behavior set, and for retiring particles.
fn behavior_fallback(p: Particle, ctx: Ctx) -> Out {
  var o = out_default();
  o.accel = -p.vel * 2.0;

  return o;
}
