/**
 * CP-04 — the restricted expression evaluator.
 *
 * The security tests here are the point of the module. An expression comes from a graph, and a graph is untrusted
 * input (MD-008 §36). If any of these fail, an imported workflow can reach the process that runs the orchestrator.
 */
import { describe, it, expect } from 'vitest';
import { parseExpression, evaluate, evaluateCondition, validateExpression, ExpressionError } from './expression.js';

const scope = {
  exitCode: 0,
  failed: 1,
  ok: true,
  name: 'build',
  count: 3,
  nested: { state: 'READY' },
  empty: '',
};

describe('CP-04 — restricted expression evaluation', () => {
  it('evaluates comparisons the way a condition node needs', () => {
    expect(evaluateCondition('exitCode == 0', scope)).toBe(true);
    expect(evaluateCondition('exitCode != 0', scope)).toBe(false);
    expect(evaluateCondition('count > 2', scope)).toBe(true);
    expect(evaluateCondition('count <= 2', scope)).toBe(false);
  });

  it('supports boolean composition and negation', () => {
    expect(evaluateCondition('ok && count > 1', scope)).toBe(true);
    expect(evaluateCondition('!ok', scope)).toBe(false);
    expect(evaluateCondition('failed > 0 || ok', scope)).toBe(true);
  });

  it('reads dotted paths but only own properties', () => {
    expect(evaluateCondition("nested.state == 'READY'", scope)).toBe(true);
  });

  it('short-circuits, so a guard protects the right side', () => {
    // `ok` false must prevent evaluating the unknown variable.
    expect(evaluateCondition("false && unknownVar == 1", scope)).toBe(false);
    expect(evaluateCondition("true || unknownVar == 1", scope)).toBe(true);
  });

  it('treats a missing variable as an error, not as falsy', () => {
    // The JavaScript coercion `undefined == 0` being true is exactly how a branch takes the wrong path silently.
    expect(() => evaluateCondition('missing == 0', scope)).toThrow(ExpressionError);
  });

  it('does not coerce across types: 3 == "3" is false, where JavaScript would say true', () => {
    expect(evaluateCondition("count == '3'", scope)).toBe(false);
    expect(evaluateCondition("count != '3'", scope)).toBe(true);
  });

  it('refuses ordering comparisons between incompatible types', () => {
    // `<` cannot be answered without choosing a coercion; refusing is the only honest option.
    expect(() => evaluateCondition('count < ok', scope)).toThrow();
    expect(() => evaluateCondition("count < 'x'", scope)).toThrow();
  });

  it('refuses string concatenation with a number', () => {
    expect(() => evaluateCondition("name + count == 'build3'", scope)).toThrow(ExpressionError);
  });

  it('guards division by zero', () => {
    expect(() => evaluateCondition('count / 0 == 0', scope)).toThrow(/division by zero/);
  });

  it('ignores the empty string as falsy only where a boolean is expected', () => {
    expect(evaluateCondition("empty == ''", scope)).toBe(true);
  });
});

describe('CP-04 — expression security', () => {
  it('has no function-call syntax at all', () => {
    // If this parsed, an imported graph would have a way to invoke something.
    expect(validateExpression('constructor()')).toBeDefined();
    expect(validateExpression('require("fs")')).toBeDefined();
  });

  it('refuses prototype traversal by identifier', () => {
    expect(() => evaluateCondition('__proto__ == null', scope)).toThrow(/forbidden identifier/);
    expect(() => evaluateCondition('constructor == null', scope)).toThrow(/forbidden identifier/);
    expect(() => evaluateCondition('nested.__proto__ == null', scope)).toThrow(/forbidden identifier/);
  });

  it('has no assignment operator', () => {
    expect(validateExpression('count = 5')).toBeDefined();
  });

  it('has no property access by bracket, so no computed keys', () => {
    expect(validateExpression("nested['state'] == 'READY'")).toBeDefined();
  });

  it('bounds nesting so a pathological expression cannot spin', () => {
    const deep = '('.repeat(200) + '1' + ')'.repeat(200);
    expect(validateExpression(deep)).toMatch(/nested too deeply/);
  });

  it('rejects an empty expression at validation time', () => {
    expect(validateExpression('   ')).toBeDefined();
  });

  it('rejects unterminated string literals', () => {
    expect(validateExpression("name == 'unclosed")).toMatch(/unterminated/);
  });

  it('parses once and evaluates without side effects', () => {
    const before = JSON.stringify(scope);
    evaluate(parseExpression('ok && count > 1'), scope);
    expect(JSON.stringify(scope)).toBe(before);
  });
});
