// Behavior parameter schemas and their packing into a troupe slot's 64 floats.

export type ParamType = 'f32' | 'u32' | 'vec2' | 'vec4' | 'color' | { enum: string[] };
export type ParamValue = number | number[] | string;

/** A bare type, or a type with the value used when a caller omits the param. */
export type ParamSpec = ParamType | { type: ParamType; default?: ParamValue };

export type ParamSchema = Record<string, ParamSpec>;
export type Params = Record<string, ParamValue>;

export const PARAM_FLOATS = 64;

export interface ParamField {
  name: string;
  type: ParamType;

  /** Offset in floats from the start of the parameter block. */
  offset: number;

  width: 1 | 2 | 4;
  fallback?: ParamValue;
}

/** Lays fields out in declaration order: vec2 on 8-byte, vec4/color on 16-byte alignment. */
export function layoutParams(schema: ParamSchema): ParamField[] {
  const fields: ParamField[] = [];
  let offset = 0;

  for (const [name, spec] of Object.entries(schema)) {
    const { type, fallback } = typeof spec === 'object' && 'type' in spec
      ? { type: spec.type, fallback: spec.default }
      : { type: spec, fallback: undefined };

    const width = widthOf(type);
    offset = Math.ceil(offset / width) * width;
    fields.push({ name, type, offset, width, fallback });
    offset += width;
  }

  if (offset > PARAM_FLOATS) {
    throw new RangeError(`params need ${offset} floats; a troupe slot holds ${PARAM_FLOATS}`);
  }

  return fields;
}

/** Throws on unknown names or enum values, so mistakes surface at the call site. */
export function validateParams(fields: ParamField[], params: Params): void {
  for (const [name, value] of Object.entries(params)) {
    const field = fields.find((f) => f.name === name);
    if (!field) {
      throw new Error(`unknown param "${name}"`);
    }

    const { type } = field;
    if (typeof type === 'object' && typeof value === 'string' && !type.enum.includes(value)) {
      throw new Error(`param "${name}" must be one of ${type.enum.join(', ')}`);
    }
  }
}

/** Writes params (or their defaults) into `f32`/`u32`, two views of one buffer, starting at float `base`. */
export function packParams(
  fields: ParamField[],
  params: Params,
  f32: Float32Array,
  u32: Uint32Array,
  base = 0,
): void {
  f32.fill(0, base, base + PARAM_FLOATS);

  for (const field of fields) {
    const value = params[field.name] ?? field.fallback;
    if (value === undefined) continue;

    const at = base + field.offset;

    if (typeof field.type === 'object') {
      u32[at] = typeof value === 'string' ? field.type.enum.indexOf(value) : Number(value);
    } else if (field.type === 'u32') {
      u32[at] = Number(value);
    } else if (field.width === 1) {
      f32[at] = Number(value);
    } else {
      // Vectors; a color given as rgb gets alpha 1.
      const v = value as number[];
      for (let i = 0; i < field.width; i++) {
        f32[at + i] = v[i] ?? (field.type === 'color' && i === 3 ? 1 : 0);
      }
    }
  }
}

function widthOf(type: ParamType): 1 | 2 | 4 {
  if (type === 'vec2') return 2;
  if (type === 'vec4' || type === 'color') return 4;

  return 1;
}
