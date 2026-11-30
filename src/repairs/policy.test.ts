import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedTransitions } from './policy';

test('repair transitions permit direct work and a controlled return from ready', () => {
  assert.deepEqual(allowedTransitions('received'), ['diagnosis', 'in_progress']);
  assert.deepEqual(allowedTransitions('ready'), ['in_progress']);
  assert.ok(allowedTransitions('in_progress').includes('waiting_parts'));
  assert.ok(allowedTransitions('waiting_parts').includes('in_progress'));
  assert.deepEqual(allowedTransitions('delivered'), []);
  assert.deepEqual(allowedTransitions('cancelled'), []);
  assert.deepEqual(allowedTransitions('unknown'), []);
});
