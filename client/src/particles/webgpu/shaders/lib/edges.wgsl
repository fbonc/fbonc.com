const EDGE_LEFT: u32 = 0u;
const EDGE_RIGHT: u32 = 1u;
const EDGE_TOP: u32 = 2u;
const EDGE_BOTTOM: u32 = 3u;

// Width of the band around the view, CSS px: new particles enter from it, and the field extends over it.
fn offscreen_band(view: vec2f) -> f32 {
  return 0.1 * max(view.x, view.y);
}

// New particles start at least this far past an edge, CSS px.
const OFFSCREEN_MIN: f32 = 16.0;

// Unit vector out through edge e.
fn edge_normal(e: u32) -> vec2f {
  switch e {
    case EDGE_LEFT: { return vec2f(-1.0, 0.0); }
    case EDGE_RIGHT: { return vec2f(1.0, 0.0); }
    case EDGE_TOP: { return vec2f(0.0, -1.0); }
    default: { return vec2f(0.0, 1.0); }
  }
}

fn nearest_edge(pos: vec2f, view: vec2f) -> u32 {
  let d = vec4f(pos.x, view.x - pos.x, pos.y, view.y - pos.y);
  var e = EDGE_LEFT;
  var nearest = d.x;

  if (d.y < nearest) {
    e = EDGE_RIGHT;
    nearest = d.y;
  }
  if (d.z < nearest) {
    e = EDGE_TOP;
    nearest = d.z;
  }
  if (d.w < nearest) {
    e = EDGE_BOTTOM;
  }

  return e;
}

// A point in the offscreen band past edge e: `along` 0–1 its length, `depth` 0–1 into the band.
fn past_edge(view: vec2f, e: u32, along: f32, depth: f32) -> vec2f {
  let d = mix(OFFSCREEN_MIN, offscreen_band(view), depth);

  switch e {
    case EDGE_LEFT: { return vec2f(-d, along * view.y); }
    case EDGE_RIGHT: { return vec2f(view.x + d, along * view.y); }
    case EDGE_TOP: { return vec2f(along * view.x, -d); }
    default: { return vec2f(along * view.x, view.y + d); }
  }
}

// A uniform point in the offscreen band all around the view.
fn around_view(view: vec2f, r: vec2f) -> vec2f {
  var u = r.x * 2.0 * (view.x + view.y);

  if (u < view.x) {
    return past_edge(view, EDGE_TOP, u / view.x, r.y);
  }
  u -= view.x;
  if (u < view.x) {
    return past_edge(view, EDGE_BOTTOM, u / view.x, r.y);
  }
  u -= view.x;
  if (u < view.y) {
    return past_edge(view, EDGE_LEFT, u / view.y, r.y);
  }

  return past_edge(view, EDGE_RIGHT, (u - view.y) / view.y, r.y);
}
