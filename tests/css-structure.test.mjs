import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkProjectCss, findCssDelimiterErrors } from '../scripts/check-css-structure.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('all project CSS files have balanced blocks, brackets and strings', async () => {
  const result = await checkProjectCss(projectRoot);
  assert.ok(result.filesChecked >= 2, `expected app and legacy style sources; checked ${result.filesChecked}`);
  assert.ok(result.stylesChecked >= 3, `expected global, legacy and Vue component styles; checked ${result.stylesChecked}`);
  assert.deepEqual(result.failures, []);
});

test('mobile navigation overrides remain inside the 640px media query', async () => {
  const css = await readFile(path.join(projectRoot, 'src/styles/main.css'), 'utf8');
  const mediaStart = css.indexOf('@media(max-width:640px)');
  const mobileNavigation = css.indexOf('.sidebar{position:sticky;', mediaStart);
  assert.notEqual(mediaStart, -1, '640px responsive media query must exist');
  assert.ok(mobileNavigation > mediaStart, 'mobile navigation rules must follow the 640px media query');
  assert.deepEqual(findCssDelimiterErrors(css), []);
});

test('the delimiter checker catches an unexpected trailing block close', () => {
  assert.deepEqual(findCssDelimiterErrors('.card{color:red}}'), [
    { line: 1, column: 17, message: 'Unexpected closing delimiter }.' },
  ]);
});
