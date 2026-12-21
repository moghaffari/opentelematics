import { describe, expect, it } from 'vitest';
import { normalizeVehicleName, uniqueVehicleName } from '../src/engine/vehicle-names.js';

describe('normalizeVehicleName', () => {
  it('trims, applies NFKC, lowercases and collapses spaces', () => {
    expect(normalizeVehicleName(' \uFF2Dodel  Y ')).toBe('model y');
  });
});

describe('uniqueVehicleName', () => {
  it('returns the desired name when it is free', () => {
    expect(uniqueVehicleName('Model Y', ['Model 3'])).toBe('Model Y');
  });

  it('adds a suffix when the name is taken in another case', () => {
    expect(uniqueVehicleName('Model Y', ['model y'])).toBe('Model Y (2)');
  });

  it('picks the first free suffix', () => {
    expect(uniqueVehicleName('Model Y', ['Model Y', 'Model Y (2)'])).toBe('Model Y (3)');
  });
});
