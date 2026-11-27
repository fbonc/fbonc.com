// Ambient: relax velocity toward a curl-noise flow, stay inside `bounds`, low-alpha appearance.
fn drift(p: Particle, ctx: Ctx, P: DriftParams) -> Out {
  var o = out_default();

  let flow = curl_noise(p.pos * P.scale, ctx.time * P.evolve) * P.speed;
  o.accel = (flow - p.vel) * P.k + contain_accel(p.pos, P.bounds, 4.0);

  o.colorTarget = P.color;
  o.sizeTarget = P.size;
  o.writes = WRITE_COLOR | WRITE_SIZE;

  return o;
}
