struct LeaveParams {
  speed: f32,
  brake: f32,
}

fn leave_params(troupeIndex: u32) -> LeaveParams {
  let block = troupes[troupeIndex].params;
  return LeaveParams(block[0].x, block[0].y);
}

fn leave_enter(particle: Particle, ctx: Ctx, params: LeaveParams, r: vec2f) -> vec2f {
  return around_view(ctx.view, r);
}

// Each particle heads out from the middle of the view on a slightly turned heading, speeding up the way an arriving
// one does (seek_target's launch limit), and shrinks away at the engine's appear rate as it goes.
fn leave(particle: Particle, ctx: Ctx, params: LeaveParams) -> Out {
  let seed = hash(particle.index ^ 0x51ed27u);
  let turn = (rand(seed) - 0.5) * 0.9;
  let pace = mix(0.8, 1.0, rand(hash(seed)));

  let out = normalize(particle.pos - ctx.view * 0.5 + vec2f(1e-3, 0.0));
  let heading = vec2f(out.x * cos(turn) - out.y * sin(turn), out.x * sin(turn) + out.y * cos(turn));

  let accel = (heading * params.speed * pace - particle.vel) * SEEK_GAIN;
  let limit = LAUNCH_SHARE * params.brake;

  var o = with_look(out_default(), vec4f(-1.0), 0.0);
  o.accel = accel * min(1.0, limit / max(length(accel), 1e-3));

  return o;
}
