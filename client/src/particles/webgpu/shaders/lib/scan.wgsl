// Prefix sums across one workgroup of SCAN_WIDTH threads (Hillis–Steele). Every thread of the workgroup must call
// scan_exclusive, since it waits on barriers.

const SCAN_WIDTH: u32 = 256u;

var<workgroup> scan_sh: array<u32, SCAN_WIDTH>;

// Returns the sum of the values passed by the threads before this one. scan_total() then gives the whole sum.
fn scan_exclusive(li: u32, v: u32) -> u32 {
  scan_sh[li] = v;
  workgroupBarrier();

  for (var off = 1u; off < SCAN_WIDTH; off <<= 1u) {
    var add = 0u;
    if (li >= off) {
      add = scan_sh[li - off];
    }

    workgroupBarrier();
    scan_sh[li] += add;
    workgroupBarrier();
  }

  return scan_sh[li] - v;
}

fn scan_total() -> u32 {
  return scan_sh[SCAN_WIDTH - 1u];
}
