import { describe, expect, it } from 'vitest';
import { mathFunction } from './mathFunction';

describe('plot expression interpreter', () => {
  it('evaluates a function of x using arithmetic, constants and common numeric functions', () => {
    const parabola = mathFunction('x^2 - 2*x + 1');
    expect([parabola(-1), parabola(0), parabola(1), parabola(2)]).toEqual([4, 1, 0, 1]);
    expect(mathFunction('sin(pi / 2) + sqrt(abs(x))')(-4)).toBeCloseTo(3);
  });
  it('rejects assignments, property access, imports and non-numeric or oversized expressions', () => {
    for (const source of ['x = 2', 'f(x) = x', 'import("x")', 'x.constructor', '[1, 2]', 'range(1, 1000000)', '2 cm', 'factorial(100000)', 'random()', '"text"', 'sin', 'x + cos', 'x+'.repeat(1000) + '1']) {
      expect(() => mathFunction(source), source).toThrow();
    }
  });
});
