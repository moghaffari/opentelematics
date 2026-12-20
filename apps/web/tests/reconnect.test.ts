import { expect, it } from 'vitest';
import { reconnectDelayMs } from '../src/api/transport.js';

it('waits longer after each failed reconnect, up to 5 minutes', () => {
  expect([1, 2, 3, 4].map(reconnectDelayMs)).toEqual([3_000, 6_000, 12_000, 24_000]);
  expect(reconnectDelayMs(8)).toBe(300_000);
  expect(reconnectDelayMs(5_000)).toBe(300_000);
});
