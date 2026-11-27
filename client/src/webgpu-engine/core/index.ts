// core: the backend-agnostic contract. Depends on nothing.

export type * from './contract';
export type * from './figure';
export type { Vec2 } from './math';

export type { ParamField, ParamSchema, ParamSpec, ParamType, ParamValue, Params } from './params';
export { PARAM_FLOATS, layoutParams, packParams, validateParams } from './params';

export { Emitter, type Unsub } from './emitter';
