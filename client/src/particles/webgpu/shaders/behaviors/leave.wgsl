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

// How far a particle at pos has to go along dir to leave the view, CSS px.
fn exit_distance(pos: vec2f, dir: vec2f, view: vec2f) -> f32 {
  let wall = select(vec2f(0.0), view, dir > vec2f(0.0));
  let t = (wall - pos) / select(dir, vec2f(1e-6), abs(dir) < vec2f(1e-6));
  let across = select(t, vec2f(1e9), abs(dir) < vec2f(1e-6));

  return max(min(across.x, across.y), 0.0);
}

// Arrival run backwards: speed up as hard as arrive brakes, heading out from the middle of the view, and shrink in
// step with the way left so the particle reaches nothing at the edge.
fn leave(particle: Particle, ctx: Ctx, params: LeaveParams) -> Out {
  let seed = hash(particle.index ^ 0x51ed27u);
  let turn = (rand(seed) - 0.5) * 0.9;
  let pace = mix(0.8, 1.0, rand(hash(seed)));

  let out = normalize(particle.pos - ctx.view * 0.5 + vec2f(1e-3, 0.0));
  let heading = vec2f(out.x * cos(turn) - out.y * sin(turn), out.x * sin(turn) + out.y * cos(turn));

  var accel = (heading * params.speed * pace - particle.vel) * SEEK_GAIN;
  let limit = LAUNCH_SHARE * params.brake;
  accel *= min(1.0, limit / max(length(accel), 1e-3));

  // Easing size toward 0 at speed / distance keeps it proportional to the distance left.
  let speed = max(dot(particle.vel, heading), 0.0);
  let left = exit_distance(particle.pos, heading, ctx.view) + particle.size;

  var o = with_look(out_default(), vec4f(-1.0), 0.0);
  o.accel = accel;
  o.lookRate = max(speed / max(left, 1.0), 1e-3);

  return o;
}
