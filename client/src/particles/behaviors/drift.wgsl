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
