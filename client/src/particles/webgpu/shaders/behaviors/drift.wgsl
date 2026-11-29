// Fields as in core's BehaviorParams.
struct DriftParams {
  speed: f32,
  scale: f32,
  evolve: f32,
  k: f32,
  color: vec4f,
  size: f32,
  margin: f32,
}

// Reads what `pack` in behaviors.ts writes, in the same order.
fn drift_params(t: u32) -> DriftParams {
  let b = troupes[t].params;

  return DriftParams(b[0].x, b[0].y, b[0].z, b[0].w, b[1], b[2].x, b[2].y);
}

fn drift(p: Particle, ctx: Ctx, P: DriftParams) -> Out {
  var o = out_default();

  // Stay inside the viewport grown by `margin` of its larger side, so edge effects stay out of view.
  let m = P.margin * max(ctx.view.x, ctx.view.y);
  let bounds = vec4f(-m, -m, ctx.view + 2.0 * m);

  let flow = curl_noise(p.pos * P.scale, ctx.time * P.evolve) * P.speed;
  o.accel = (flow - p.vel) * P.k + contain_accel(p.pos, bounds, 4.0);

  o.colorTarget = P.color;
  o.sizeTarget = P.size;
  o.writes = WRITE_COLOR | WRITE_SIZE;

  return o;
}
