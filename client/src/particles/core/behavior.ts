export type ParamType = 'f32' | 'u32' | 'vec2' | 'vec4' | 'color' | { enum: string[] };
export type ParamValue = number | number[] | string;

export type ParamSpec = ParamType | { type: ParamType; default?: ParamValue };

export type ParamSchema = Record<string, ParamSpec>;

/** Enum values by name. */
export type Params = Record<string, ParamValue>;

export type BehaviorDef = {
  id: string;
  params: ParamSchema;

  impls: { webgpu: { wgsl: string; entry: string } };
};
