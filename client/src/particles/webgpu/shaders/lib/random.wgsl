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
