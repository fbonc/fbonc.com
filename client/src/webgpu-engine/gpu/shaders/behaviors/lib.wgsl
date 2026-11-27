// The behavior library and ABI. Every behavior, built-in or registered, is written against this.
// `rand(seed)` comes from common.wgsl. Behavior bodies live beside this file;
// codegen.tmpl.wgsl wraps them.
//
// Note: the design names the target field `target`, which WGSL reserves, so it is `tgt`.

// ---- ABI

struct Particle {
  pos: vec2f,          // viewport CSS px
  vel: vec2f,          // px/s
  color: vec4f,        // current appearance
  size: f32,
  tgt: vec2f,          // assigned target, viewport px; valid if ctx.hasTarget
  centroid: vec2f,     // live Voronoi centroid; valid if ctx.hasCentroid
  index: u32,
}

struct Ctx {
  dt: f32,             // fixed step, 1/120 s
  time: f32,           // seconds since init
  sinceSwitch: f32,    // seconds since this particle's behavior switch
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

// What dispatch runs for a behavior id with no compiled implementation (unknown, or failed to compile).
fn behavior_fallback(p: Particle, ctx: Ctx) -> Out {
  var o = out_default();
  o.accel = drag_accel(p.vel, 2.0);

  return o;
}

// ---- random

fn rand2(seed: u32) -> vec2f {
  return vec2f(rand(seed), rand(hash(seed ^ 0x9e3779b9u)));
}

// ---- noise

fn noise_grad(cell: vec2f) -> vec2f {
  let h = hash((bitcast<u32>(i32(cell.x)) * 73856093u) ^ hash(bitcast<u32>(i32(cell.y))));
  let a = f32(h) * (6.28318530718 / 4294967296.0);

  return vec2f(cos(a), sin(a));
}

// 2D gradient noise, roughly in [-0.7, 0.7].
fn noise2(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

  let a = dot(noise_grad(i), f);
  let b = dot(noise_grad(i + vec2f(1.0, 0.0)), f - vec2f(1.0, 0.0));
  let c = dot(noise_grad(i + vec2f(0.0, 1.0)), f - vec2f(0.0, 1.0));
  let d = dot(noise_grad(i + vec2f(1.0, 1.0)), f - vec2f(1.0, 1.0));

  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn curl_potential(p: vec2f, t: f32) -> f32 {
  return noise2(p + vec2f(t, 0.7 * t)) + 0.5 * noise2(2.03 * p - vec2f(0.6 * t, t));
}

// Divergence-free flow: the curl of a scalar noise potential. `pos` is in noise units.
fn curl_noise(pos: vec2f, time: f32) -> vec2f {
  let e = 0.05;
  let dx = curl_potential(pos + vec2f(e, 0.0), time) - curl_potential(pos - vec2f(e, 0.0), time);
  let dy = curl_potential(pos + vec2f(0.0, e), time) - curl_potential(pos - vec2f(0.0, e), time);

  return vec2f(dy, -dx) / (2.0 * e);
}

// ---- building blocks shared by built-ins and available to custom behaviors

fn drag_accel(vel: vec2f, k: f32) -> vec2f {
  return -vel * k;
}

// Soft containment: pulls a particle back inside `rect` (x, y, w, h). No-op when w or h is 0.
fn contain_accel(pos: vec2f, rect: vec4f, stiffness: f32) -> vec2f {
  if (rect.z <= 0.0 || rect.w <= 0.0) {
    return vec2f(0.0);
  }

  let inside = clamp(pos, rect.xy, rect.xy + rect.zw);

  return (inside - pos) * stiffness;
}
