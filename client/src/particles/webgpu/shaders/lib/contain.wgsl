// Soft containment: pulls a particle back inside `rect` (x, y, w, h). No-op when w or h is 0.
fn contain_accel(pos: vec2f, rect: vec4f, stiffness: f32) -> vec2f {
  if (rect.z <= 0.0 || rect.w <= 0.0) {
    return vec2f(0.0);
  }

  let inside = clamp(pos, rect.xy, rect.xy + rect.zw);

  return (inside - pos) * stiffness;
}
