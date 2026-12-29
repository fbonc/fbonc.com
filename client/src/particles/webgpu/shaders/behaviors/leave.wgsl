struct LeaveParams {
  speed: f32,
}

fn leave_params(troupeIndex: u32) -> LeaveParams {
  return LeaveParams(troupes[troupeIndex].params[0].x);
}

fn leave_enter(particle: Particle, ctx: Ctx, params: LeaveParams, r: vec2f) -> vec2f {
  return around_view(ctx.view, r);
}

fn leave(particle: Particle, ctx: Ctx, params: LeaveParams) -> Out {
  let toward = edge_normal(nearest_edge(particle.pos, ctx.view));

  var o = out_default();
  o.accel = (toward * params.speed - particle.vel) * 3.0;

  return o;
}
