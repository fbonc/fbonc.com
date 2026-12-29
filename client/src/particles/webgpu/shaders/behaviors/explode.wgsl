// Fields as in core's Explode; scripts/genLayouts.ts generates its writer from this struct.
struct ExplodeParams {
  center: vec2f,
  speed: f32,
  spread: f32,
  drag: f32,
  fade: f32,
  color: vec4f,
  size: f32,
}

// Reads the fields at their offsets in ExplodeParams.
fn explode_params(troupeIndex: u32) -> ExplodeParams {
  let block = troupes[troupeIndex].params;

  return ExplodeParams(block[0].xy, block[0].z, block[0].w, block[1].x, block[1].y, block[2], block[3].x);
}

fn explode_enter(particle: Particle, ctx: Ctx, params: ExplodeParams, r: vec2f) -> vec2f {
  return around_view(ctx.view, r);
}

fn explode(particle: Particle, ctx: Ctx, params: ExplodeParams) -> Out {
  var o = out_default();

  if (ctx.firstStep) {
    // A center packed as unset (far negative) means the center of the view.
    let center = select(params.center, ctx.view * 0.5, params.center.x < -1e5);
    let away = particle.pos - center;
    let len = length(away);

    let r = vec3f(rand(ctx.seed), rand(hash(ctx.seed)), rand(hash(ctx.seed ^ 0x9e3779b9u)));
    var dir = vec2f(cos(r.z * 6.2831853), sin(r.z * 6.2831853));
    if (len > 1e-3) {
      dir = away / len;
    }

    let turn = (r.y - 0.5) * params.spread * 1.4;
    dir = vec2f(dir.x * cos(turn) - dir.y * sin(turn), dir.x * sin(turn) + dir.y * cos(turn));

    o.kick = dir * params.speed * mix(1.0, 0.25 + 1.5 * r.x, params.spread);
  }

  o.accel = -particle.vel * params.drag;
  o = with_look(o, params.color, params.size);
  if (params.fade > 0.0) {
    o.lookRate = 1.0 / params.fade;
  }

  return o;
}
