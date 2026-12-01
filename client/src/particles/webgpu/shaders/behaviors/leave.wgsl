struct LeaveParams {
  speed: f32,
}

fn leave_params(t: u32) -> LeaveParams {
  return LeaveParams(troupes[t].params[0].x);
}

fn leave_enter(ctx: Ctx, P: LeaveParams, r: vec2f) -> vec2f {
  return around_view(ctx.view, r);
}

fn leave(p: Particle, ctx: Ctx, P: LeaveParams) -> Out {
  let toward = edge_normal(nearest_edge(p.pos, ctx.view));

  var o = out_default();
  o.accel = (toward * P.speed - p.vel) * 3.0;

  return o;
}
