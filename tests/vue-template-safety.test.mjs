import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

async function listVueFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listVueFiles(fullPath));
    else if (entry.isFile() && entry.name.endsWith('.vue')) files.push(fullPath);
  }
  return files;
}

test('Vue templates do not evaluate import.meta directly; expose Vite values from script instead', async () => {
  const files = await listVueFiles(root);
  assert.ok(files.length > 0, 'expected to find Vue single-file components');

  const violations = [];
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    const templateMatch = source.match(/<template(?:\s[^>]*)?>([\s\S]*?)<\/template>/i);
    if (templateMatch && /\bimport\s*\.\s*meta\b/.test(templateMatch[1])) {
      violations.push(path.relative(root, file));
    }
  }

  assert.deepEqual(violations, [], `Move import.meta usage into <script setup> in: ${violations.join(', ')}`);
});
