struct Particle {
  pos: vec2f,          // viewport CSS px
  vel: vec2f,          // px/s
  color: vec4f,        // current appearance
  size: f32,
  index: u32,
}

struct Ctx {
  dt: f32,             // fixed step, 1/120 s
  time: f32,           // seconds since init
  sinceSwitch: f32,    // seconds since this particle's behavior switch
  view: vec2f,         // viewport size, CSS px
  seed: u32,           // per particle and step; pass to rand()
}

struct Out {
  accel: vec2f,        // eased during the switch window
  colorTarget: vec4f,
  sizeTarget: f32,
  writes: u32,         // WRITE_COLOR | WRITE_SIZE
}

const WRITE_COLOR: u32 = 1u;
const WRITE_SIZE: u32 = 2u;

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

fn out_default() -> Out {
  return Out(vec2f(0.0), vec4f(0.0), 0.0, 0u);
}

// What dispatch runs for a troupe with no behavior set.
fn behavior_fallback(particle: Particle, ctx: Ctx) -> Out {
  var o = out_default();
  o.accel = -particle.vel * 2.0;

  return o;
}
