// Fields as in core's Arrive; scripts/genLayouts.ts generates its writer from this struct.
struct ArriveParams {
  speed: f32,
  brake: f32,
  overshoot: f32,
  curve: f32,
  stagger: f32,
  swirl: f32,
  wander: f32,
  eps: f32,
  vMin: f32,
  appear: f32,
  fade: f32,
  color: vec4f,
  size: f32,
}

// Reads the fields at their offsets in ArriveParams.
fn arrive_params(troupeIndex: u32) -> ArriveParams {
  let block = troupes[troupeIndex].params;

  return ArriveParams(
    block[0].x, block[0].y, block[0].z, block[0].w,
    block[1].x, block[1].y, block[1].z, block[1].w,
    block[2].x, block[2].y, block[2].z, block[3], block[4].x,
  );
}

// Past the edge nearest its target, level with it, so it flies straight in.
fn arrive_enter(particle: Particle, ctx: Ctx, params: ArriveParams, r: vec2f) -> vec2f {
  if (!ctx.hasTarget) {
    return around_view(ctx.view, r);
  }

  // Or close to its target, where it fades in: the figure condenses out of nothing.
  if (params.appear > 0.0) {
    return particle.targetPos + (r * 2.0 - 1.0) * params.appear;
  }

  let t = clamp(particle.targetPos, vec2f(0.0), ctx.view);
  let e = nearest_edge(t, ctx.view);
  let along = select(t.x / ctx.view.x, t.y / ctx.view.y, e == EDGE_LEFT || e == EDGE_RIGHT);

  return past_edge(ctx.view, e, clamp(along + (r.x - 0.5) * 0.08, 0.0, 1.0), r.y);
}

fn arrive(particle: Particle, ctx: Ctx, params: ArriveParams) -> Out {
  var o = out_default();
  if (!ctx.hasTarget) {
    o.accel = -particle.vel * 2.0;
    return o;
  }

  // Waits its turn, so the figure draws in along its matching curve. It keeps its size until it sets off, so a new
  // particle grows from nothing on the way in rather than while it waits.
  if (ctx.sinceSwitch < particle.order * params.stagger) {
    o.accel = -particle.vel * 1.5;
    return with_arrived(with_look(arrive_look(o, params), vec4f(-1.0), particle.size), false);
  }

  var accel = seek_target(particle, params.speed, params.brake, params.overshoot, params.curve);

  let progress = flight_progress(particle);
  let toTarget = particle.targetPos - particle.pos;
  let d = length(toTarget);

  if (params.swirl != 0.0 && d > 1e-3) {
    let side = vec2f(-toTarget.y, toTarget.x) / d;
    accel += side * params.swirl * (1.0 - progress) * smoothstep(0.0, 40.0, d);
  }
  if (params.wander != 0.0) {
    accel += curl_noise(particle.pos * 0.004, ctx.time * 0.25) * params.wander * sin(3.14159265 * progress);
  }

  o.accel = accel;

  let arrived = d < params.eps && length(particle.vel - particle.targetVel) < params.vMin;

  return with_arrived(arrive_look(o, params), arrived);
}

fn arrive_look(o: Out, params: ArriveParams) -> Out {
  var r = with_look(o, params.color, params.size);
  if (params.fade > 0.0) {
    r.lookRate = 1.0 / params.fade;
  }

  return r;
}
