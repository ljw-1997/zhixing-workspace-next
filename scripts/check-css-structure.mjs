import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ignoredDirectories = new Set(['.git', 'node_modules', 'dist', 'coverage']);

/** Lightweight delimiter validation. Vite's CSS parser/minifier remains authoritative. */
export function findCssDelimiterErrors(css) {
  const stack = [];
  const errors = [];
  let quote = null;
  let inComment = false;
  let line = 1;
  let column = 0;

  for (let index = 0; index < css.length; index += 1) {
    const char = css[index];
    const next = css[index + 1] ?? '';
    column += 1;
    if (char === '\n') { line += 1; column = 0; }

    if (inComment) {
      if (char === '*' && next === '/') { inComment = false; index += 1; column += 1; }
      continue;
    }
    if (quote) {
      if (char === '\\') { index += 1; column += 1; }
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '/' && next === '*') { inComment = true; index += 1; column += 1; continue; }
    if (char === '"' || char === "'") { quote = char; continue; }

    if (char === '{' || char === '(' || char === '[') {
      stack.push({ char, line, column });
      continue;
    }
    if (char === '}' || char === ')' || char === ']') {
      const expectedOpen = char === '}' ? '{' : char === ')' ? '(' : '[';
      const last = stack.at(-1);
      if (!last || last.char !== expectedOpen) {
        errors.push({ line, column, message: `Unexpected closing delimiter ${char}.` });
      } else stack.pop();
    }
  }

  if (inComment) errors.push({ line, column, message: 'Unclosed CSS comment.' });
  if (quote) errors.push({ line, column, message: `Unclosed CSS string (${quote}).` });
  for (const item of stack) errors.push({ line: item.line, column: item.column, message: `Unclosed CSS delimiter ${item.char}.` });
  return errors;
}

async function collectStyleSources(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await collectStyleSources(absolute));
    else if (entry.isFile() && (entry.name.toLowerCase().endsWith('.css') || entry.name.toLowerCase().endsWith('.vue'))) files.push(absolute);
  }
  return files;
}

export async function checkProjectCss(root = projectRoot) {
  const files = await collectStyleSources(root);
  const failures = [];
  let stylesChecked = 0;
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    const relative = path.relative(root, file);
    if (file.toLowerCase().endsWith('.css')) {
      stylesChecked += 1;
      for (const error of findCssDelimiterErrors(source)) failures.push({ file: relative, ...error });
      continue;
    }
    const styleMatches = [...source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)];
    const styleOpenCount = [...source.matchAll(/<style\b/gi)].length;
    if (styleMatches.length !== styleOpenCount) {
      failures.push({ file: relative, line: 1, column: 1, message: 'Unclosed Vue <style> block.' });
    }
    for (let index = 0; index < styleMatches.length; index += 1) {
      stylesChecked += 1;
      for (const error of findCssDelimiterErrors(styleMatches[index][1])) {
        failures.push({ file: relative, ...error, message: `Vue style block ${index + 1}: ${error.message}` });
      }
    }
  }
  return { filesChecked: files.length, stylesChecked, failures };
}

async function main() {
  const { filesChecked, stylesChecked, failures } = await checkProjectCss();
  if (failures.length) {
    for (const failure of failures) process.stderr.write(`${failure.file}:${failure.line}:${failure.column}: ${failure.message}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`CSS structure check passed (${stylesChecked} styles across ${filesChecked} source files).\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
