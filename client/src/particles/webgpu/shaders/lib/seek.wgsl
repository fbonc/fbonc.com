// How hard seek_target steers velocity toward the planned one, 1/s.
const SEEK_GAIN: f32 = 24.0;

// Near the target the planned speed is SETTLE_RATE · d instead: with SEEK_GAIN that's a critically damped landing
// (SETTLE_RATE = SEEK_GAIN / 4), so particles settle and stay still rather than chattering about the √ curve.
const SETTLE_RATE: f32 = SEEK_GAIN / 4.0;

// Speeding up toward the target is capped at this times `brake`, so a particle eases into its flight instead of
// leaping; slowing down isn't capped, so it never overshoots.
const LAUNCH_SHARE: f32 = 1.6;

// Flies a particle to its target and lands it there, following the target if it moves. The approach speed is
// capped at √(2·brake·d), the fastest that can still stop in the remaining distance d, so at overshoot 0 it
// never overshoots; overshoot above 0 caps the braking at brake / overshoot, so fast arrivals overshoot once.
// `curve` is how fast sideways velocity dies, 1/s: low values curve in wide. Needs ctx.hasTarget.
fn seek_target(particle: Particle, speed: f32, brake: f32, overshoot: f32, curve: f32) -> vec2f {
  let toTarget = particle.targetPos - particle.pos;
  let d = length(toTarget);
  let relVel = particle.vel - particle.targetVel;
  if (d < 1e-4) {
    return -relVel * SEEK_GAIN;
  }

  // Landing: steer the whole velocity, not just the part along `dir`, so a particle near its target can't orbit it.
  if (SETTLE_RATE * d < min(speed, sqrt(2.0 * brake * d))) {
    return (toTarget * SETTLE_RATE - relVel) * SEEK_GAIN;
  }

  let dir = toTarget / d;
  let planned = dir * min(speed, sqrt(2.0 * brake * d));
  let err = planned - relVel;
  let errAlong = dot(err, dir);
  let errSide = err - dir * errAlong;

  var accelAlong = errAlong * SEEK_GAIN;
  if (accelAlong > 0.0 && dot(relVel, dir) >= 0.0) {
    accelAlong = min(accelAlong, LAUNCH_SHARE * brake);
  }
  if (overshoot > 0.0) {
    accelAlong = max(accelAlong, -brake / overshoot);
  }

  return dir * accelAlong + errSide * curve;
}
