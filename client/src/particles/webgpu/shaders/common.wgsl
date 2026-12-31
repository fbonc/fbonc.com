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
  figure: u32,         // the figure its members' targets come from, or NO_FIGURE
  params: array<vec4f, 16>,
}

// A particle's target, 32 B, in its troupe's figure's local frame.
struct Target {
  local: vec4f,        // xyz; w is the distance when matched, negative until the first update measures it
  color: u32,          // sRGB unorm8x4, used when the figure has a color map
  size: f32,           // CSS px diameter at depth scale 1
  order: f32,          // 0–1, the target's place along the matching curve
  spread: f32,         // 0 where the figure's map is densest, 1 where it's sparsest: how fast it drifts out
}

// Where a figure's local frame sits in the view. Flat figures have z = 0 and no camera.
struct Figure {
  r0: vec4f,           // rows of the local-to-view rotation; w unused
  r1: vec4f,
  r2: vec4f,
  spin: vec4f,         // axis xyz, rad/s in w: rotation added during the frame
  color: vec4f,        // the figure's solid color, when it has no color map
  center: vec2f,       // viewport px of the local origin
  scale: f32,          // px per local unit
  camera: f32,         // perspective distance in local units; 0 = flat
  sizeScale: f32,
  fog: f32,            // points farther than the origin dim by depthScale^fog
  colorMap: u32,       // 1: each target carries its own color
  drift: f32,          // log of how far the figure has drifted out where it's sparsest
}

// Rows in the troupe table. Matches TROUPE_COUNT in state/troupeTable.ts.
const TROUPE_COUNT: u32 = 64u;

const NO_BEHAVIOR: u32 = 0xffffu;

// The phase field's sums are fixed point, so the simulate pass can add with integer atomics.
const FIELD_FIXED: f32 = 256.0;
const NO_FIGURE: u32 = 0xffffffffu;
const FIGURE_COUNT: u32 = 32u;

// How fast the field's particles take on its flow, 1/s. A particle launched at FIELD_RATE · D px/s comes to rest
// D px further on, which is how the first fill streams in from past the edges to where it belongs.
const FIELD_RATE: f32 = 3.0;

const F_ALIVE: u32 = 1u;
const F_SNAP: u32 = 2u;        // just spawned: take the target color outright, and grow from size 0
const F_ENTER: u32 = 4u;       // just spawned offscreen: its behavior places it on the next update
const F_LEAVING: u32 = 8u;     // released: freed once out of view
const F_HAS_TARGET: u32 = 16u; // assigned a target in its troupe's figure
const F_ARRIVED: u32 = 32u;    // its behavior last judged it arrived

fn troupe_of(control: Ctrl) -> u32 {
  return control.troupeFlags & 0xffffu;
}

fn flags_of(control: Ctrl) -> u32 {
  return control.troupeFlags >> 16u;
}

fn pack_troupe_flags(troupe: u32, flags: u32) -> u32 {
  return (troupe & 0xffffu) | (flags << 16u);
}

// Rotates v about the unit axis by angle (Rodrigues).
fn rotate_about(v: vec3f, axis: vec3f, angle: f32) -> vec3f {
  let c = cos(angle);
  let s = sin(angle);

  return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
}

// How fast the densest part of a figure drifts out, as a share of the sparsest: almost still.
const DENSE_DRIFT: f32 = 0.08;

// Where a local point lands in the view `t` seconds into the frame: xy in viewport px, z its depth scale. A
// drifting figure spreads out from its origin, each point at the rate its `spread` sets.
fn project(f: Figure, local: vec3f, spread: f32, t: f32) -> vec3f {
  var p = vec3f(dot(f.r0.xyz, local), dot(f.r1.xyz, local), dot(f.r2.xyz, local));
  p = vec3f(p.xy * exp(f.drift * mix(DENSE_DRIFT, 1.0, spread)), p.z);
  if (f.spin.w != 0.0) {
    p = rotate_about(p, f.spin.xyz, f.spin.w * t);
  }

  var depth = 1.0;
  if (f.camera > 0.0) {
    depth = f.camera / max(f.camera + p.z, 0.05 * f.camera);
  }

  return vec3f(f.center + f.scale * depth * p.xy, depth);
}

// The local point under a viewport position, for flat figures.
fn unproject_flat(f: Figure, pos: vec2f) -> vec2f {
  let q = (pos - f.center) / f.scale;

  return vec2f(f.r0.x * q.x + f.r1.x * q.y, f.r0.y * q.x + f.r1.y * q.y);
}
