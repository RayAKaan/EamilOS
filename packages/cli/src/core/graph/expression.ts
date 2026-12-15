/**
 * Restricted expression evaluator for node conditions and data mappings.
 *
 * ## Why not JavaScript
 *
 * MD-008 §47 forbids arbitrary JavaScript as the default graph expression engine, and the reasons are not
 * theoretical. `eval` on a graph field would give any imported workflow — which is untrusted input, per §36 —
 * full access to the process running the orchestrator: filesystem, environment, network, credentials. A graph is
 * data that arrives from elsewhere; data must not become code.
 *
 * ## What this is
 *
 * A closed grammar with no identifiers other than declared variables, no property traversal into prototypes, no
 * function calls, no assignment and no I/O. Every expression is a fixed-depth AST over literals, variable
 * references, comparison, boolean and a small arithmetic set. Evaluation is bounded by construction: the AST has
 * no loops and no recursion, so a pathological input cannot spin.
 *
 * Missing values are not silently falsy. `undefined == 0` being true is exactly the kind of JavaScript coercion
 * that makes a branch take the wrong path silently, so a missing variable is a hard error with a clear message.
 */

export type ExpressionValue = string | number | boolean | null;

export type Ast =
  | { readonly kind: 'literal'; readonly value: ExpressionValue }
  | { readonly kind: 'variable'; readonly path: string }
  | { readonly kind: 'unary'; readonly op: '!'; readonly operand: Ast }
  | { readonly kind: 'binary'; readonly op: BinaryOp; readonly left: Ast; readonly right: Ast };

type BinaryOp =
  | '=='
  | '!='
  | '<'
  | '<='
  | '>'
  | '>='
  | '&&'
  | '||'
  | '+'
  | '-'
  | '*'
  | '/'
  | '%';

const BINARY_OPS: readonly BinaryOp[] = ['==', '!=', '<=', '>=', '<', '>', '&&', '||', '+', '-', '*', '/', '%'];

export class ExpressionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExpressionError';
  }
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

type Token =
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'string'; readonly value: string }
  | { readonly kind: 'ident'; readonly value: string }
  | { readonly kind: 'op'; readonly value: string }
  | { readonly kind: 'eof' };

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    // Two-character operators first so '>=' is not read as '>' then '='.
    const two = input.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) {
      tokens.push({ kind: 'op', value: two });
      i += 2;
      continue;
    }
    if ('<>+-*/%!()'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch });
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let out = '';
      i += 1;
      while (i < input.length && input[i] !== quote) {
        if (input[i] === '\\' && i + 1 < input.length) {
          i += 1;
          out += input[i];
        } else {
          out += input[i];
        }
        i += 1;
      }
      if (i >= input.length) throw new ExpressionError('unterminated string literal');
      i += 1;
      tokens.push({ kind: 'string', value: out });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let out = '';
      while (i < input.length && /[0-9.]/.test(input[i])) {
        out += input[i];
        i += 1;
      }
      const value = Number(out);
      if (!Number.isFinite(value)) throw new ExpressionError(`invalid number literal '${out}'`);
      tokens.push({ kind: 'number', value });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let out = '';
      // Dotted paths are the only structure allowed. No brackets, so no computed property access.
      while (i < input.length && /[A-Za-z0-9_.]/.test(input[i])) {
        out += input[i];
        i += 1;
      }
      if (out === 'true' || out === 'false') {
        tokens.push({ kind: 'ident', value: out });
      } else if (out === 'null') {
        tokens.push({ kind: 'ident', value: out });
      } else {
        tokens.push({ kind: 'ident', value: out });
      }
      continue;
    }
    throw new ExpressionError(`unexpected character '${ch}' at position ${i}`);
  }
  tokens.push({ kind: 'eof' });
  return tokens;
}

// ---------------------------------------------------------------------------
// Parser (recursive descent, bounded depth)
// ---------------------------------------------------------------------------

const MAX_DEPTH = 32;

class Parser {
  private pos = 0;
  private depth = 0;

  constructor(private readonly tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.pos];
  }

  private next(): Token {
    const token = this.tokens[this.pos];
    this.pos += 1;
    return token;
  }

  private expectOp(value: string): void {
    const token = this.next();
    if (token.kind !== 'op' || token.value !== value) {
      throw new ExpressionError(`expected '${value}'`);
    }
  }

  parse(): Ast {
    const ast = this.parseOr();
    if (this.peek().kind !== 'eof') throw new ExpressionError('unexpected trailing input');
    return ast;
  }

  private enter(): void {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) throw new ExpressionError('expression nested too deeply');
  }

  private parseOr(): Ast {
    this.enter();
    let left = this.parseAnd();
    while (this.peek().kind === 'op' && (this.peek() as { value: string }).value === '||') {
      this.next();
      left = { kind: 'binary', op: '||', left, right: this.parseAnd() };
    }
    this.depth -= 1;
    return left;
  }

  private parseAnd(): Ast {
    let left = this.parseComparison();
    while (this.peek().kind === 'op' && (this.peek() as { value: string }).value === '&&') {
      this.next();
      left = { kind: 'binary', op: '&&', left, right: this.parseComparison() };
    }
    return left;
  }

  private parseComparison(): Ast {
    let left = this.parseAdditive();
    while (this.peek().kind === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes((this.peek() as { value: string }).value)) {
      const op = (this.next() as { value: BinaryOp }).value;
      left = { kind: 'binary', op, left, right: this.parseAdditive() };
    }
    return left;
  }

  private parseAdditive(): Ast {
    let left = this.parseMultiplicative();
    while (this.peek().kind === 'op' && ['+', '-'].includes((this.peek() as { value: string }).value)) {
      const op = (this.next() as { value: BinaryOp }).value;
      left = { kind: 'binary', op, left, right: this.parseMultiplicative() };
    }
    return left;
  }

  private parseMultiplicative(): Ast {
    let left = this.parseUnary();
    while (this.peek().kind === 'op' && ['*', '/', '%'].includes((this.peek() as { value: string }).value)) {
      const op = (this.next() as { value: BinaryOp }).value;
      left = { kind: 'binary', op, left, right: this.parseUnary() };
    }
    return left;
  }

  private parseUnary(): Ast {
    const token = this.peek();
    if (token.kind === 'op' && token.value === '!') {
      this.next();
      return { kind: 'unary', op: '!', operand: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): Ast {
    const token = this.next();
    if (token.kind === 'number' || token.kind === 'string') {
      return { kind: 'literal', value: token.value };
    }
    if (token.kind === 'ident') {
      if (token.value === 'true') return { kind: 'literal', value: true };
      if (token.value === 'false') return { kind: 'literal', value: false };
      if (token.value === 'null') return { kind: 'literal', value: null };
      return { kind: 'variable', path: token.value };
    }
    if (token.kind === 'op' && token.value === '(') {
      const inner = this.parseOr();
      this.expectOp(')');
      return inner;
    }
    throw new ExpressionError(`unexpected token '${'value' in token ? String(token.value) : 'eof'}'`);
  }
}

/** Parse once at graph-validation time so an invalid condition is a validation diagnostic, not a runtime surprise. */
export function parseExpression(source: string): Ast {
  if (source.trim().length === 0) throw new ExpressionError('empty expression');
  return new Parser(tokenize(source)).parse();
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

/**
 * Resolve a dotted path against a scope object.
 *
 * Only own properties are read, so `constructor` and `__proto__` resolve to "missing" rather than to a function.
 * That single rule closes the prototype-traversal class of expression injection.
 */
function resolve(path: string, scope: Readonly<Record<string, unknown>>): ExpressionValue {
  const parts = path.split('.');
  let current: unknown = scope;
  for (const part of parts) {
    if (part === '__proto__' || part === 'constructor' || part === 'prototype') {
      throw new ExpressionError(`forbidden identifier '${part}'`);
    }
    if (current === null || typeof current !== 'object') return undefined as never;
    if (!Object.prototype.hasOwnProperty.call(current, part)) return undefined as never;
    current = (current as Record<string, unknown>)[part];
  }
  if (current === undefined) return undefined as never;
  if (current === null) return null;
  const kind = typeof current;
  if (kind === 'string' || kind === 'number' || kind === 'boolean') return current as ExpressionValue;
  throw new ExpressionError(`variable '${path}' is not a scalar value`);
}

export function evaluate(ast: Ast, scope: Readonly<Record<string, unknown>>): ExpressionValue {
  switch (ast.kind) {
    case 'literal':
      return ast.value;
    case 'variable': {
      const value = resolve(ast.path, scope);
      if (value === undefined) throw new ExpressionError(`variable '${ast.path}' is not defined`);
      return value;
    }
    case 'unary':
      return !truthy(evaluate(ast.operand, scope));
    case 'binary': {
      // Short-circuit before evaluating the right side so `a && a.b` is safe when `a` is false.
      if (ast.op === '&&') {
        const left = evaluate(ast.left, scope);
        return truthy(left) ? evaluate(ast.right, scope) : false;
      }
      if (ast.op === '||') {
        const left = evaluate(ast.left, scope);
        return truthy(left) ? left : evaluate(ast.right, scope);
      }
      const left = evaluate(ast.left, scope);
      const right = evaluate(ast.right, scope);
      return applyBinary(ast.op, left, right);
    }
  }
}

function truthy(value: ExpressionValue): boolean {
  return value !== false && value !== null && value !== 0 && value !== '';
}

function applyBinary(op: BinaryOp, left: ExpressionValue, right: ExpressionValue): ExpressionValue {
  if (op === '==') return left === right;
  if (op === '!=') return left !== right;
  if (['<', '<=', '>', '>='].includes(op)) {
    if (typeof left !== typeof right || typeof left === 'boolean') {
      throw new ExpressionError(`cannot compare ${typeof left} with ${typeof right}`);
    }
    const l = left as number | string;
    const r = right as number | string;
    switch (op) {
      case '<':
        return l < r;
      case '<=':
        return l <= r;
      case '>':
        return l > r;
      default:
        return l >= r;
    }
  }
  if (op === '+') {
    // String concatenation is explicit about types; number + string is refused rather than coerced.
    if (typeof left === 'string' && typeof right === 'string') return left + right;
    if (typeof left === 'number' && typeof right === 'number') return left + right;
    throw new ExpressionError('+ requires two numbers or two strings');
  }
  if (typeof left !== 'number' || typeof right !== 'number') {
    throw new ExpressionError(`${op} requires two numbers`);
  }
  switch (op) {
    case '-':
      return left - right;
    case '*':
      return left * right;
    case '/':
      if (right === 0) throw new ExpressionError('division by zero');
      return left / right;
    default:
      if (right === 0) throw new ExpressionError('modulo by zero');
      return left % right;
  }
}

/** Convenience: parse and evaluate, returning a boolean for condition nodes. */
export function evaluateCondition(source: string, scope: Readonly<Record<string, unknown>>): boolean {
  return truthy(evaluate(parseExpression(source), scope));
}

/** Static validation used by graph validation: parse without a scope. */
export function validateExpression(source: string): string | undefined {
  try {
    parseExpression(source);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
