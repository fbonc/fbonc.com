// Render: instanced quads with vertex pulling; SDF circles, premultiplied alpha.
// Device pixel ratio is applied only here.

struct View {
  css: vec2f,          // viewport, CSS px
  px: vec2f,           // canvas, device px
  dpr: f32,
}

@group(0) @binding(0) var<uniform> V: View;
@group(0) @binding(1) var<storage, read> motion: array<Motion>;
@group(0) @binding(2) var<storage, read> look: array<Look>;
@group(0) @binding(3) var<storage, read> ctrl: array<Ctrl>;

struct VOut {
  @builtin(position) clip: vec4f,
  @location(0) offset: vec2f,   // from the dot's center, device px
  @location(1) color: vec4f,
  @location(2) radius: f32,     // device px
}

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  var out: VOut;

  let lk = look[ii];
  let color = unpack4x8unorm(lk.color);

  // Dead or invisible: a degenerate quad outside clip space.
  if ((flags_of(ctrl[ii]) & F_ALIVE) == 0u || color.a < 0.002) {
    out.clip = vec4f(2.0, 2.0, 2.0, 1.0);
    return out;
  }

  var corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
    vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
  );

  let r = unpack2x16float(lk.size).x * 0.5 * V.dpr;
  let drawn = max(r, 0.5);
  let extent = drawn + 1.0;

  let px = motion[ii].pos * (V.px / V.css) + corners[vi] * extent;
  out.clip = vec4f(px.x / V.px.x * 2.0 - 1.0, 1.0 - px.y / V.px.y * 2.0, 0.0, 1.0);
  out.offset = corners[vi] * extent;
  out.radius = drawn;

  // Sub-pixel dots keep their area: drawn at half a pixel, dimmed by the area ratio.
  out.color = vec4f(color.rgb, color.a * min(1.0, (r * r) / (drawn * drawn)));

  return out;
}

@fragment
fn fs(in: VOut) -> @location(0) vec4f {
  let d = length(in.offset) - in.radius;
  let a = in.color.a * clamp(0.5 - d, 0.0, 1.0);

  return vec4f(in.color.rgb * a, a);
}
