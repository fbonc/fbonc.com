// Fields as in core's Oscillate; scripts/genLayouts.ts generates its writer from this struct.
struct OscillateParams {
  frequency: f32,
  spread: f32,
  coupling: f32,
  lag: f32,
  machine: f32,
  machineFrequency: f32,
  machineSpeed: f32,
  patchiness: f32,
  speed: f32,
  pulse: f32,
  color: vec4f,
  size: f32,
}

// Reads the fields at their offsets in OscillateParams.
fn oscillate_params(troupeIndex: u32) -> OscillateParams {
  let block = troupes[troupeIndex].params;

  return OscillateParams(
    block[0].x, block[0].y, block[0].z, block[0].w,
    block[1].x, block[1].y, block[1].z, block[1].w,
    block[2].x, block[2].y, block[3], block[4].x,
  );
}

const TAU: f32 = 6.28318530718;

// Marks state.y once the phase has been given its random start.
const PHASE_SET: f32 = 7.0;

// How hard the machine current pins phases to its clock, rad/s.
const MACHINE_GRIP: f32 = 40.0;

fn oscillate_enter(particle: Particle, ctx: Ctx, params: OscillateParams, r: vec2f) -> vec2f {
  return around_view(ctx.view, r);
}

// The noise whose high ground is the machine current; slow, so its bands come and go.
fn machine_noise(pos: vec2f, time: f32) -> f32 {
  return noise2(pos * 0.0016 + vec2f(time * 0.045, -time * 0.02));
}

// Where the machine current runs, 0–1.
fn machine_strength(pos: vec2f, time: f32, params: OscillateParams) -> f32 {
  return params.machine * smoothstep(0.12, 0.32, machine_noise(pos, time));
}

// The current runs along the bands' contours, so it never piles particles up or leaves holes.
fn machine_flow(pos: vec2f, time: f32) -> vec2f {
  let e = 2.0;
  let dx = machine_noise(pos + vec2f(e, 0.0), time) - machine_noise(pos - vec2f(e, 0.0), time);
  let dy = machine_noise(pos + vec2f(0.0, e), time) - machine_noise(pos - vec2f(0.0, e), time);
  let along = vec2f(dy, -dx);

  return along / max(length(along), 1e-6);
}

// A Kuramoto oscillator per particle: its phase runs at its own rate and is pulled toward the phase of the
// particles around it (the field from local_field). Where the machine current runs, every phase is pinned to one
// fast shared clock instead, so those regions flash in identical lockstep.
fn oscillate(particle: Particle, ctx: Ctx, params: OscillateParams) -> Out {
  var o = out_default();

  let own = rand(hash(particle.index ^ 0x51ed270bu));
  var phase = particle.state.x;
  if (particle.state.y != PHASE_SET) {
    phase = rand(ctx.seed) * TAU;
  }

  let m = machine_strength(particle.pos, ctx.time, params);
  let natural = TAU * (params.frequency + params.spread * (own - 0.5) * 2.0);

  // Coupling varies in space and time, so coherence forms in places and dissolves.
  let swell = 0.5 + 0.5 * sin(noise2(particle.pos * 0.0022 - vec2f(0.0, ctx.time * 0.03)) * 4.0 + ctx.time * 0.21);
  let k = params.coupling * mix(1.0, 0.1 + 1.8 * swell, params.patchiness) * (1.0 - m);

  let field = local_field(particle.pos);
  let pull = field.y * cos(phase + params.lag) - field.x * sin(phase + params.lag);

  let clock = TAU * params.machineFrequency * ctx.time;
  let grip = MACHINE_GRIP * m * sin(clock - phase);

  phase += (mix(natural, TAU * params.machineFrequency, m) + k * pull + grip) * ctx.dt;
  phase = phase - TAU * floor(phase / TAU);

  o.state = vec2f(phase, PHASE_SET);
  o.writes |= WRITE_STATE | WRITE_PHASE;

  // Motion: a gentle curl flow, and in the machine current a fast, uniform slide along it.
  let band = offscreen_band(ctx.view);
  let bounds = vec4f(vec2f(-band), ctx.view + 2.0 * band);
  var flow = curl_noise(particle.pos * 0.0021, ctx.time * 0.03) * params.speed;
  if (m > 0.0) {
    flow += machine_flow(particle.pos, ctx.time) * params.machineSpeed * m;
  }
  o.accel = (flow - particle.vel) * FIELD_RATE + contain_accel(particle.pos, bounds, 4.0);

  // Look: each pulse brightens and swells; the machine's pulses are sharp, identical flashes.
  let beat = pow(0.5 + 0.5 * cos(phase), mix(2.0, 9.0, m / max(params.machine, 1e-3)));
  var color = params.color;
  color.a *= mix(1.0, 0.12 + 0.88 * beat, params.pulse);
  let size = params.size * mix(1.0, 0.55 + 0.9 * beat, params.pulse) * mix(1.0, 0.75, m);

  o.lookRate = mix(3.0, 45.0, smoothstep(0.0, 1.2, ctx.sinceSwitch));

  return with_look(o, color, size);
}
