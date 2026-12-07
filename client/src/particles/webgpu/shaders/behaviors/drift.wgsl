// Fields as in core's Drift.
struct DriftParams {
  speed: f32,
  scale: f32,
  evolve: f32,
  k: f32,
  color: vec4f,
  size: f32,
}

// Reads what drift's `pack` in state/troupeTable.ts writes, in the same order.
fn drift_params(t: u32) -> DriftParams {
  let b = troupes[t].params;

  return DriftParams(b[0].x, b[0].y, b[0].z, b[0].w, b[1], b[2].x);
}

fn drift_enter(ctx: Ctx, P: DriftParams, r: vec2f) -> vec2f {
  return around_view(ctx.view, r);
}

fn drift(p: Particle, ctx: Ctx, P: DriftParams) -> Out {
  var o = out_default();

  // Stay inside the view and its offscreen band, so edge effects stay out of view.
  let band = offscreen_band(ctx.view);
  let bounds = vec4f(vec2f(-band), ctx.view + 2.0 * band);

  let flow = curl_noise(p.pos * P.scale, ctx.time * P.evolve) * P.speed;
  o.accel = (flow - p.vel) * P.k + contain_accel(p.pos, bounds, 4.0);

  return with_look(o, P.color, P.size);
}
