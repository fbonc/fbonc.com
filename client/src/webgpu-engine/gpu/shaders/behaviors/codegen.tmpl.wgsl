// Behavior ABI codegen templates. Not WGSL on its own: each `//! template: <name>` section is a
// fragment; `{{key}}` holes take names and numbers only. The TS side picks sections and fills holes.
// Loaders read the slot's parameter block through `prm` / `prm4`, defined in simulate.wgsl.

//! template: params
struct {{struct}} {
{{members}}
}

fn gen_load_{{id}}(s: u32) -> {{struct}} {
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
  P.{{name}} = prm(s, {{offset}}u);
//! template: load_u32
  P.{{name}} = bitcast<u32>(prm(s, {{offset}}u));
//! template: load_vec2
  P.{{name}} = vec2f(prm(s, {{offset}}u), prm(s, {{offset}}u + 1u));
//! template: load_vec4
  P.{{name}} = prm4(s, {{offset}}u);

//! template: dispatch
fn dispatch(b: u32, p: Particle, ctx: Ctx, s: u32) -> Out {
  switch b {
{{cases}}
    default: { return behavior_fallback(p, ctx); }
  }
}

//! template: dispatch_case
    case {{index}}u: { return {{entry}}(p, ctx, gen_load_{{id}}(s)); }
