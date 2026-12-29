// Exclusive prefix sum of scan_value(i) over [0, scan_count()), in two rounds: scan_local sums within each block of
// 256, scan_blocks turns the block totals into offsets. block_scan_result(i) then gives the sum of every value
// before i. The program defines scan_value, scan_count and the `prefix` (per slot) and `blocks` (per block) buffers.

const BLOCK: u32 = SCAN_WIDTH;

// Blocks each scan_blocks thread handles: 256 threads × 64 blocks × 256 values, the HARD_MAX_PARTICLES in state/particles.ts.
const BLOCKS_PER_THREAD: u32 = 64u;

@compute @workgroup_size(256)
fn scan_local(
  @builtin(global_invocation_id) gid: vec3u,
  @builtin(local_invocation_index) li: u32,
  @builtin(workgroup_id) wid: vec3u,
) {
  var v = 0u;
  if (gid.x < scan_count()) {
    v = scan_value(gid.x);
  }

  let before = scan_exclusive(li, v);

  if (gid.x < scan_count()) {
    prefix[gid.x] = before;
  }
  if (li == BLOCK - 1u) {
    blocks[wid.x] = scan_total();
  }
}

// One workgroup turns per-block totals into exclusive offsets.
@compute @workgroup_size(256)
fn scan_blocks(@builtin(local_invocation_index) li: u32) {
  let count = (scan_count() + BLOCK - 1u) / BLOCK;

  // Exclusive scan of this thread's blocks.
  var local: array<u32, BLOCKS_PER_THREAD>;
  var sum = 0u;
  for (var k = 0u; k < BLOCKS_PER_THREAD; k++) {
    let j = li * BLOCKS_PER_THREAD + k;
    var x = 0u;
    if (j < count) {
      x = blocks[j];
    }

    local[k] = sum;
    sum += x;
  }

  // Scan the per-thread sums across the workgroup.
  let base = scan_exclusive(li, sum);
  for (var k = 0u; k < BLOCKS_PER_THREAD; k++) {
    let j = li * BLOCKS_PER_THREAD + k;
    if (j < count) {
      blocks[j] = base + local[k];
    }
  }
}

fn block_scan_result(i: u32) -> u32 {
  return prefix[i] + blocks[i / BLOCK];
}
