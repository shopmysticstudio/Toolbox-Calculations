import { describe, expect, it } from 'vitest';
import { formatNumber, formatQuantity, fromSI, parseQuantity, toSI } from '../src/units';

describe('units', () => {
  it('converts common units to SI', () => {
    expect(toSI(25, 'mm')).toBeCloseTo(0.025, 12);
    expect(toSI(1, 'in')).toBeCloseTo(0.0254, 12);
    expect(toSI(1, 'ksi')).toBeCloseTo(6.894757e6, 0);
    expect(toSI(1450, 'rpm')).toBeCloseTo(151.8436, 3);
    expect(toSI(1, 'hp')).toBeCloseTo(745.7, 1);
    expect(fromSI(1, 'lbf·ft')).toBeCloseTo(0.737562, 5);
  });
  it('parses typed input', () => {
    expect(parseQuantity('25 mm', 'length', 'mm').si).toBeCloseTo(0.025, 12);
    expect(parseQuantity('1.5in', 'length', 'mm').si).toBeCloseTo(0.0381, 12);
    expect(parseQuantity('3/8 in', 'length', 'mm').si).toBeCloseTo(0.009525, 12);
    expect(parseQuantity('2,5', 'length', 'mm').si).toBeCloseTo(0.0025, 12);
    expect(parseQuantity('3 kN', 'force', 'N').si).toBe(3000);
    expect(parseQuantity('12 Nm', 'moment', 'N·m').unit).toBe('N·m');
    expect(parseQuantity('-1.5 kN/m', 'lineLoad', 'N/mm').si).toBe(-1500);
    expect(parseQuantity('200 N/mm', 'stiffness', 'N/mm').si).toBe(200000);
  });
  it('rejects nonsense and wrong dimensions', () => {
    expect(() => parseQuantity('abc', 'length', 'mm')).toThrow();
    expect(() => parseQuantity('5 kN', 'length', 'mm')).toThrow(/force/);
    expect(() => parseQuantity('5 furlongs', 'length', 'mm')).toThrow(/Unknown unit/);
  });
  it('formats to significant figures', () => {
    expect(formatNumber(1234.5678)).toBe('1235');
    expect(formatNumber(0.012345)).toBe('0.01235');
    expect(formatNumber(2.5)).toBe('2.5');
    expect(formatNumber(190.02, 3)).toBe('190');
    expect(formatQuantity(0.0118, 'mm', 3)).toBe('11.8 mm');
  });
});
