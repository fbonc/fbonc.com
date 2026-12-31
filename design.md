# WebGPU Particle Engine — High-Level Design

Nov 25, 2026 · @Felipe Bonchristiano

## Overview

One pool of up to `maxParticles` particles, at most about 4.2M. A backend-agnostic director drives it through a narrow engine contract. WebGPU is the only backend that ships.

**Goals**

- Many effects run at once on one pool: explosions, formations on DOM text, live Voronoi stipples. Any particle can do anything.
- Transitions look continuous. Velocity carries across behavior changes, and particles do not overshoot by default.
- Event-driven, forward-only time. No rewind or scrubbing.
- A standalone TypeScript engine. It reads the DOM where needed and depends on no framework.

**Non-goals**

- A WebGL backend. The contract stays implementable without compute shaders, as a check on the boundary, not as a deliverable.
- Continuous pointer input (hover fields, dragging). Discrete events such as clicks are in scope.
- Particles as body text. Text formations hand off to the real DOM text.

**Decided constraints**

- 2D only. The pool is capped at `maxParticles`, which can be at most 4,194,304; each stipple holds tens of thousands of particles.
- Every particle belongs to exactly one troupe; there is no unowned population. A slot is either free (not simulated or drawn) or holds a member. Recruiting from another troupe moves members, recruiting past what the sources hold fills free slots, and releasing frees slots.
- Particles never visibly appear or vanish. New particles enter from offscreen, where their troupe's behavior places them, and released particles leave by an exit behavior before their slots are freed. The one exception is the first fill at page load, which fades in across the view: nothing is on screen yet for it to pop against.
- The curve key used for matching is pluggable: Hilbert by default, Morton available, or ranking by an attribute.
- Stippling is live weighted Lloyd relaxation, never baked.
- Rendering uses alpha blending and SDF circles on instanced quads.

## Architecture

Everything above the engine contract is backend-agnostic, and everything below it is WebGPU. The director works only with opaque handles, commands and events. It never sees a buffer or a particle index.

&#91;embedded content: architecture · 6 parts, 1 boundary\]

Compositions reach the director as data, and the DOM adapter is the director's only route to the page. A WebGL engine could slot in beside the WebGPU one without changing anything above the contract.

## Coordinate spaces

Particles live in viewport CSS pixels. Each figure declares one of two spaces, and the GPU converts it to viewport space when it reads the targets.

| Space | Used by | Converted with | Resize | Scroll |
| --- | --- | --- | --- | --- |
| Viewport (normalized + fit mode) | Stipple compositions | Fit transform uniform for each figure | Recompute the uniform; no resample | Ignored: the stipple stays fixed on screen |
| Document (CSS px) | DOM text targets | Scroll offset uniform | Resample and rematch if layout changed | Uniform update only; no re-upload |

- Device pixel ratio is applied only in the render pass.
- A composition's fit mode is `contain` (default) or `cover`. Changing aspect ratio never distorts a stipple: the density map is transformed and relaxation redistributes the particles.
- **Known artifact:** the page scrolls on the compositor thread, while the canvas updates on requestAnimationFrame. Particles bound to document-space targets can trail the DOM by about a frame during fast scrolls. That only shows during a handoff, so the director delays a handoff while the page is scrolling fast.

## Engine contract

The director never touches particles. It works with three nouns:

- **Troupe:** a claim on part of the pool, e.g. "the gallery's particles". An opaque handle.
- **Figure:** a place particles can go: a density map plus channel maps. An opaque handle.
- **Behavior:** a way particles move. A name from the contract's fixed vocabulary, e.g. `'arrive'`, with typed params.

Every method creates one of these, tells a troupe what to do with them, or moves time and information across the boundary. Because no buffer, index or GPU type crosses this line, the backend can be swapped.

```ts
interface ParticleEngine {
  // lifecycle, time, view
  init(canvas: HTMLCanvasElement, maxParticles: number): Promise<void>;  // rejects without WebGPU
  dispose(): void;
  frame(nowMs: number): void;
  setView(v: { size: Vec2; dpr: number; scroll: Vec2 }): void;

  // nouns and pool policy
  createFigure(src: FigureSource): Promise<FigureH>;
  updateFigure(f: FigureH, patch: FigurePatch): void;  // maps, placement, bindings, grid, drift
  createTroupe(name?: string): TroupeH;
  destroyTroupe(t: TroupeH): void;

  // a troupe: who is in it, where it is headed, how it moves
  recruit(t: TroupeH, n: number, from?: TroupeH[]): void;                  // membership
  release(t: TroupeH, n?: number, exit?: Behavior): void;                  // membership; exit defaults to leave
  assign(t: TroupeH, fig: FigureH, opts?: AssignOptions): void;             // targets
  setBehavior(t: TroupeH, b: Behavior, blendMs?: number): void;            // motion

  // information flowing up
  on(e: 'arrived', cb: (t: TroupeH, frac: number) => void): Unsub;
  on(e: 'converged' | 'timeout', cb: (t: TroupeH) => void): Unsub;
  on(e: 'deviceLost' | 'deviceRestored', cb: () => void): Unsub;
}

type AssignOptions = {
  match?: 'hilbert' | 'morton' | { attr: string }; // default 'hilbert'
  arrival?: { frac: number; eps: number; timeoutMs: number };
};

// The behavior vocabulary: every backend implements all of these. One value says how particles move and
// how they look while they do, e.g. { type: 'leave', speed: 900 }; an omitted color or size means particles
// keep theirs. The blend time is not part of it: it belongs to the switch, not to the motion.
type Behavior = Leave | Explode | Arrive /* | … */;

type Leave = { type: 'leave'; speed?: number };
type Explode = { type: 'explode' /* … */ };
type Arrive = { type: 'arrive' /* … */ };
```

**Why each method exists**

| Method | What it does | Why it can't be folded into something else |
| --- | --- | --- |
| `init` / `dispose` | Get the GPU device (async, so it returns a promise; rejects without WebGPU); allocate room for maxParticles; compile every behavior into the simulate shader | maxParticles is the hard cap that track budgets are checked against. Behaviors are known up front because compiling is the expensive step, and paying it at load keeps the first run of a transition from stuttering |
| `frame` | Read back events, encode one frame, submit | The host owns the clock, so the director tick and the engine frame run in one requestAnimationFrame callback, in a fixed order. Tests can step time by hand |
| `setView` | Viewport size, device pixel ratio, scroll | The engine never reads the DOM. The adapter pushes these in, and scroll keeps document-space targets aligned |
| `createFigure` | Upload final density and color maps with their placement | Figures are the only kind of target. Stipples and text both go through it |
| `updateFigure` | Replace maps, or change placement, bindings, grid or drift rate on a live figure | Editor previews and the slow outward drift. Particles keep relaxing toward the new figure instead of restarting |
| `createTroupe` / `destroyTroupe` | Claim or free a troupe slot; destroying needs the troupe empty, so members always leave through `release` | The director's only unit of ownership. It refers to "the gallery" instead of particle indices, which is what makes the backend swappable |
| `recruit` | Add n members taken from other troupes in order; the rest are new particles, entering from offscreen where the troupe's behavior places them | Membership. A burst from a click needs particles and no figure |
| `release` | n members (default all) leave by an exit behavior; their slots become free once they're out of view | Membership. Shrinks a troupe or ends a handoff; the troupe stays reusable. Takes a behavior because leaving particles have no troupe whose behavior could move them |
| `assign` | Give every member one target sampled from a figure, matched by curve order | Targets. The one expensive operation; it changes neither membership nor motion |
| `setBehavior` | Change how the troupe moves | Motion. `explode`, `leave` and `oscillate` ignore targets; `arrive` and `relax` use them |
| `on` | Subscribe to `arrived` / `converged` / `timeout` / device events | The only route for information back to the director, which keeps it GPU-blind |

**Cut from the earlier draft**

- `createPointSet`: nothing used it once text became glyph figures. Add it back if explicit point targets (e.g. a sampled SVG path) are ever needed.
- `setFieldTransform`: folded into `updateFigure`.
- `registerFilter`, the filter chain and the tone curve: image processing is authoring, so it belongs to the editor. The engine takes final maps; see Figure and parameter types.
- The count argument on `release`: restored once membership became its own concern.
- `registerBehavior`, behavior handles and behaviors as WGSL plugins: nothing injects shader code at runtime, so behaviors are a vocabulary in the contract that every backend implements. The host names a behavior and passes typed params; it never sees WGSL. Live WGSL editing, if ever needed, is a backend feature.
- `setAmbient` and the ambient population: unowned particles are free slots, neither simulated nor drawn. Background particles are an ordinary troupe running a behavior without targets, such as `oscillate`.
- Spawn origins (rect, disc, figure): particles never visibly appear, and where a new particle starts belongs to how it moves, so each behavior places its own new particles. Entering one way and settling into another is a troupe changing behavior over time, or newcomers recruited through a second troupe.

**Also cut:** `impulse`. A kick is now a behavior (`explode`) that applies its Δv on its first substep, so kicks are as open-ended as any other behavior, and the contract loses a method and a closed enum.

**Added for membership:** `recruit`'s list of source troupes. Moving members from one troupe to another is `recruit` with the other troupe as a source.

**Timing of events.** `arrived` fires once per assignment, when the arrived fraction crosses `arrival.frac`; `timeout` fires when it doesn't cross in time. `converged` fires when `relax`'s 95th-percentile distance to the centroids falls below its threshold. All events arrive 1–3 frames late, through the readback ring.

**Three independent concerns.** Membership (`recruit`, `release`), targets (`assign`) and motion (`setBehavior`) never imply each other. A click shockwave is `recruit` from the background plus `setBehavior(explode)` centred on the click, with no figure at all. Exploding a held stipple is `setBehavior(explode)` alone. Commands from one director tick are applied together, in order, before that frame's simulate pass, so `recruit` + `assign` + `setBehavior` in one tick act as a single step with no in-between frame.

## Figure and parameter types

A figure is final maps plus a placement. The engine does no image processing: compositions arrive with maps the editor already baked, and text arrives as a glyph mask the DOM adapter rasterized. Both use the same shape.

```ts
type FigureSource = {
  density: ImageBitmap;                       // final density: red channel, or alpha for glyph masks
  color?: ImageBitmap | [number, number, number, number];  // a map, or one solid color (a glyph's CSS color)
  placement: FigurePlacement;
  bindings?: Binding[];
  grid?: number;                              // relax grid override; engine picks by default
};

type FigurePlacement =
  | { space: 'viewport'; transform: { x: number; y: number; scale: number; rotation: number; fit: 'contain' | 'cover' } }
  | { space: 'document'; rect: { x: number; y: number; w: number; h: number } };  // document CSS px

type Binding = {
  from: 'density' | 'color' | 'luma';
  to: 'size' | 'color' | 'alpha';
  curve?: [number, number][];                 // piecewise-linear; identity by default
};

type FigurePatch = {
  density?: ImageBitmap;                      // replace maps; particles keep relaxing toward them
  color?: FigureSource['color'];
  placement?: FigurePlacement;
  bindings?: Binding[];
  grid?: number;
  drift?: { scaleRatePerSec: number };        // spread out from the figure's origin, sparse parts fastest
};
```

- **Density is final.** Filters, tone curves and any other shaping happen before `createFigure`. The engine only samples the map.
- **Loading is the host's job.** The engine takes `ImageBitmap`s, never URLs; the director fetches composition assets, as the adapter reads the DOM.
- **Compositions.** A composition asset is a figure's maps and placement plus two director-level fields: `count` (the troupe size to use) and `hold` (the drift rate of its sparsest parts while held). See Editor.

## GPU state

Each particle takes 44 bytes, split across three buffers so each pass binds only what it reads: about 11 MB at 250k, 185 MB at the 4.2M maximum.

| Buffer | Field | Type | Bytes |
| --- | --- | --- | --- |
| Motion | position, velocity | vec2f ×2 | 16 |
| Motion | last applied acceleration | vec2f | 8 |
| Appearance | current color, target color | unorm8x4 ×2 | 8 |
| Appearance | current size, target size | f16 ×2 | 4 |
| Control | behavior, spare | u16 ×2 | 4 |
| Control | switch time | f32 | 4 |
| Control | troupe slot, flags (alive, arrived) | u16 ×2 | 4 |
| Control | target index | u32 | 4 |

**Shared tables**

- **Troupe slots** (max 64, shared with releases: each release runs its exit behavior in a slot of its own until its particles are surely gone). Each slot holds a parameter block of 64 floats, its target range in the target arena, an optional figure binding, and its counters: arrived, total, and a 32-bin log histogram of distance to target or centroid. The 95th percentile is read off the histogram on the CPU.
- **Target arena.** One growable buffer of targets, each a vec2 plus channel values. Each sampled figure occupies a range of it. Ranges are freed when no troupe references them.
- **Figures.** For each figure: a density texture and channel textures. For each relaxing troupe: a jump-flooding site texture and centroid accumulators, three i32 per particle (Σx, Σy, Σw) in fixed point.

**Capacity.** Buffers are allocated once, for `maxParticles`: 44 B a particle, about 11 MB at 250k, so growing on demand isn't worth its machinery. The ceiling, 4,194,304, is the membership pass's block scan: one workgroup of 256 threads totals 64 blocks each, of 256 slots. At that size the largest buffer (motion, 24 B a particle) is about 100 MB, under WebGPU's default 128 MB storage binding limit; going past it would need a third scan level and a raised device limit. A free list hands out the lowest free index first, so live particles cluster at low indices. Simulate and render run only up to the high-water mark, through indirect arguments, so free capacity costs memory but no time.

**Particle states.** Free: alive flag clear, skipped by every pass. Member: in a troupe, running its behavior. Leaving: released, flagged, running its release's exit behavior; freed once out of view. One that is still in view after 8 s fades out where it is, so a slow or misdirected exit can't hold a slot forever. The GPU frees a leaving particle on its own; the CPU learns of it through readback, which counts the live particles by the troupe row each belongs to (see Frame pipeline).

## Motion model

Every behavior returns an acceleration, and only the integrator writes position. That single rule keeps position and velocity continuous across any behavior switch.

**Behavior output.** An acceleration, plus an optional target color and target size. A behavior may write appearance targets every frame, which covers colors and sizes that keep changing. Behaviors also take appearance in their params where it fits (e.g. explode's color and size); for a troupe with no figure, that is the only source of color and size.

**Switch blending.** Each particle stores its last applied acceleration. For `blendMs` after its own switch time, the applied acceleration eases from that stored value toward the new behavior's output: `a = mix(a_last, a_new, 1 − e^(−dt/τ))`, with τ derived from `blendMs`. Only the current behavior is evaluated. This also covers particles that change behavior by changing troupe (`recruit`, `release`), where there is no single previous behavior to re-run. A first-step kick (`explode`) is added outside the filter, so it lands whole.

**Integration.** Semi-implicit Euler at a fixed 1/120 s step, using an accumulator capped at 4 substeps per frame. Steps that don't run are dropped, never stretched, so a dropped frame cannot inject energy or overshoot.

**Arrive with a braking envelope.** Split velocity into a radial part toward the target and a tangential part. The tangential part decays, so particles curve in. The radial speed is limited to the fastest speed that can still stop within the remaining distance d:

```latex
v_{r,\max} = \sqrt{2\, a_{\text{brake}}\, d}
```

The overshoot parameter o ∈ \[0, 1\] caps the braking force for particles arriving too fast. At o = 0 braking is uncapped: particles never overshoot, but fast arrivals show a brief hard stop. At o = 1 braking is capped at a\_brake: fast arrivals overshoot once and settle. Formations that settle (text, stipples) use 0; about 0.3 suits a shape that should land with visible weight, such as a logo.

**Controlling the path to a target.** `assign` decides only where each particle goes; how it gets there belongs to the troupe's behavior, like any other motion. The target is plain data on the particle (`particle.target`, valid when `ctx.hasTarget`), so any behavior can read it, not only `arrive`. There are three ways to shape the flight:

- **Arrive's params.** Besides the braking acceleration, the overshoot cap and how fast the tangential part decays (how much particles curve in), arrive takes:
  - `swirl`: a tangential push around the target, so particles spiral in.
  - `wander`: noise that fades as the particle nears its target, so the flight looks organic and the landing stays clean.
  - `stagger`: delays each particle's start. Targets are matched in curve order, so a particle's target index says where it sits along the figure; delaying by it sweeps the figure in as if drawn, nearly for free. Delaying by distance instead sends a wave out from the centre.
  - `color` and `size`, as in every behavior.
- **Other target-aware behaviors**, when params aren't enough: `orbit` around the target, a flow that follows curl noise while pulled toward its target, `relax` for stipples. Each is one more file in `shaders/behaviors/`. The braking envelope lives in a shared helper, `seek_target()` in `shaders/lib/`, so every target-aware behavior lands cleanly and adds only its own character on top.
- **Sequencing.** `setBehavior` with `blendMs` chains them: `explode`, then a slow `oscillate`, then `arrive`; or a loose arrive that switches to a tight one near the end. Switch blending keeps every handoff smooth.

**Changing the motion during the flight.** A behavior runs every step with the particle's full state, so arrive can move a particle differently early, mid-flight and near landing. What it needs is each particle's progress: distance alone doesn't say whether a particle is early or late in its flight, since every particle starts at a different distance. So the match step also records the distance at the moment of matching in the particle's target entry, and the behavior computes `progress = 1 − d / startDistance`, from 0 at the start to 1 at landing, per particle. Time since the switch (`ctx.sinceSwitch`) and the place along the figure (`order`) are there too.

- **Params shaped by progress** (first). A style param gets a shape over the flight instead of one value: `wander` peaks mid-flight and is zero at landing, so the flight is loose and the landing precise; `swirl` is strong early and straightens out near the target; speed ramps up, cruises, then hands over to braking. In the shader each term is scaled by a small curve of progress, e.g. `sin(π · progress)` for a mid-flight peak, set from params like `wander: 0.4, wanderPeak: 0.5`.
- **A behavior inside arrive** (later). `arrive({ via: { type: 'oscillate', speed: 60 }, handoff: 0.7 })` moves like oscillate for the first 70% of the flight, then blends into the landing, so any non-target behavior becomes an en-route style without a new target-aware behavior for each. WGSL forbids recursion, so arrive can't call `dispatch` (which calls arrive); it needs a second, smaller switch over the behaviors that don't use targets. The nested behavior's params share the row's 64 floats.

This differs from sequencing with `setBehavior`, which switches a whole troupe at once, on a CPU timer. Progress-based control changes each particle's motion at its own point in its flight, so a particle that started close lands while a far one is still mid-flight.

`assign`'s `match` option changes who goes where, which changes how the paths look, but never how particles move. The first build is arrive with braking, overshoot, curving and `stagger`, plus `seek_target`, with `startDistance` recorded by the match step; `swirl` and `wander`, shaped by progress, follow once the basics feel right, and `via` after that.

**Arrival flag.** Set when the particle is within eps of its target and slower than v\_min. The particle stays under `arrive` afterwards; there is no snap, so nothing pops.

**Appearance.** Color and size relax toward their targets: `x += (x_t − x) · (1 − e^(−dt/τ))`. Color is interpolated in OKLab and stored as sRGB unorm. Coupling to arrival is an opt-in parameter of arrive that scales τ with distance to the target.

**Behaviors**

The vocabulary is part of the contract: core declares each behavior's name and params, and every backend implements all of them. Its defaults are part of what it means, so they live in core too (`BEHAVIOR_DEFAULTS`, the one value core holds besides types); color and size have none, since left out they mean keep. Adding a behavior is a type and its defaults in core, a WGSL file, a dispatch case and a dispatch id in `state/troupeTable.ts`; the compiler checks that the defaults cover every param but the look, that every behavior has an id, and that its WGSL params struct has the same fields as its core type. Appearance is a behavior's output like acceleration: it may set a fixed color and size from its params, compute them from position, speed or time, or leave them alone. Besides the vocabulary, the engine has a fallback, −k·v, for a troupe with no behavior set. Every behavior also places its own new particles, through an `enter` function: leave and oscillate anywhere around the view, arrive (later) past the edge nearest each target.

| Behavior | Acceleration | Typical use |
| --- | --- | --- |
| `arrive` | Braking envelope toward the target | Formations, text |
| `drag` | −k·v | Bringing particles to rest without a target |
| `explode` | On its first step, returns a kick (radial, directional or random Δv); then −k·v. Color and size come from its params | Explosions; a one-frame explode before relax gives knock-back on a held stipple |
| `attract` | Toward a point with falloff, plus drag | Implosion |
| `leave` | Toward the nearest edge and out; keeps appearance | The default exit |
| `relax` | Soft `arrive` toward the particle's live Voronoi centroid, plus short-range separation for particles that lost their cell | Held stipples |
| `oscillate` | Kuramoto oscillators: each particle pulses at its own rate, and its phase is pulled toward the neighbourhood's mean phase, read from a phase field that a pass averages into a grid each frame. A machine current pins phases to one fast clock where it runs, and those particles slide all one way. The pulse sets size and brightness; the motion is a gentle flow | The entry field |

## Behavior ABI (WebGPU backend)

A backend detail, not part of the contract. In the WebGPU backend a behavior is a WGSL file in `shaders/behaviors/`: a params struct, a loader for it, an `enter` function that places a new particle, and one pure motion function. The engine does everything around it: loading the particle, the dispatch switches, easing and integration.

```wgsl
// Provided by the engine to every behavior.
struct Particle {
  pos: vec2f,          // viewport CSS px
  vel: vec2f,          // px/s
  color: vec4f,        // current appearance
  size: f32,
  target: vec2f,       // assigned target, viewport px; valid if ctx.hasTarget
  centroid: vec2f,     // live Voronoi centroid; valid if ctx.hasCentroid
  index: u32,
}

struct Ctx {
  dt: f32,             // fixed step, 1/120 s
  time: f32,           // seconds since init
  sinceSwitch: f32,    // seconds since this particle's behavior switch
  view: vec2f,         // viewport size, CSS px
  firstStep: bool,
  hasTarget: bool,
  hasCentroid: bool,
  hasFigure: bool,
  troupeCenter: vec2f, // members' mean position, previous frame
  seed: u32,           // per particle and step; pass to rand()
}

struct Out {
  accel: vec2f,        // eased during the switch window
  kick: vec2f,         // added to velocity once, never eased
  colorTarget: vec4f,
  sizeTarget: f32,
  writes: u32,         // WRITE_COLOR | WRITE_SIZE
}

// Example: `orbit`, laid out as { center: vec2, speed: f32, pull: f32 }.
fn orbit(p: Particle, ctx: Ctx, P: OrbitParams) -> Out {
  var o = out_default();
  let r = p.pos - P.center;
  let t = vec2f(-r.y, r.x) / max(length(r), 1e-3);
  o.accel = t * P.speed - r * P.pull - p.vel * 0.8;
  return o;
}
```

- **Pure.** A behavior declares no bindings, touches no storage and uses no atomics. It may call the ABI, `sample_figure(channel, pos)` (valid if `ctx.hasFigure`), and the shared helpers in `shaders/lib/`.
- **Shared code.** `shaders/common.wgsl` describes only the memory every pass shares: the particle and troupe structs, the flags and their accessors. Reusable code lives in `shaders/lib/`, one file per topic: `color` (sRGB, linear and OKLab), `random` (`hash`, `rand`), `noise` (curl noise), `contain` (a soft wall), `edges` (the offscreen band and points past the edges) and `scan` (prefix sums across a workgroup). `shaders/index.ts` joins each `lib/` file into the programs that use it: membership takes `random`, `edges` and `scan`; simulate takes all but `scan`; render takes none. The membership pass's two counting rounds stay in `membership.wgsl` because they read its own buffers; standard WGSL cannot pass a storage buffer to a shared function, so `lib/scan.wgsl` holds the part that needs none, the scan within one workgroup. `assign`'s member gathering will build its own rounds on it.
- **Params.** The params struct is the layout. `state/troupeTable.ts` fills core's defaults in, writes a missing color or size as a negative marker that the shader reads as keep, and writes the result into the troupe row with the struct's generated writer (see Layouts generated from WGSL). The WGSL loader (`orbit_params(t)`) sits under its struct and reads each field at its offset in the row's `array<vec4f, 16>`; it is the one place still kept in step by eye, next to the struct it reads. The compiler checks that the struct and core's type have the same fields. Params that arrive untyped (from JSON) are validated by the director, at that boundary.
- **Names.** The entry point is named after the behavior. All behaviors share one module, so their helper names must not collide.
- **Dispatch.** The simulate shader is the ABI, the helpers, every behavior, and a hand-written `switch` on behavior ID (matching `BEHAVIOR_IDS` in `state/troupeTable.ts`) that loads params and calls the entry. It is built once, in `init`; a compile error fails `init`, like any other shader bug.
- **Kicks.** `explode` returns its Δv in `kick` when `ctx.firstStep` is true, then −k·v as `accel`, and writes color and size from its params.

## Frame pipeline

Each engine.frame call delivers events and flushes commands on the CPU, then encodes one command buffer with up to four compute stages and one render pass. Nothing ever waits on the GPU.

Every other engine method only queues a command; `frame` is the only call that does GPU work. The host page owns the loop:

```ts
function loop(now: number) {
  director.tick(now); // timers fire; event handlers issue commands (queued)
  engine.frame(now);  // apply queued commands, simulate, render, start readback
  if (running) requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
```

Events read back during one `frame` are delivered at the start of a later frame, before that frame flushes commands, so the director's reaction applies in the same frame it is made. Pausing (hidden tab, canvas offscreen) means not calling the loop; tests call `director.tick` and `engine.frame` with hand-picked times.

1. **Events, then commands.** Drain whichever readback buffers are ready and fire `arrived` / `converged` / `timeout` callbacks; director handlers may queue commands. Then flush every queued command and uniform in a single `writeBuffer`.
2. **Assignment jobs** (only on frames with a pending `assign`). Generate keys, radix-sort, match, and write target indices; see Matching and allocation.
3. **Figure passes** (for each relaxing troupe). Jump-flooding Voronoi, then centroid accumulation; see Live stippling. Every frame while converging, every 4th frame once converged. These passes read the previous frame's positions, which is fine at this rate of drift.
4. **Simulate.** One dispatch up to the high-water mark, 256 threads per workgroup, with the substep loop inside the shader. Per particle: switch on behavior ID, blend during the switch window, integrate, relax appearance, test arrival, and `atomicAdd` into the slot's counters and histogram.
5. **Readback.** Copy slot counters into the next of three staging buffers and call `mapAsync`. Results arrive 1–3 frames later and feed step 1. Built so far: the simulate pass, which already visits every particle, counts the ones still alive at the end of the frame, grouped by the troupe row stored in each particle's `ctrl` (each workgroup totals its own first, then adds once per row), and `engine/readback.ts` copies the 64 counts out. The CPU uses them two ways. The alive total replaces its own estimate, plus the spawns sent since that frame, so freed slots are reused as soon as they're seen. And an exit row is freed once a readback taken after its release counts none of its particles. A frame that runs no simulate steps takes no readback, and a frame that finds all three staging buffers still in flight skips its copy.
6. **Render.** `drawIndirect`: instanced quads using vertex pulling from the motion and appearance buffers. The vertex shader collapses dead or fully transparent particles to degenerate quads. The fragment shader draws an SDF circle with premultiplied alpha.

**Uber-shader.** Every behavior is compiled into one simulate shader that switches on behavior ID. If branch divergence ever shows up in profiles, sort particles by behavior and dispatch per range with `dispatchWorkgroupsIndirect`; the contract does not change.

## Matching and allocation

`assign` gives every current member of a troupe one target from a figure. It sorts the members and the targets along the same curve and pairs them by rank. It never changes membership or behavior. Everything runs on the GPU, from live positions, so retargeting mid-flight is the normal case.

1. **Membership comes first, in its own calls.** `recruit(t, n, from)` takes members from the listed troupes in order; whatever they can't supply are new particles in free slots. A recruit comes up short only at maxParticles, which track budgets prevent.
   - From another troupe: if an `assign` for the same troupe is queued in the same tick, first take the source's members inside that figure's bounds expanded by 25%; then take the rest as a random sample: the first by slot, since slot order is unrelated to position. Recruits take on their new troupe's behavior, blended, and its appearance as they fly in.
   - New particles start at rest in the offscreen band (10% of the view's larger side), where their troupe's behavior's `enter` puts them, and the behavior brings them in. The membership pass only claims the slots; the particle's first simulate step places it, since that needs the behavior's params. Before the first frame nothing is on screen, so the first fill instead fades in uniformly across the view and its band.
   - `release(t, n, exit)` moves a random sample of n members, so the remainder stays spatially uniform, into a troupe slot of the release's own, running `exit` (default `leave`). They are freed once out of view.
2. **Targets.** Importance-sample M points from the figure's density, where M is the troupe's current size: a prefix sum over rows, then over columns, then inverse-CDF lookup with stratified jitter. The samples already have about the right density, so relaxation only makes local corrections.
3. **Keys.** Gather the troupe's members by stream-compacting particle indices on troupe slot. Quantize members and targets to 16 bits per axis over the bounding box of both together; they must share one quantization. The key is a 32-bit Hilbert index (default) or Morton index. An attribute key ranks by a channel value (e.g. luminance), so dark dots stay dark dots.
4. **Sort.** LSD radix sort on (key, index) pairs, 4 bits per pass × 8 passes, run for both members and targets.
5. **Match.** Member at rank i gets target at rank i. Write the target index, and copy the target's channel values into the particle's appearance targets so color and size change during the flight. Clear the arrived flag and arm the arrival counter. The behavior is untouched: `arrive` and `relax` read the new targets on the next substep.

**Known weakness.** Rank matching from a scattered cloud, such as just after an explosion, can produce long paths that cross each other. Fix only if it shows: a few odd–even passes that swap matches between neighbors within a window of w ranks whenever the swap lowers total squared distance. Each pass is O(n) and parallel.

## Live stippling

Stipples are damped weighted Lloyd relaxation running live on the GPU. Each run lands in a different local optimum, but every run gives the same overall look for a given figure. One kernel serves compositions, glyph masks and the editor preview.

**Figure.** A final density map plus channel maps, with its channel bindings and a placement. Sources: a composition baked by the editor, or a glyph mask from the DOM adapter.

**One relaxation run, for each relaxing troupe**

1. **Seed.** Clear an R×R site grid in the figure's local frame. Each particle writes its index into its grid cell; on collision the lowest index wins (atomicMin), which keeps runs deterministic. A particle that lost its cell gets no centroid this run, keeps its previous relax target, and is pushed off its neighbour by relax's separation term.
2. **Jump flooding.** log₂R passes (10 at 1024²) plus one extra pass for accuracy. Each grid cell then knows its nearest site.
3. **Accumulate.** Every cell with ρ > 0 adds ρ·(x − site) and ρ to its site with integer atomics, in fixed point. Measuring offsets from the site keeps the sums inside i32.
4. **Centroid.** centroid = site + Σρ(x − site) / Σρ becomes the particle's `relax` target. A cell with zero mass steers toward the nearest pixel that has mass, read from a distance field over the density's support that is built once per figure.
5. **Bindings.** Sample the channel maps at the particle and write its appearance targets. Size from density is how dots get their weight. Color, and any later channel, use the same route.
6. **Histogram.** Log each particle's distance to its centroid into the slot histogram, which drives `converged`.

**Damping.** Particles never jump to their centroids. `relax` is a soft `arrive` toward them, so a particle's motion stays continuous even when its centroid moves a lot.

**Grid resolution.** Choose R so each Voronoi cell covers at least \~16 grid pixels, capped at 1024² (2048² where the GPU allows). 30k particles on 1024² gives about 35 pixels per cell. A composition may pin R; otherwise the engine chooses it.

**Spread outward.** While a stipple holds, `updateFigure` sets a drift rate and the image spreads out from the figure's origin: the dots in its sparsest parts move away from each other at that rate, and those in its densest parts at 8% of it (`DENSE_DRIFT` in `common.wgsl`), so dark masses stay almost still while the light parts around them open up. Each target carries its `spread`, 0 to 1, from the density where it was sampled, relative to the map's densest and sparsest cells; the figure carries the drift it has built up, and `project` scales each target out by it at its own rate. Because the spread happens where targets meet the view, relaxation is untouched: the stipple stays even in the map's own frame, and nothing pulls the spreading back, so the motion is steady. A new placement undoes it. The site's gallery spreads its sparsest parts 2% a second (`DRIFT` in `site/gallery.ts`) for the 10 s each image holds.

**Tone curve.** In 2D, a converged weighted stipple puts dot density in proportion to √ρ. The editor therefore bakes density as ρ² by default, so its sliders change dot density linearly. The engine applies no curve of its own.

**Determinism.** Integer atomics are order-independent, so a run depends only on where the particles started. All variation between runs comes from where particles were when the assignment began.

## Director

The director is a set of parallel tracks. Each track is a small state machine that drives one troupe, its share of the pool. Tracks never share states, so two independent effects with three states each stay two machines with three states, not one machine with nine.

**States.** A state has entry actions and exit triggers.

- **Actions:** engine commands (`recruit`, `release`, `assign`, `setBehavior`, `updateFigure`) and DOM adapter calls (sample, crossfade, set opacity).
- **Triggers:** engine events (`arrived`, `converged`, `timeout`), DOM events forwarded by the adapter (visibility, click, route, custom), timers, and `director.send(event)` from the host page.

**Transitions are phase lists.** Explode, implode or morph is a short sequence of substates, each with actions and an exit trigger. They are authored as data, so a new transition needs no engine changes.

**Budgets.** Each track declares a particle budget. When definitions load, the director checks that the budgets sum to at most `maxParticles`. That makes allocation predictable without the director ever seeing particle indices.

**Text handoff (assign, then crossfade).**

1. The adapter samples the element into a glyph figure. In one tick, the troupe recruits (from a background troupe if the page has one, else by spawning), is assigned to the figure and switches to `arrive`. On arrival it runs `relax` briefly so coverage is even.
2. On `converged`, the adapter fades the DOM text in over 300 ms while particles fade their alpha target to 0.
3. After the crossfade, `release` sends the particles offscreen. A page with a background troupe recruits them back into it instead.

Dissolving runs the same steps up to the crossfade, then fades the DOM text out instead of in and switches the particles to `explode`.

The full track syntax and three worked tracks (the stipple gallery, a click burst, a headline handoff) are in Track language below.

## Track language

A track is a plain object: states, transitions and actions are data, and a transition may be a JS handler when it needs event data. Each track owns exactly one troupe, created when the track loads.

```ts
type Track = {
  name: string;
  budget: number;                              // max members of its troupe
  figures?: Record<string, FigureProvider>;    // built before the track starts
  initial: string;
  states: Record<string, State>;
};

type FigureProvider =
  | { composition: string }                    // URL of a composition JSON
  | { text: string }                           // name of a bound DOM element
  | { list: FigureProvider[] };                // cycled with { list, advance }

type FigureRef = string | { list: string; advance?: boolean };

type State = {
  enter?: Action[];
  exit?: Action[];
  on?: Partial<Record<Trigger, string | Handler>>;  // target state, or a handler
};

type Trigger =
  | 'arrived' | 'converged' | 'timeout'                 // this track's troupe only
  | `after:${number}`                                    // ms since entering the state
  | `click:${string}` | `visible:${string}` | `hidden:${string}`
  | `custom:${string}`;                                  // from director.send

type Handler = (e: DirectorEvent) => string | { goto?: string; actions?: Action[] };

type Action =
  | { size: number; from?: string[] }                    // recruit (from other tracks, by name) or release to reach size
  | { assign: FigureRef; match?: AssignOptions['match']; arrival?: AssignOptions['arrival'] }
  | { behavior: Behavior; blendMs?: number }
  | { release: number | 'all'; exit?: Behavior }
  | { patch: FigureRef; with: FigurePatch }
  | { crossfade: string; dir: 'in' | 'out'; ms: number }  // DOM adapter
  | { opacity: string; value: number };                   // DOM adapter
```

**Semantics**

1. **Load.** The director creates one troupe per track and checks that the budgets fit in `maxParticles`. It builds every figure the track lists, then enters `initial`. Async work (fetching compositions, sampling text) happens only here and on `layoutChanged`, never inside a transition.
2. **Transition.** Run the old state's `exit`, cancel its `after:` timers, then run the new state's `enter` in order. Every action of one transition is issued in the same tick, so it lands in one frame. A transition to the current state re-runs `enter`, which is how cycles repeat.
3. **Routing.** Engine events go to the track that owns the troupe. DOM and custom events go to every track whose current state lists that trigger. Events nothing listens for are dropped.
4. **Handlers.** A handler returns a target state name, or `{ goto, actions }`. Its actions run after `exit` and before the target's `enter`. Without `goto`, its actions run in place. A handler that throws is logged, and the track stays in its state.
5. **Layout changes.** On `layoutChanged` for a bound element, the director re-samples every `text` figure built from it. If the troupe's last `assign` used that figure, it re-assigns with the same options, rematching from live positions.
6. **Reduced motion.** With `prefers-reduced-motion`, a `behavior` action whose behavior is `explode` or `attract` is skipped, `oscillate` slows, and `arrive` runs with a very short blend so formations snap into place over a crossfade.

**Example: the stipple gallery**

```ts
director.track({
  name: 'gallery', budget: 60_000,
  figures: { gallery: { list: [{ composition: '/c/portrait.json' }, { composition: '/c/hands.json' }] } },
  initial: 'in',
  states: {
    in:   { enter: [{ size: 30_000 },                       // first cycle: enters from offscreen
                    { assign: { list: 'gallery', advance: true }, match: 'hilbert' },
                    { behavior: { type: 'arrive', overshoot: 0 } }],
            on: { arrived: 'hold', timeout: 'hold' } },
    hold: { enter: [{ behavior: { type: 'relax' } },
                    { patch: { list: 'gallery' }, with: { drift: { scaleRatePerSec: 0.004 } } }],
            on: { 'after:8000': 'out' } },
    out:  { enter: [{ behavior: { type: 'explode', kind: 'radial', speed: 900, k: 1.5 } }],
            on: { 'after:700': 'in' } },
  },
});
```

**Example: a click shockwave** (the handler passes the click position explicitly)

```ts
director.track({
  name: 'sparks', budget: 4_000, initial: 'idle',
  states: {
    idle:  { on: { 'click:hero': (e) => ({ goto: 'burst', actions: [
               { size: 2_000, from: ['background'] },
               { behavior: { type: 'explode', kind: 'radial', center: e.position, speed: 600,
                             color: [1, 0.8, 0.3, 1], size: 2 } },
             ] }) } },
    burst: { on: { 'after:1500': 'idle' }, exit: [{ release: 'all' }] },
  },
});
```

**Example: a headline handoff**

```ts
director.track({
  name: 'headline', budget: 12_000,
  figures: { title: { text: 'headline' } },
  initial: 'hidden',
  states: {
    hidden:  { enter: [{ opacity: 'headline', value: 0 }], on: { 'visible:headline': 'form' } },
    form:    { enter: [{ size: 8_000 }, { assign: 'title' }, { behavior: { type: 'arrive' } }],
               on: { arrived: 'settle', timeout: 'settle' } },
    settle:  { enter: [{ behavior: { type: 'relax' } }], on: { converged: 'handoff', 'after:1500': 'handoff' } },
    handoff: { enter: [{ crossfade: 'headline', dir: 'in', ms: 300 },
                       { behavior: { type: 'relax', alpha: 0 } }],
               on: { 'after:300': 'shown' } },
    shown:   { enter: [{ release: 'all' }] },
  },
});
```

## DOM adapter

The adapter is the only module that touches the DOM. It turns elements into figure sources and DOM events into director events. The director calls it, and the engine never imports it.

**Binding elements.** The page binds elements from code, by name. Names are the only vocabulary tracks use (`click:hero`, `{ text: 'headline' }`); the adapter never scans the DOM.

```ts
interface DomAdapter {
  bind(name: string, el: Element, opts?: { text?: boolean; events?: ('click' | 'visible')[] }): void;
  unbind(name: string): void;
  sample(name: string): Promise<FigureSource>;   // glyph mask from the element's current layout
  crossfade(name: string, dir: 'in' | 'out', ms: number): Promise<void>;
  setOpacity(name: string, value: number): void;
  onEvent(cb: (e: DomEvent) => void): Unsub;      // wired to the director
  onView(cb: (v: { size: Vec2; dpr: number; scroll: Vec2 }) => void): Unsub;  // wired to engine.setView
}

type DomEvent =
  | { type: 'click'; name: string; position: Vec2 }        // viewport CSS px
  | { type: 'visible' | 'hidden'; name: string; ratio: number }
  | { type: 'layoutChanged'; name: string }
  | { type: 'scroll'; y: number; velocity: number };       // used to delay handoffs

// page setup
const adapter = createDomAdapter();
adapter.bind('headline', document.querySelector('h1')!, { text: true, events: ['visible'] });
adapter.bind('hero', document.querySelector('#hero')!, { events: ['click'] });
adapter.onView((v) => engine.setView(v));
adapter.onEvent((e) => director.dispatch(e));
```

`text: true` tells the adapter to watch the element for layout changes (resize, mutation, font load). `unbind` stops observation and emits nothing further; a track still holding a figure from that element keeps it until it re-assigns.

**Text sampling**

1. Collect line boxes: walk the element's text nodes and call `Range.getClientRects` on each.
2. Rebuild each line with `fillText` on an OffscreenCanvas at device pixel ratio, using the element's computed font, letter-spacing and color. There is no shippable API that rasterizes arbitrary DOM, so each element type gets an adapter of its own: text first, `<img>` next.
3. The mask becomes a document-space figure source. Coverage gives density; computed color is its solid color.

**Observation.** `ResizeObserver` and `MutationObserver` on bound elements, plus `document.fonts.ready`. Any change re-samples and sends the director a `layoutChanged(el)` event. The director decides whether to re-assign; re-assigning rematches from live positions.

**Handoff control.** `crossfade(el, dir, ms)` animates element opacity with the Web Animations API. While particles own the element's visual, the element stays in the accessibility tree, at opacity 0 rather than `display: none`.

**Events forwarded:** IntersectionObserver visibility, clicks on bound elements (carrying their viewport position, which the director passes explicitly into behavior params), history and route changes, and custom events dispatched on bound elements.

## Editor (separate tool)

The editor is a separate page, `client/editor.html`, on the dev server only: the production build takes `index.html` alone, and the site imports nothing from `src/editor/`. The editor imports from the site instead, so its preview is the site's: the home layout from `site.css` and `homeRail()`, the placement maths, counts and motion from `site/gallery.ts`, and the themes. It owns all image processing, bakes the maps, and previews them with the same engine. It exports a composition, never particle positions.

**Library** (`editor.html`). Every folder in `public/compositions/` that has a `composition.json`, each as a card: the source image beside its stipple, drawn live by the engine at the card's size (or the static fallback without WebGPU). The cards show which compositions the site's gallery includes and in what order. Toggling and reordering them writes `index.json` straight away.

**Editor** (`?edit=<name>`, or `?new` to start from an image). The site's home page, with a panel over it:

- **Image:** choose or drop a source image. Crop it by dragging on the source view (edges, corners, move, or a new rectangle). Everything else is cut out with a mask, whose alpha is how much of each pixel to keep:
  - *Remove background* replaces the mask with the subject's soft matte, from a segmentation model the dev server runs (below);
  - *Similar color* erases the connected area around a click whose color is within a tolerance of it;
  - *Erase* and *Restore* are a brush.

  Undo is ⌘Z. *Trim to shape* crops to the map's content.
- **Tone:** the pipeline in `editor/pipeline.ts`, which runs on the CPU over the cropped image at a chosen resolution:
  - a source value: darkness, brightness, ink, warmth, or `map` (the image is already a density map);
  - a blur, then levels (black, white, gamma);
  - the mask;
  - *solid*, which fills a shape's inside flat and keeps its edge soft;
  - a ragged edge fade wherever the crop cuts through;
  - and the tone exponent.
- **Dots:** size, spacing (`overlap`), strength, the most dots, and spread, the `hold` drift rate; changing it re-forms the preview, which spreads for as long as the site would hold it. Strength mixes the theme's image color toward the page (`imageColor` in `site/gallery.ts`), so an image can sit a tone lighter than the text; new compositions start at 0.7. The count is what the site would use: `imageCount` over the visible area and the map's coverage.
- **Place:** drag the image on the page to move it, scroll to scale it, shift-drag or alt-scroll to rotate it. The numbers are in the panel too. A dashed outline shows the unrotated map's frame, rotated. The transform is relative to the image area (`.stage-box`), as the site reads it.
- **Credit**, the folder to save as, whether the site's gallery includes it, and a theme to preview in. *R* replays the formation and *H* hides the panel.

**Saving** (⌘S) writes the folder through the dev server and leaves the page as it is. The plugin tells Vite's watcher to ignore `public/compositions/`, so a save doesn't reload the page. The plugin is `client/scripts/editorServer.js`, with `apply: 'serve'`, and it adds three endpoints:

| Endpoint | Does |
| --- | --- |
| `GET /__editor/compositions` | Lists the folders that have a `composition.json` |
| `POST /__editor/save` | `{name, composition, files, gallery?}`: writes `density.png`, `fallback.png` (a halftone alpha mask, for no WebGPU), the image (`source.jpg`, at most 2400 px; or `base.png` when the editor started from a composition's density map, so its `source.jpg` is kept) and `mask.png` (only when something is erased). It removes `base.png` and `mask.png` when a later save drops them, and never removes `source.jpg`, and writes `index.json` if given |
| `POST /__editor/gallery` | `{gallery}`: writes `index.json`, after checking each name has a composition |
| `POST /__editor/segment` | `{image}` (a PNG, at most 1024 px): returns `{matte}`, a PNG whose alpha is the subject |

**Background removal** runs BiRefNet lite (MIT) through transformers.js in the dev server (`scripts/segment.js`), on the CPU, in about four seconds. The first use downloads the model (115 MB) into transformers.js's cache in `node_modules`. It runs in Node rather than the browser because Chrome on Apple GPUs caps storage buffers per shader stage at 10, below what the model needs, and in WASM the model runs out of memory.

**The gallery list** is `public/compositions/index.json`. The site imports it at build time (`GALLERY` in `site/config.ts`), so the editor never edits site code.

**Composition asset**

```json
{
  "version": 1,
  "density": { "ink": "density.png", "light": "density.png" },
  "fallback": { "ink": "fallback.png", "light": "fallback.png" },
  "transform": { "x": 0.62, "y": 0.62, "scale": 1.3, "rotation": 0, "fit": "contain" },
  "count": 42000,
  "dot": 8,
  "overlap": 0.62,
  "strength": 0.7,
  "bindings": [{ "from": "density", "to": "size", "curve": [[0, 2.24], [0.5, 4.96], [1, 8]] }],
  "hold": { "scaleRatePerSec": 0.02 },
  "source": { "title": "The Great Wave off Kanagawa", "author": "Katsushika Hokusai", "year": "c. 1831", "url": "…", "license": "Public domain" },
  "editor": { "tool": "editor", "image": "source.jpg", "mask": "mask.png", "pipeline": { "crop": [0, 0, 1, 1], "source": "darkness", "…": "…" } }
}
```

The `editor` block records how the maps were made, so the editor can reopen the composition exactly. The site never reads it. A composition without `editor.tool === "editor"` (baked before the editor existed) opens from its density map, as a `map` source. Its placement, dots and credit are kept.

## Lifecycle and policies

These apply to every troupe, and none of them changes the contract.

| Situation | Policy |
| --- | --- |
| Unclaimed particles | There are none: a slot is free or holds a troupe member. A page that wants background particles gives them a troupe running `oscillate`, as the entry field does, and other tracks recruit from it before spawning |
| `prefers-reduced-motion` | The director skips phase lists. Formations appear by crossfading in place with zero velocity, and handoffs happen immediately |
| Tab hidden | `frame` stops with requestAnimationFrame. On return, the timestep accumulator resets, so no substeps pile up |
| GPU device lost | The engine re-requests the device, rebuilds buffers and pipelines, and re-creates figures from the sources it kept. On `deviceRestored`, the director replays each troupe's current size, last assignment and behavior; particles spawn back. No snapshots |
| No WebGPU | `init` rejects. The host page shows the static DOM, and text stays visible because handoff never ran |
| Pool oversubscribed | Rejected when definitions load, by the budget check. At runtime, `recruit` takes only what is free |

## Layouts generated from WGSL

Every struct the CPU writes into a GPU buffer is defined once, in WGSL. `client/scripts/genLayouts.ts` reads those structs and writes `webgpu/shaders/layouts.ts`, so the TypeScript side never restates a stride or an offset.

- **What it covers.** The structs listed in the script (`Motion`, `Look`, `Ctrl`, `Troupe`, `Frame`, `Op`, `View`) and the params struct of every file in `shaders/behaviors/` (`leave.wgsl` → `LeaveParams`). Adding a behavior needs no change to the script.
- **What it writes.** For each struct: a type with its fields, a constant with its size and field offsets (`TROUPE.size`, `TROUPE.offsets.params`), and a write function that sets each field at its offset in a `DataView` (`writeFrame(dst, at, { time, dt, …, view })`). A missing or misspelled field is a type error, and adding a field to a WGSL struct breaks every write that doesn't set it. It also writes `writeParams`, each behavior's params writer by name.
- **What it leaves alone.** Array fields (the troupe's params block) get an offset but no write; whoever owns the array writes into it. Packed fields stay plain `u32`; packing four 8-bit color channels into one stays manual. Field names starting with `_` are padding and are skipped.
- **Parsing.** It uses `wgsl_reflect` (a dev dependency with no dependencies of its own) for the parsing and the layout rules: each type's alignment and size, struct sizes rounded up to their largest alignment, array strides. The script hands it only the struct declarations, since the parser evaluates whole modules and rejects some valid constants. Reading the generated offsets is the way to check the rules against your own understanding.
- **Checks.** The script fails on a struct name declared twice, an unsupported field type, an array whose elements are padded, or a params struct too big for a troupe row. `state/troupeTable.ts` fails to compile when a behavior's params struct and its core type don't have the same fields.
- **Running it.** The generated file is committed, so reading the code and running tsc need nothing extra. `npm run layouts` rewrites it; `npm run check` fails when it is out of date with the WGSL, then runs tsc.

**Why this and not the alternatives.**

- **TypeGPU**: declares layouts once in TypeScript and generates the WGSL. It moves struct definitions out of `.wgsl` files, it is a young library whose API still changes, and it hides the layout rules this project is meant to show an understanding of.
- **webgpu-utils**: parses WGSL at runtime and sets fields by name. It keeps WGSL as the source, but field names are only checked when the code runs.
- **A hand-written parser**: the same output without the dependency, but the layout rules are where subtle bugs would creep in, and they are what the library already does well.

This is generated code, which the engine otherwise avoids. Its direction makes the difference: it turns WGSL you already write into small, readable TypeScript, rather than producing WGSL you never see, and it removes every hand-copied layout instead of saving a few lines.

## Stopgaps

Temporary mechanisms that a planned feature replaces. Each is marked `STOPGAP(<feature>)` in the code; building the feature includes deleting everything a `grep` for its tag finds, and its entry here.

None right now.

| Tag | What it is now | Why it's a stopgap | Replaced by | Delete when replaced |
| --- | --- | --- | --- | --- |

## Risks and prototype order

Build the riskiest pieces first, each as a standalone harness before integration. The budgets below are targets to measure against, not measurements.

1. **Live stipple kernel cost.** Jump flooding plus atomic accumulation for 30k particles on an integrated GPU, against a 2 ms per-frame budget while converging. If it misses: lower R, or relax every other frame.
2. **Motion feel.** Braking envelope, overshoot cap and switch blending, tuned by eye. Success criterion: explode-to-image transitions show no visible hard stops or pops.
3. **Matching from scattered clouds.** Compare Hilbert rank matching with and without odd–even swap refinement on post-explosion clouds. Count long crossing paths.
4. **Claims from another troupe.** The bounding-box-first, then rank-stratified heuristic. Watch for stragglers arriving long after the rest of the formation.
5. **Text handoff fidelity.** Glyph coverage and color of the particle formation against the real text at 16, 32 and 96 px. The crossfade has to read as continuous.
6. **Uber-shader divergence** with 6 or more live behaviors. Profile before building sorted dispatch.
7. **Scroll lag during handoff** on iOS Safari and Android Chrome.
