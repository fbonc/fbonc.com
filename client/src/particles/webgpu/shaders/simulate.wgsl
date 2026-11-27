// Simulate: one thread per particle, substep loop inside.
//
// Behaviors return accelerations; only this integrator writes position.
// Assembled as common + lib + generated behaviors + this.

struct Frame {
  time: f32,           // sim seconds at this frame's first substep
  dt: f32,
  steps: u32,
  hw: u32,
  seed: u32,
  appearTau: f32,      // appearance relaxation, seconds
  retireTau: f32,      // alpha fade while retiring to dormant
  _pad: u32,
}

@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var<storage, read_write> motion: array<Motion>;
@group(0) @binding(2) var<storage, read_write> look: array<Look>;
@group(0) @binding(3) var<storage, read_write> ctrl: array<Ctrl>;
@group(0) @binding(4) var<storage, read> troupes: array<Troupe, 64>;

// Parameter block access for generated loaders.
fn prm(t: u32, i: u32) -> f32 {
  return troupes[t].params[i >> 2u][i & 3u];
}

fn prm4(t: u32, i: u32) -> vec4f {
  return troupes[t].params[i >> 2u];
}

// ---- appearance: color relaxes in OKLab, stored as sRGB unorm

fn srgb_to_linear(c: vec3f) -> vec3f {
  return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045));
}

fn linear_to_srgb(c: vec3f) -> vec3f {
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
}

fn linear_to_oklab(c: vec3f) -> vec3f {
  let l = pow(max(0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b, 0.0), 1.0 / 3.0);
  let m = pow(max(0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b, 0.0), 1.0 / 3.0);
  let s = pow(max(0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b, 0.0), 1.0 / 3.0);

  return vec3f(
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  );
}

fn oklab_to_linear(c: vec3f) -> vec3f {
  let l = pow(c.x + 0.3963377774 * c.y + 0.2158037573 * c.z, 3.0);
  let m = pow(c.x - 0.1055613458 * c.y - 0.0638541728 * c.z, 3.0);
  let s = pow(c.x - 0.0894841775 * c.y - 1.2914855480 * c.z, 3.0);

  return vec3f(
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  );
}

fn relax_color(cur: vec4f, tgt: vec4f, k: f32) -> vec4f {
  let lab = mix(linear_to_oklab(srgb_to_linear(cur.rgb)), linear_to_oklab(srgb_to_linear(tgt.rgb)), k);
  let rgb = clamp(linear_to_srgb(max(oklab_to_linear(lab), vec3f(0.0))), vec3f(0.0), vec3f(1.0));
  let next = vec4f(rgb, mix(cur.a, tgt.a, k));

  // Storage is unorm8: guarantee one LSB of progress so values never stall short of the target.
  let lsb = 1.0 / 255.0;
  let d = tgt - cur;
  let stalled = (abs(next - cur) < vec4f(lsb)) & (abs(d) >= vec4f(0.5 * lsb));

  return select(next, cur + sign(d) * lsb, stalled);
}

// ---- main

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= F.hw) {
    return;
  }

  var c = ctrl[i];
  var flags = flags_of(c);
  if ((flags & F_ALIVE) == 0u) {
    return;
  }

  let t = troupe_of(c);
  let troupe = troupes[t];

  // Adopt the troupe's behavior lazily: a setBehavior after this particle's last switch.
  var beh = c.beh & 0xffffu;
  if (beh != troupe.behavior || troupe.switchTime > c.switchTime) {
    beh = troupe.behavior;
    c.switchTime = max(c.switchTime, troupe.switchTime);
    flags |= F_KICK;
  }

  // Load.
  var m = motion[i];
  let lk = look[i];
  let sizes = unpack2x16float(lk.size);

  var p: Particle;
  p.pos = m.pos;
  p.vel = m.vel;
  p.color = unpack4x8unorm(lk.color);
  p.size = sizes.x;
  p.index = i;

  var colorT = unpack4x8unorm(lk.colorT);
  var sizeT = sizes.y;

  var ctx: Ctx;
  ctx.dt = F.dt;

  // Substeps.
  for (var step = 0u; step < F.steps; step++) {
    let now = F.time + f32(step) * F.dt;
    ctx.time = now;
    ctx.sinceSwitch = max(now - c.switchTime, 0.0);
    ctx.firstStep = (flags & F_KICK) != 0u;
    ctx.seed = hash(i ^ hash(F.seed + step));

    let o = dispatch(beh, p, ctx, t);

    // Ease from the last applied acceleration during the switch window.
    var a = o.accel;
    if (troupe.blendTau > 0.0 && ctx.sinceSwitch < 3.0 * troupe.blendTau) {
      a = mix(m.acc, o.accel, 1.0 - exp(-F.dt / troupe.blendTau));
    }

    // A kick is added outside the blend, so it lands whole.
    if (ctx.firstStep) {
      p.vel += o.kick;
      flags &= ~F_KICK;
    }

    // Semi-implicit Euler.
    p.vel += a * F.dt;
    p.pos += p.vel * F.dt;
    m.acc = a;

    if ((o.writes & WRITE_COLOR) != 0u) {
      colorT = o.colorTarget;
    }
    if ((o.writes & WRITE_SIZE) != 0u) {
      sizeT = o.sizeTarget;
    }
  }

  // Appearance relaxes once per frame.
  let retiring = t == TROUPE_RETIRE;
  if (retiring) {
    colorT.a = 0.0;
  }

  var color = p.color;
  var size = p.size;
  if ((flags & F_SNAP) != 0u) {
    color = vec4f(colorT.rgb, color.a);
    size = sizeT;
    flags &= ~F_SNAP;
  }

  let tau = select(F.appearTau, F.retireTau, retiring);
  let k = 1.0 - exp(-f32(F.steps) * F.dt / tau);
  color = relax_color(color, colorT, k);
  size = mix(size, sizeT, k);

  if (retiring && color.a < 0.004) {
    flags &= ~F_ALIVE;
  }

  // Store.
  m.pos = p.pos;
  m.vel = p.vel;
  motion[i] = m;

  look[i] = Look(pack4x8unorm(color), pack4x8unorm(colorT), pack2x16float(vec2f(size, sizeT)));

  c.beh = (c.beh & 0xffff0000u) | beh;
  c.troupeFlags = pack_troupe_flags(t, flags);
  ctrl[i] = c;
}
