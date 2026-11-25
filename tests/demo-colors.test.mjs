import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseLabels } from '../src/volume.js';

test('the actual tab-delimited demo LUT retains all 100 source colors and distinguishes the misleading pink parcels', async () => {
  const text=await readFile(new URL('../public/demo/Schaefer100_labels.txt',import.meta.url),'utf8');
  const labels=parseLabels(text);
  assert.equal(labels.size,100);
  for(const row of text.trim().split(/\r?\n/)){
    const [id,name,...rgba]=row.split('\t');
    const expected='#'+rgba.slice(0,3).map(value=>Number(value).toString(16).padStart(2,'0')).join('');
    assert.equal(labels.get(Number(id)).name,name);
    assert.equal(labels.get(Number(id)).color,expected);
  }
  assert.equal(labels.get(59).color,'#4a82b3');
  assert.equal(labels.get(75).color,'#c93afd');
  assert.equal(labels.get(91).color,'#d13d4f');
  assert.equal(new Set([59,75,91].map(id=>labels.get(id).color)).size,3);
  assert.deepEqual(parseLabels('59\tSample\t74\t130\t179\t0').get(59),parseLabels('59 Sample 74 130 179 0').get(59));
});
