/**
 * Boolean keyword expression support for the search builder (SC-2).
 *
 * A search expression supports explicit AND / OR / NOT, grouping with
 * parentheses, and double-quoted exact phrases. Adjacent bare terms are an
 * implicit AND. This module is pure so it can be unit-tested and reused by the
 * detection matcher in a later sprint.
 */

export type BooleanQueryNode =
  | { type: "and"; children: BooleanQueryNode[] }
  | { type: "or"; children: BooleanQueryNode[] }
  | { type: "not"; child: BooleanQueryNode }
  | { type: "term"; value: string; phrase: boolean };

type TokenType = "and" | "or" | "not" | "lparen" | "rparen" | "term" | "phrase";

interface Token {
  type: TokenType;
  value: string;
}

export interface BooleanQueryResult {
  ok: boolean;
  ast: BooleanQueryNode | null;
  error: string | null;
}

/** Split an expression into operator, group and term tokens. */
export function tokenizeBooleanQuery(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = input.length;

  while (i < n) {
    const ch = input[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "lparen", value: "(" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen", value: ")" });
      i += 1;
      continue;
    }
    if (ch === '"') {
      const end = input.indexOf('"', i + 1);
      if (end === -1) {
        // Unterminated quote: take the rest and let the parser flag it.
        tokens.push({ type: "phrase", value: input.slice(i + 1) });
        i = n;
        continue;
      }
      tokens.push({ type: "phrase", value: input.slice(i + 1, end) });
      i = end + 1;
      continue;
    }

    let j = i;
    while (j < n && !/[\s()"]/.test(input[j]!)) j += 1;
    const word = input.slice(i, j);
    const upper = word.toUpperCase();
    if (upper === "AND") tokens.push({ type: "and", value: "AND" });
    else if (upper === "OR") tokens.push({ type: "or", value: "OR" });
    else if (upper === "NOT") tokens.push({ type: "not", value: "NOT" });
    else tokens.push({ type: "term", value: word });
    i = j;
  }

  return tokens;
}

class ParseError extends Error {}

interface ParserState {
  tokens: Token[];
  pos: number;
}

function peek(state: ParserState): Token | undefined {
  return state.tokens[state.pos];
}

function parseOr(state: ParserState): BooleanQueryNode {
  const children: BooleanQueryNode[] = [parseAnd(state)];
  while (peek(state)?.type === "or") {
    state.pos += 1;
    children.push(parseAnd(state));
  }
  return children.length === 1 ? children[0]! : { type: "or", children };
}

function parseAnd(state: ParserState): BooleanQueryNode {
  const children: BooleanQueryNode[] = [parseNot(state)];
  for (;;) {
    const token = peek(state);
    if (!token || token.type === "or" || token.type === "rparen") break;
    if (token.type === "and") state.pos += 1; // explicit operator
    // Bare adjacency is treated as an implicit AND.
    children.push(parseNot(state));
  }
  return children.length === 1 ? children[0]! : { type: "and", children };
}

function parseNot(state: ParserState): BooleanQueryNode {
  if (peek(state)?.type === "not") {
    state.pos += 1;
    return { type: "not", child: parseNot(state) };
  }
  return parsePrimary(state);
}

function parsePrimary(state: ParserState): BooleanQueryNode {
  const token = peek(state);
  if (!token) throw new ParseError("Unexpected end of expression");

  if (token.type === "lparen") {
    state.pos += 1;
    const inner = parseOr(state);
    if (peek(state)?.type !== "rparen") throw new ParseError("Unbalanced parentheses");
    state.pos += 1;
    return inner;
  }
  if (token.type === "rparen") throw new ParseError("Unexpected ')'");
  if (token.type === "and" || token.type === "or") {
    throw new ParseError(`Operator '${token.value}' has no left-hand term`);
  }
  if (token.type === "not") throw new ParseError("Operator 'NOT' has no term");

  state.pos += 1;
  return { type: "term", value: token.value, phrase: token.type === "phrase" };
}

/** Parse an expression into an AST, returning an error instead of throwing. */
export function parseBooleanQuery(input: string): BooleanQueryResult {
  const tokens = tokenizeBooleanQuery(input ?? "");
  if (tokens.length === 0) {
    return { ok: false, ast: null, error: "Expression is empty" };
  }
  const state: ParserState = { tokens, pos: 0 };
  try {
    const ast = parseOr(state);
    if (state.pos < tokens.length) {
      const token = tokens[state.pos]!;
      return {
        ok: false,
        ast: null,
        error: token.type === "rparen" ? "Unbalanced parentheses" : "Unexpected token",
      };
    }
    return { ok: true, ast, error: null };
  } catch (error) {
    return {
      ok: false,
      ast: null,
      error: error instanceof ParseError ? error.message : "Invalid expression",
    };
  }
}

/** All unique bare term values in an AST (used to seed variant generation). */
export function collectTerms(node: BooleanQueryNode): string[] {
  const found = new Set<string>();
  const walk = (current: BooleanQueryNode): void => {
    switch (current.type) {
      case "term":
        found.add(current.value);
        break;
      case "not":
        walk(current.child);
        break;
      default:
        current.children.forEach(walk);
    }
  };
  walk(node);
  return [...found];
}

/** Terms that participate in positive matching; negated terms are exclusions. */
export function collectPositiveTerms(node: BooleanQueryNode): string[] {
  const found = new Set<string>();
  const walk = (current: BooleanQueryNode): void => {
    switch (current.type) {
      case "term":
        found.add(current.value);
        break;
      case "not":
        break;
      default:
        current.children.forEach(walk);
    }
  };
  walk(node);
  return [...found];
}

/**
 * Evaluate an AST against normalized (lower-cased) text. `NOT` is evaluated as
 * "text does not contain the term"; this is the matcher's first-pass gate.
 */
export function evaluateBooleanQuery(node: BooleanQueryNode, normalizedText: string): boolean {
  switch (node.type) {
    case "term":
      return normalizedText.includes(node.value.toLowerCase());
    case "not":
      return !evaluateBooleanQuery(node.child, normalizedText);
    case "and":
      return node.children.every((child) => evaluateBooleanQuery(child, normalizedText));
    case "or":
      return node.children.some((child) => evaluateBooleanQuery(child, normalizedText));
  }
}
