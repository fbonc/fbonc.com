// Motion buffer, 24 B.
struct Motion {
  pos: vec2f,          // viewport CSS px
  vel: vec2f,          // px/s
  acc: vec2f,          // last applied acceleration, for switch blending
}

// Appearance buffer, 12 B.
struct Look {
  color: u32,          // current, sRGB unorm8x4
  colorT: u32,         // target, sRGB unorm8x4
  size: u32,           // pack2x16float(current, target), CSS px diameter
}

// Control buffer, 8 B.
struct Ctrl {
  switchTime: f32,     // sim seconds of this particle's last behavior switch
  troupeFlags: u32,    // troupe (lo 16), flags (hi 16)
}

// One entry per troupe, 272 B: a 4-word header plus the 64-float parameter block.
struct Troupe {
  behavior: u32,
  switchTime: f32,
  blendTau: f32,       // seconds; 0 = no blending
  _pad: u32,
  params: array<vec4f, 16>,
}

// Width of the band around the view, CSS px: new particles enter from it, and the field extends over it.
fn offscreen_band(view: vec2f) -> f32 {
  return 0.1 * max(view.x, view.y);
}

const NO_BEHAVIOR: u32 = 0xffffu;

const F_ALIVE: u32 = 1u;
const F_SNAP: u32 = 2u;        // just spawned: take target rgb and size outright, fade alpha in
const F_ENTER: u32 = 4u;       // just spawned offscreen: its behavior places it on the next update
const F_LEAVING: u32 = 8u;     // released: freed once out of view

fn troupe_of(c: Ctrl) -> u32 {
  return c.troupeFlags & 0xffffu;
}

fn flags_of(c: Ctrl) -> u32 {
  return c.troupeFlags >> 16u;
}

fn pack_troupe_flags(troupe: u32, flags: u32) -> u32 {
  return (troupe & 0xffffu) | (flags << 16u);
}

// PCG hash.
fn hash(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;

  return (w >> 22u) ^ w;
}

// Uniform in [0, 1).
fn rand(seed: u32) -> f32 {
  return f32(hash(seed) >> 8u) * (1.0 / 16777216.0);
}
