// −k·v: brings particles to rest without a target.
fn drag(p: Particle, ctx: Ctx, P: DragParams) -> Out {
  var o = out_default();
  o.accel = drag_accel(p.vel, P.k);

  return o;
}
