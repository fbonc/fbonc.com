// Fields as in core's Drift; scripts/genLayouts.ts generates its writer from this struct.
struct DriftParams {
  speed: f32,
  scale: f32,
  evolve: f32,
  k: f32,
  color: vec4f,
  size: f32,
}

// Reads the fields at their offsets in DriftParams.
fn drift_params(troupeIndex: u32) -> DriftParams {
  let block = troupes[troupeIndex].params;

  return DriftParams(block[0].x, block[0].y, block[0].z, block[0].w, block[1], block[2].x);
}

fn drift_enter(particle: Particle, ctx: Ctx, params: DriftParams, r: vec2f) -> vec2f {
  return around_view(ctx.view, r);
}

fn drift(particle: Particle, ctx: Ctx, params: DriftParams) -> Out {
  var o = out_default();

  // Stay inside the view and its offscreen band, so edge effects stay out of view.
  let band = offscreen_band(ctx.view);
  let bounds = vec4f(vec2f(-band), ctx.view + 2.0 * band);

  let flow = curl_noise(particle.pos * params.scale, ctx.time * params.evolve) * params.speed;
  o.accel = (flow - particle.vel) * params.k + contain_accel(particle.pos, bounds, 4.0);

  return with_look(o, params.color, params.size);
}
