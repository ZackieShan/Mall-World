// Verify the actual portable EXE, including its extraction and packaged resources.
const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { readFileSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const id = randomBytes(16).toString('hex');
const file = path.join(os.tmpdir(), 'mall-world-' + id + '.json');
const exe = path.resolve(__dirname, '../dist/Mall-World-Windows-x64.exe');
const child = spawnSync(exe, [], {
  env: { ...process.env, MALL_WORLD_TEST: id },
  timeout: 180000, stdio: 'inherit',
});
if (child.error) throw child.error;
try {
  const result = JSON.parse(readFileSync(file, 'utf8'));
  console.log(result);
  assert.equal(result.ok, true);
  assert.equal(child.status, 0);
} finally {
  rmSync(file, { force: true });
}
