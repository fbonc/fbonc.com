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
