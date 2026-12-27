// Run with node tests/routes.cjs after changing or re-exporting the map.
const assert = require('node:assert/strict');
const { zones } = require('../assets/world.json');
let segments = 0;
for (const [name, zone] of Object.entries(zones)) {
  for (const { path, who } of zone.people || []) {
    if (!path) continue;
    const obstacles = Object.values(zones).filter(z => z.cluster === zone.cluster && z.kind === 'static')
      .flatMap(z => z.colliders);
    for (let i = 0; i < path.length; i++) {
      const [x, z] = path[i], [u, v] = path[(i + 1) % path.length];
      const id = name + ' / ' + who + ' / segment ' + i;
      // Current baked routes run along the aisles. Include the final leg home.
      assert.ok((x === u) !== (z === v), id + ' must be a non-empty axis-aligned segment');
      for (const [left, top, right, bottom] of obstacles) {
        const dx = Math.max(0, left - Math.max(x, u), Math.min(x, u) - right);
        const dz = Math.max(0, top - Math.max(z, v), Math.min(z, v) - bottom);
        assert.ok(Math.hypot(dx, dz) >= 0.29999, id + ' clips ' + [left, top, right, bottom]);
      }
      segments++;
    }
  }
}
assert.ok(segments > 0);
console.log(segments + ' segments clear furniture by at least 30 cm.');
