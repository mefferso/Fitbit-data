import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
const html = readFileSync(new URL('../docs/v2/aerobic.html', import.meta.url), 'utf8');
test('the Aerobic Fitness Lab retains its comparison and offers the new inline experiment', () => {
  assert.match(html, /id="comparison-chart"/);
  assert.match(html, /id="running-consistency"/);
  assert.match(html, /js\/running-consistency-ui\.mjs/);
  assert.match(html, /Running Consistency Lab/);
});
