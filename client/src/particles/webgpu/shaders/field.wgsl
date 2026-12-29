// The phase field oscillators couple through: the simulate pass adds each one's (cos, sin) to its cell, this blurs
// the sums over neighboring cells into `field`, which the next frame's simulate pass reads through local_field.

struct FieldGrid {
  dims: vec2u,
}

@group(0) @binding(0) var<uniform> grid: FieldGrid;
@group(0) @binding(1) var<storage, read> sums: array<i32>;        // Σcos, Σsin, count per cell
@group(0) @binding(2) var<storage, read_write> field: array<vec4f>;

// A 5 × 5 Gaussian, so coupling reaches about two cells.
@compute @workgroup_size(16, 16)
fn blur(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= grid.dims.x || gid.y >= grid.dims.y) {
    return;
  }

  var total = vec3f(0.0);
  for (var dy = -2; dy <= 2; dy++) {
    for (var dx = -2; dx <= 2; dx++) {
      let c = vec2i(gid.xy) + vec2i(dx, dy);
      if (c.x < 0 || c.y < 0 || c.x >= i32(grid.dims.x) || c.y >= i32(grid.dims.y)) {
        continue;
      }

      let w = exp(-f32(dx * dx + dy * dy) / 2.5);
      let k = (u32(c.y) * grid.dims.x + u32(c.x)) * 3u;
      total += w * vec3f(f32(sums[k]), f32(sums[k + 1u]), f32(sums[k + 2u]));
    }
  }

  // The mean phase vector: its length is how in step the neighborhood is.
  field[gid.y * grid.dims.x + gid.x] = vec4f(total.xy / max(total.z, FIELD_FIXED), 0.0, 0.0);
}
