// Shared prelude: particle storage layout (52 B per particle across three buffers),
// the troupe table, flags and hashing. Prepended to every shader.

// ---- particle buffers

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

// Control buffer, 16 B.
struct Ctrl {
  beh: u32,            // behavior id (lo 16), spare (hi 16)
  switchTime: f32,     // sim seconds of this particle's last behavior switch
  troupeFlags: u32,    // troupe (lo 16), flags (hi 16)
  tgt: u32,            // target index, or NO_TARGET
}

// ---- troupe table

// One entry per troupe, 320 B: a 16-word header plus the 64-float parameter block.
struct Troupe {
  behavior: u32,
  switchTime: f32,
  blendTau: f32,       // seconds; 0 = no blending
  flags: u32,
  targetBase: u32,
  targetCount: u32,
  figure: u32,
  members: u32,
  _reserved: array<vec4u, 2>,
  params: array<vec4f, 16>,
}

const TROUPE_AMBIENT: u32 = 0u;
const TROUPE_RETIRE: u32 = 63u;  // fading to dormant

// ---- flags

const F_ALIVE: u32 = 1u;
const F_ARRIVED: u32 = 2u;
const F_KICK: u32 = 4u;        // the next substep is this particle's first under its behavior
const F_SNAP: u32 = 8u;        // just spawned: take target rgb and size outright, fade alpha in

const NO_TARGET: u32 = 0xffffffffu;

fn troupe_of(c: Ctrl) -> u32 {
  return c.troupeFlags & 0xffffu;
}

fn flags_of(c: Ctrl) -> u32 {
  return c.troupeFlags >> 16u;
}

fn pack_troupe_flags(troupe: u32, flags: u32) -> u32 {
  return (troupe & 0xffffu) | (flags << 16u);
}

// ---- hashing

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
