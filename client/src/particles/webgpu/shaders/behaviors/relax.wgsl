// Fields as in core's Relax; scripts/genLayouts.ts generates its writer from this struct.
struct RelaxParams {
  speed: f32,
  brake: f32,
  opacity: f32,
  eps: f32,
}

// Reads the fields at their offsets in RelaxParams.
fn relax_params(troupeIndex: u32) -> RelaxParams {
  let block = troupes[troupeIndex].params;

  return RelaxParams(block[0].x, block[0].y, block[0].z, block[0].w);
}

fn relax_enter(particle: Particle, ctx: Ctx, params: RelaxParams, r: vec2f) -> vec2f {
  return around_view(ctx.view, r);
}

// The relax pass moves each target to its particle's Voronoi centroid; this follows it softly, so a particle
// never jumps even when its centroid does.
fn relax(particle: Particle, ctx: Ctx, params: RelaxParams) -> Out {
  var o = out_default();
  if (!ctx.hasTarget) {
    o.accel = -particle.vel * 2.0;
    return o;
  }

  o.accel = seek_target(particle, params.speed, params.brake, 0.0, 6.0);

  let color = vec4f(particle.targetColor.rgb, particle.targetColor.a * params.opacity);
  let settled = distance(particle.pos, particle.targetPos) < params.eps && length(particle.vel) < 20.0;

  return with_arrived(with_look(o, color, particle.targetSize), settled);
}
