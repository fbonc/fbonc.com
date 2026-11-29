//! template: params
struct {{struct}} {
{{members}}
}

fn gen_load_{{id}}(t: u32) -> {{struct}} {
  var P: {{struct}};
{{loads}}
  return P;
}

//! template: member_none
  _unused: u32,
//! template: member_f32
  {{name}}: f32,
//! template: member_u32
  {{name}}: u32,
//! template: member_vec2
  {{name}}: vec2f,
//! template: member_vec4
  {{name}}: vec4f,

//! template: load_f32
  P.{{name}} = prm(t, {{offset}}u);
//! template: load_u32
  P.{{name}} = bitcast<u32>(prm(t, {{offset}}u));
//! template: load_vec2
  P.{{name}} = vec2f(prm(t, {{offset}}u), prm(t, {{offset}}u + 1u));
//! template: load_vec4
  P.{{name}} = prm4(t, {{offset}}u);

//! template: dispatch
fn dispatch(b: u32, p: Particle, ctx: Ctx, t: u32) -> Out {
  switch b {
{{cases}}
    default: { return behavior_fallback(p, ctx); }
  }
}

//! template: dispatch_case
    case {{index}}u: { return {{entry}}(p, ctx, gen_load_{{id}}(t)); }
