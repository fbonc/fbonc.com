import type { Behavior } from '../../core';

import common from './common.wgsl?raw';
import membership from './membership.wgsl?raw';
import render from './render.wgsl?raw';

import simulate from './simulate/simulate.wgsl?raw';
import abi from './simulate/abi.wgsl?raw';

import contain from './lib/contain.wgsl?raw';
import noise from './lib/noise.wgsl?raw';

import drift from './behaviors/drift.wgsl?raw';

const behaviors = { drift } satisfies Record<Behavior, string>;

const join = (...parts: string[]) => parts.join('\n');

export const membershipSource = join(common, membership);
export const renderSource = join(common, render);

export const simulateSource = join(common, abi, noise, contain, ...Object.values(behaviors), simulate);
