import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import {
  generateRecoveryCode,
  generateRecoveryCodes,
  hashRecoveryCode,
  normalizeRecoveryCode,
  RECOVERY_CODE_COUNT,
} from '../src/lib/recoveryCodes.ts';

describe('recoveryCodes helpers', () => {
  it('generates XXXX-XXXX-XXXX codes from the unambiguous alphabet', () => {
    const code = generateRecoveryCode();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  });

  it('generates the default count of distinct recovery codes', () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(new Set(codes).size).toBe(RECOVERY_CODE_COUNT);
  });

  it('normalizes whitespace, hyphens, and lowercase before hashing', () => {
    const code = 'ab23-cd45-ef67';
    expect(normalizeRecoveryCode(' ab23 cd45-EF67 ')).toBe('AB23CD45EF67');
    expect(hashRecoveryCode(code)).toBe(hashRecoveryCode('AB23CD45EF67'));
    expect(hashRecoveryCode(code)).toMatch(/^[0-9a-f]{64}$/);
  });
});
