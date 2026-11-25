import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLabels } from '../src/volume.js';

test('explicit aliases survive CSV quoting and delimiters without changing mask ID or canonical name', () => {
  const labels = parseLabels('id,name,name_zh,name_en,aliases\n17,Hippocampus_L,左海马,Left hippocampus,"左海马体|left hippocampal region|左海马体"\n');
  assert.equal(labels.get(17).name, 'Hippocampus_L');
  assert.deepEqual(labels.get(17).aliases, ['左海马体','left hippocampal region']);
  assert.deepEqual(parseLabels('id\tname\t别名\n2\tUserLabel\t同义一|同义二').get(2).aliases, ['同义一','同义二']);
  assert.equal(parseLabels('id,name,aliases\n1,Name,').get(1).aliases, undefined);
});
