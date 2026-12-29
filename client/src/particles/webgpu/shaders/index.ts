import type { Behavior } from '../../core';

import assign from './assign.wgsl?raw';
import common from './common.wgsl?raw';
import field from './field.wgsl?raw';
import membership from './membership.wgsl?raw';
import lloyd from './lloyd.wgsl?raw';
import render from './render.wgsl?raw';

import simulate from './simulate/simulate.wgsl?raw';
import abi from './simulate/abi.wgsl?raw';

import blockScan from './lib/blockScan.wgsl?raw';
import color from './lib/color.wgsl?raw';
import contain from './lib/contain.wgsl?raw';
import edges from './lib/edges.wgsl?raw';
import noise from './lib/noise.wgsl?raw';
import random from './lib/random.wgsl?raw';
import scan from './lib/scan.wgsl?raw';
import seek from './lib/seek.wgsl?raw';

import arrive from './behaviors/arrive.wgsl?raw';
import drift from './behaviors/drift.wgsl?raw';
import explode from './behaviors/explode.wgsl?raw';
import oscillate from './behaviors/oscillate.wgsl?raw';
import leave from './behaviors/leave.wgsl?raw';
import relax from './behaviors/relax.wgsl?raw';

const behaviors = { drift, leave, arrive, relax, explode, oscillate } satisfies Record<Behavior['type'], string>;

const join = (...parts: string[]) => parts.join('\n');

export const membershipSource = join(common, random, edges, scan, membership, blockScan);
export const assignSource = join(common, edges, scan, assign, blockScan);
export const lloydSource = join(common, lloyd);
export const fieldSource = join(common, field);
export const renderSource = join(common, render);
export const simulateSource = join(
  common, random, color, noise, contain, edges, abi, seek, ...Object.values(behaviors), simulate,
);
