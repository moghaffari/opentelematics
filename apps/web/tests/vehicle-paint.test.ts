import { expect, it } from 'vitest';
import { resolveVehiclePaint } from '../src/components/VehicleIcon.js';

it('maps paint names to a colour family', () => {
  expect(resolveVehiclePaint('Sage Green').fill).toBe('#5f7a61');
  expect(resolveVehiclePaint('Moss Yellow').fill).not.toBe('#5f7a61');
  expect(resolveVehiclePaint('Ultra Red').fill).toBe('#dc2626');
  expect(resolveVehiclePaint('Midnight Silver Metallic').fill).toBe('#52525b');
});
