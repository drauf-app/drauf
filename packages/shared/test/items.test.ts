import { describe, expect, it } from 'vitest';
import { canonicalUnit, sameVariant } from '../src/items.js';

describe('canonicalUnit', () => {
  it('maps the spellings clients send to one display form', () => {
    expect(canonicalUnit('stueck')).toBe('Stück');
    expect(canonicalUnit('Stück')).toBe('Stück');
    expect(canonicalUnit(' stk. ')).toBe('Stück');
    expect(canonicalUnit('packung')).toBe('Packung');
    expect(canonicalUnit('KG')).toBe('kg');
    expect(canonicalUnit('Liter')).toBe('l');
    expect(canonicalUnit('el')).toBe('EL');
    expect(canonicalUnit('Teelöffel')).toBe('TL');
  });

  it('returns other units trimmed and unchanged', () => {
    expect(canonicalUnit(' Dose ')).toBe('Dose');
    expect(canonicalUnit('Stängel')).toBe('Stängel');
    // "Päckchen" is a different size than a pack.
    expect(canonicalUnit('Päckchen')).toBe('Päckchen');
  });
});

describe('sameVariant', () => {
  it('ignores order, case and spacing of the modifiers', () => {
    expect(sameVariant('Salami, Airfryer, Wagner', 'Airfryer, Salami, Wagner')).toBe(true);
    expect(sameVariant('Bio, M', 'm,bio')).toBe(true);
  });

  it('treats missing and empty variants alike', () => {
    expect(sameVariant(null, undefined)).toBe(true);
    expect(sameVariant(null, '')).toBe(true);
  });

  it('keeps different modifier sets apart', () => {
    expect(sameVariant('Fusilli', 'Penne')).toBe(false);
    expect(sameVariant('Salami', 'Salami, Airfryer')).toBe(false);
    expect(sameVariant(null, 'Bio')).toBe(false);
  });
});
