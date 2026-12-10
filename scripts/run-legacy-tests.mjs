import { mkdtempSync, cpSync, existsSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const stage = mkdtempSync(join(tmpdir(), 'zhixing-v21-regression-'));
try {
  const legacyRoot = join(stage, 'legacy');
  const testsRoot = join(legacyRoot, 'tests');
  mkdirSync(testsRoot, { recursive: true });
  cpSync(join(root, 'public/legacy'), legacyRoot, { recursive: true });
  cpSync(join(root, 'supabase/sql'), join(legacyRoot, 'supabase/sql'), { recursive: true });
  cpSync(join(root, 'supabase/functions'), join(legacyRoot, 'supabase/functions'), { recursive: true });
  for (const name of ['STORAGE-UPLOAD-LIMITS.md', 'USAGE-MONITOR-SETUP.md']) cpSync(join(root, 'supabase', name), join(legacyRoot, 'supabase', name));
  cpSync(join(root, 'legacy-tests'), testsRoot, { recursive: true });
  writeFileSync(join(legacyRoot, 'README.md'), readFileSync(join(root, 'legacy-v21.2.10-README.md'), 'utf8'));
  const testFiles = existsSync(testsRoot)
    ? (await import('node:fs')).readdirSync(testsRoot).filter((name) => name.endsWith('.test.cjs')).map((name) => join(testsRoot, name))
    : [];
  const result = spawnSync(process.execPath, ['--test', ...testFiles], { cwd: legacyRoot, stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(stage, { recursive: true, force: true });
}
