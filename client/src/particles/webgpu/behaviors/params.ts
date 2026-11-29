export type ParamType = 'f32' | 'u32' | 'vec2' | 'vec4' | 'color' | { enum: string[] };
export type ParamValue = number | readonly number[] | string;
export type ParamSpec = { type: ParamType; default?: ParamValue };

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
export function layoutParams(schema: Record<string, ParamSpec>): ParamField[] {
  const fields: ParamField[] = [];
  let offset = 0;

  for (const [name, { type, default: fallback }] of Object.entries(schema)) {
    const width = widthOf(type);
    offset = Math.ceil(offset / width) * width;
    fields.push({ name, type, offset, width, fallback });
    offset += width;
  }

  if (offset > PARAM_FLOATS) {
    throw new RangeError(`params need ${offset} floats; a troupe's parameter block holds ${PARAM_FLOATS}`);
  }

  return fields;
}

/** Throws on unknown names and wrongly shaped values, which typed callers can't send but JSON can. */
export function validateParams(fields: ParamField[], params: object): void {
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined) continue;

    const field = fields.find((f) => f.name === name);
    if (!field) {
      throw new Error(`unknown param "${name}"`);
    }
    if (!fits(field, value)) {
      throw new Error(`param "${name}" must be ${describe(field)}`);
    }
  }
}

/** Writes params (or their defaults) into `f32`/`u32`, two views of one buffer, starting at float `base`. */
export function packParams(
  fields: ParamField[],
  params: object,
  f32: Float32Array,
  u32: Uint32Array,
  base = 0,
): void {
  f32.fill(0, base, base + PARAM_FLOATS);

  for (const field of fields) {
    const value = (params as Record<string, ParamValue | undefined>)[field.name] ?? field.fallback;
    if (value === undefined) continue;

    const at = base + field.offset;

    if (typeof field.type === 'object') {
      u32[at] = field.type.enum.indexOf(value as string);
    } else if (field.type === 'u32') {
      u32[at] = value as number;
    } else if (field.width === 1) {
      f32[at] = value as number;
    } else {
      // Vectors; a color given as rgb gets alpha 1.
      const v = value as readonly number[];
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

function fits({ type, width }: ParamField, value: unknown): boolean {
  if (typeof type === 'object') return typeof value === 'string' && type.enum.includes(value);
  if (width === 1) return typeof value === 'number';
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'number')) return false;

  return value.length === width || (type === 'color' && value.length === 3);
}

function describe({ type, width }: ParamField): string {
  if (typeof type === 'object') return `one of ${type.enum.join(', ')}`;
  if (type === 'color') return 'an rgb or rgba array';

  return width === 1 ? 'a number' : `an array of ${width} numbers`;
}
