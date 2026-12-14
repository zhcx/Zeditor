/**
 * 表格公式引擎（独立纯函数模块）。
 *
 * 设计原则（对应审计 §P0-6 与实施路线 阶段 3）：
 * - 禁用 eval / new Function：tokenizer → 递归下降解析 → AST → 求值。
 * - 支持 SUM / AVERAGE / MIN / MAX / COUNT 与四则运算（+ - * /）、括号、一元负号。
 * - 循环引用检测：求值期访问集 + 依赖图 DFS 双保险。
 * - 无效引用检测：越界单元格引用报 REF；循环报 CIRCULAR；除零报 DIV_ZERO。
 * - 增量重算：依赖图反向传播受影响单元格，只重算受影响部分。
 * - 公式结果不破坏原始 Markdown：方案 A —— 源码内保留公式注释、显示计算值。
 *
 * 单元格引用采用电子表格式地址：`A1` = 第 1 列（A=0）第 1 行（行号 1 → 下标 0）。
 * 范围 `A1:B3` 仅允许作为函数参数。
 *
 * 所有函数都是纯函数：不修改入参，不访问 DOM，可在 node:test 下直接运行。
 */

// ===== 类型 =====

export type FormulaFunctionName = 'SUM' | 'AVERAGE' | 'MIN' | 'MAX' | 'COUNT';

export type FormulaErrorKind = 'PARSE' | 'REF' | 'CIRCULAR' | 'DIV_ZERO';

/** 0 基单元格坐标。 */
export interface CellRef {
  col: number;
  row: number;
}

/** 单元格键：`row,col`（0 基），用于公式映射与依赖图。 */
export type CellKey = string;

export interface FormulaEvaluation {
  ok: boolean;
  value?: number;
  error?: FormulaErrorKind;
  message?: string;
}

export type FormulaAst =
  | { kind: 'number'; value: number }
  | { kind: 'ref'; ref: CellRef }
  | { kind: 'range'; from: CellRef; to: CellRef }
  | { kind: 'neg'; operand: FormulaAst }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/'; left: FormulaAst; right: FormulaAst }
  | { kind: 'call'; func: FormulaFunctionName; args: FormulaAst[] };

type Token =
  | { type: 'num'; value: number }
  | { type: 'ident'; name: string; digits: string }
  | { type: 'op'; op: '+' | '-' | '*' | '/' }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'colon' }
  | { type: 'comma' };

// ===== 常量 =====

const FUNCTIONS: readonly FormulaFunctionName[] = ['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT'];
const FUNCTION_SET = new Set<string>(FUNCTIONS);
/** 方案 A：公式以 HTML 注释保留在单元格源码中，显示计算值。 */
export const FORMULA_COMMENT_PREFIX = 'zeditor-formula:';
const FORMULA_COMMENT_PATTERN = /<!--\s*zeditor-formula:([\s\S]*?)-->/;
const NUMBER_PATTERN = /^[+-]?(\d+(\.\d+)?|\.\d+)$/;
const CELL_REF_PATTERN = /^([A-Za-z]{1,4})([1-9][0-9]{0,7})$/;
const MAX_COL_INDEX = 16_383; // Excel XFD
const MAX_ROW_INDEX = 1_048_575;
const MAX_RANGE_CELLS = 50_000;

// ===== 单元格地址工具 =====

/** 列下标（0 基）转列字母：0→A，25→Z，26→AA。 */
export function colIndexToLetters(col: number): string {
  if (!Number.isSafeInteger(col) || col < 0) return '';
  let index = col;
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (index % 26)) + letters;
    index = Math.floor(index / 26) - 1;
  } while (index >= 0);
  return letters;
}

/** 列字母转列下标（0 基）；非法或越界返回 null。 */
export function lettersToColIndex(letters: string): number | null {
  if (!/^[A-Za-z]{1,4}$/.test(letters)) return null;
  let index = 0;
  for (const char of letters.toUpperCase()) {
    index = index * 26 + (char.charCodeAt(0) - 64);
  }
  const zeroBased = index - 1;
  return Number.isSafeInteger(zeroBased) && zeroBased >= 0 && zeroBased <= MAX_COL_INDEX ? zeroBased : null;
}

/** 解析单元格地址 `A1` → { col: 0, row: 0 }；非法或越界返回 null。 */
export function parseCellRef(ref: string): CellRef | null {
  const match = CELL_REF_PATTERN.exec(ref.trim());
  if (!match) return null;
  const col = lettersToColIndex(match[1]);
  const row = Number(match[2]) - 1;
  if (col === null || !Number.isSafeInteger(row) || row < 0 || row > MAX_ROW_INDEX) return null;
  return { col, row };
}

/** 单元格坐标转键。 */
export function refToCellKey(ref: CellRef): CellKey {
  return `${ref.row},${ref.col}`;
}

/** 键转单元格坐标。 */
export function cellKeyToRef(key: CellKey): CellRef {
  const [row, col] = key.split(',').map(Number);
  return { row, col };
}

/** 解析范围 `A1:B3`（自动规范化方向）；非法返回 null。 */
export function parseRangeRef(ref: string): { from: CellRef; to: CellRef } | null {
  const parts = ref.split(':');
  if (parts.length !== 2) return null;
  const from = parseCellRef(parts[0]);
  const to = parseCellRef(parts[1]);
  if (!from || !to) return null;
  return from.col <= to.col && from.row <= to.row
    ? { from, to }
    : {
        from: { col: Math.min(from.col, to.col), row: Math.min(from.row, to.row) },
        to: { col: Math.max(from.col, to.col), row: Math.max(from.row, to.row) },
      };
}

/** 展开范围为全部单元格（含端点），受 MAX_RANGE_CELLS 上限保护防止 OOM。 */
export function rangeCells(range: { from: CellRef; to: CellRef }): CellRef[] {
  const rows = range.to.row - range.from.row + 1;
  const cols = range.to.col - range.from.col + 1;
  if (!Number.isSafeInteger(rows) || !Number.isSafeInteger(cols) || rows <= 0 || cols <= 0) return [];
  if (rows * cols > MAX_RANGE_CELLS) return [];
  const cells: CellRef[] = [];
  for (let row = range.from.row; row <= range.to.row; row += 1) {
    for (let col = range.from.col; col <= range.to.col; col += 1) {
      cells.push({ col, row });
    }
  }
  return cells;
}

// ===== 数值工具 =====

/** 把单元格文本解析为数值；空/非数值返回 null（千分位逗号会被忽略）。 */
export function parseNumber(text: string): number | null {
  const cleaned = text.trim().replace(/,/g, '');
  if (!cleaned || !NUMBER_PATTERN.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

/** 格式化计算结果：消除浮点尾差（0.1+0.2→0.3）并去除多余零。 */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 1e10) / 1e10;
  return String(rounded);
}

// ===== Tokenizer =====

export function tokenize(input: string): Token[] | { error: string } {
  const text = input.trim().startsWith('=') ? input.trim().slice(1) : input.trim();
  const tokens: Token[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(text[index + 1] ?? ''))) {
      let raw = '';
      while (index < text.length && /[0-9.]/.test(text[index])) raw += text[index++];
      const value = Number(raw);
      if (!Number.isFinite(value)) return { error: `无效数字 "${raw}"` };
      tokens.push({ type: 'num', value });
      continue;
    }
    if (/[A-Za-z]/.test(char)) {
      let letters = '';
      while (index < text.length && /[A-Za-z]/.test(text[index])) letters += text[index++];
      let digits = '';
      while (index < text.length && /[0-9]/.test(text[index])) digits += text[index++];
      tokens.push({ type: 'ident', name: letters.toUpperCase(), digits });
      continue;
    }
    if (char === '+' || char === '-' || char === '*' || char === '/') {
      tokens.push({ type: 'op', op: char });
      index += 1;
      continue;
    }
    if (char === '(') {
      tokens.push({ type: 'lparen' });
      index += 1;
      continue;
    }
    if (char === ')') {
      tokens.push({ type: 'rparen' });
      index += 1;
      continue;
    }
    if (char === ':') {
      tokens.push({ type: 'colon' });
      index += 1;
      continue;
    }
    if (char === ',') {
      tokens.push({ type: 'comma' });
      index += 1;
      continue;
    }
    return { error: `无法识别的字符 "${char}"` };
  }
  return tokens;
}

// ===== Parser（递归下降） =====

class ParseError extends Error {
  constructor(message: string) {
    super(message);
  }
}

class Parser {
  private position = 0;
  private readonly tokens: Token[];

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  parse(): FormulaAst {
    const ast = this.parseExpression();
    if (this.position < this.tokens.length) {
      throw new ParseError('公式存在多余内容');
    }
    return ast;
  }

  private peek(): Token | undefined {
    return this.tokens[this.position];
  }

  private next(): Token {
    const token = this.tokens[this.position];
    if (!token) throw new ParseError('公式意外结束');
    this.position += 1;
    return token;
  }

  private parseExpression(): FormulaAst {
    let left = this.parseTerm();
    while (true) {
      const token = this.peek();
      if (token && token.type === 'op' && (token.op === '+' || token.op === '-')) {
        this.next();
        const right = this.parseTerm();
        left = { kind: 'binary', op: token.op, left, right };
      } else {
        return left;
      }
    }
  }

  private parseTerm(): FormulaAst {
    let left = this.parseFactor();
    while (true) {
      const token = this.peek();
      if (token && token.type === 'op' && (token.op === '*' || token.op === '/')) {
        this.next();
        const right = this.parseFactor();
        left = { kind: 'binary', op: token.op, left, right };
      } else {
        return left;
      }
    }
  }

  private parseFactor(): FormulaAst {
    const token = this.next();
    if (token.type === 'op' && token.op === '-') {
      return { kind: 'neg', operand: this.parseFactor() };
    }
    if (token.type === 'op' && token.op === '+') {
      return this.parseFactor();
    }
    if (token.type === 'lparen') {
      const inner = this.parseExpression();
      const closing = this.next();
      if (closing.type !== 'rparen') throw new ParseError('缺少右括号');
      return inner;
    }
    if (token.type === 'num') {
      return { kind: 'number', value: token.value };
    }
    if (token.type === 'ident') {
      if (token.digits) {
        const ref = parseCellRef(`${token.name}${token.digits}`);
        if (!ref) throw new ParseError(`无效单元格地址 "${token.name}${token.digits}"`);
        return { kind: 'ref', ref };
      }
      if (FUNCTION_SET.has(token.name)) {
        return this.parseFunctionCall(token.name as FormulaFunctionName);
      }
      throw new ParseError(`未知标识符 "${token.name}"`);
    }
    throw new ParseError('公式语法错误');
  }

  private parseFunctionCall(func: FormulaFunctionName): FormulaAst {
    const open = this.next();
    if (open.type !== 'lparen') throw new ParseError(`函数 ${func} 后缺少左括号`);
    const args: FormulaAst[] = [];
    if (this.peek()?.type === 'rparen') {
      throw new ParseError(`函数 ${func} 缺少参数`);
    }
    args.push(this.parseFunctionArg());
    while (this.peek()?.type === 'comma') {
      this.next();
      args.push(this.parseFunctionArg());
    }
    const closing = this.next();
    if (closing.type !== 'rparen') throw new ParseError(`函数 ${func} 缺少右括号`);
    return { kind: 'call', func, args };
  }

  private parseFunctionArg(): FormulaAst {
    const first = this.parseExpression();
    if (this.peek()?.type === 'colon') {
      this.next();
      const endToken = this.next();
      if (endToken.type !== 'ident' || !endToken.digits) {
        throw new ParseError('范围结束必须是单元格地址');
      }
      if (first.kind !== 'ref') throw new ParseError('范围起点必须是单元格地址');
      const end = parseCellRef(`${endToken.name}${endToken.digits}`);
      if (!end) throw new ParseError('无效范围结束地址');
      const range = parseRangeRef(
        `${colIndexToLetters(first.ref.col)}${first.ref.row + 1}:${colIndexToLetters(end.col)}${end.row + 1}`,
      );
      if (!range) throw new ParseError('无效范围');
      return { kind: 'range', from: range.from, to: range.to };
    }
    return first;
  }
}

/** 解析公式为 AST；失败返回 PARSE 错误与说明。 */
export function parseFormula(input: string): { ok: true; ast: FormulaAst } | { ok: false; error: 'PARSE'; message: string } {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, error: 'PARSE', message: '公式为空' };
  const tokens = tokenize(trimmed);
  if ('error' in tokens) return { ok: false, error: 'PARSE', message: tokens.error };
  try {
    return { ok: true, ast: new Parser(tokens).parse() };
  } catch (error) {
    return { ok: false, error: 'PARSE', message: error instanceof Error ? error.message : '公式语法错误' };
  }
}

// ===== 依赖收集 =====

/** 收集 AST 引用的全部单元格（范围展开为每个单元格），去重。 */
export function collectRefs(ast: FormulaAst): CellRef[] {
  const seen = new Set<CellKey>();
  const refs: CellRef[] = [];
  const visit = (node: FormulaAst): void => {
    switch (node.kind) {
      case 'ref': {
        const key = refToCellKey(node.ref);
        if (!seen.has(key)) {
          seen.add(key);
          refs.push(node.ref);
        }
        break;
      }
      case 'range':
        for (const cell of rangeCells(node)) {
          const key = refToCellKey(cell);
          if (!seen.has(key)) {
            seen.add(key);
            refs.push(cell);
          }
        }
        break;
      case 'neg':
        visit(node.operand);
        break;
      case 'binary':
        visit(node.left);
        visit(node.right);
        break;
      case 'call':
        for (const arg of node.args) visit(arg);
        break;
      case 'number':
        break;
    }
  };
  visit(ast);
  return refs;
}

// ===== 求值器 =====

interface EvalContext {
  grid: string[][];
  formulaCells: Map<CellKey, string>;
  memo: Map<CellKey, number | FormulaErrorKind>;
  visiting: Set<CellKey>;
}

function inBounds(ctx: EvalContext, ref: CellRef): boolean {
  return ref.row >= 0 && ref.row < ctx.grid.length && ref.col >= 0 && ref.col < (ctx.grid[ref.row]?.length ?? 0);
}

function cellText(ctx: EvalContext, ref: CellRef): string {
  return ctx.grid[ref.row]?.[ref.col] ?? '';
}

/** 解析单元格值：公式单元格递归求值（带循环检测），普通单元格取数值（非数值→0）。 */
function resolveCell(key: CellKey, ctx: EvalContext): number | FormulaErrorKind {
  const memoized = ctx.memo.get(key);
  if (memoized !== undefined) return memoized;

  const ref = cellKeyToRef(key);
  if (!inBounds(ctx, ref)) return 'REF';

  const formula = ctx.formulaCells.get(key);
  if (formula === undefined) {
    const value = parseNumber(cellText(ctx, ref)) ?? 0;
    ctx.memo.set(key, value);
    return value;
  }

  if (ctx.visiting.has(key)) return 'CIRCULAR';
  ctx.visiting.add(key);
  const result = evaluateFormulaString(formula, ctx);
  ctx.visiting.delete(key);
  ctx.memo.set(key, result);
  return result;
}

function collectFunctionValues(args: FormulaAst[], ctx: EvalContext): { values: number[] } | { error: FormulaErrorKind } {
  const values: number[] = [];
  for (const arg of args) {
    if (arg.kind === 'range') {
      for (const cell of rangeCells(arg)) {
        if (!inBounds(ctx, cell)) continue; // 范围越界单元格视为空，跳过
        const key = refToCellKey(cell);
        if (ctx.formulaCells.has(key)) {
          const resolved = resolveCell(key, ctx);
          if (typeof resolved !== 'number') return { error: resolved };
          values.push(resolved);
        } else {
          const numeric = parseNumber(cellText(ctx, cell));
          if (numeric !== null) values.push(numeric);
        }
      }
    } else {
      const resolved = evaluateNode(arg, ctx);
      if (typeof resolved !== 'number') return { error: resolved };
      values.push(resolved);
    }
  }
  return { values };
}

function evaluateNode(node: FormulaAst, ctx: EvalContext): number | FormulaErrorKind {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'ref':
      return resolveCell(refToCellKey(node.ref), ctx);
    case 'range':
      return 'PARSE'; // 范围只允许出现在函数参数中
    case 'neg': {
      const value = evaluateNode(node.operand, ctx);
      return typeof value === 'number' ? -value : value;
    }
    case 'binary': {
      const left = evaluateNode(node.left, ctx);
      if (typeof left !== 'number') return left;
      const right = evaluateNode(node.right, ctx);
      if (typeof right !== 'number') return right;
      switch (node.op) {
        case '+':
          return left + right;
        case '-':
          return left - right;
        case '*':
          return left * right;
        case '/':
          return right === 0 ? 'DIV_ZERO' : left / right;
      }
      break;
    }
    case 'call': {
      const collected = collectFunctionValues(node.args, ctx);
      if ('error' in collected) return collected.error;
      const { values } = collected;
      switch (node.func) {
        case 'SUM':
          return values.reduce((total, value) => total + value, 0);
        case 'AVERAGE':
          return values.length === 0 ? 'DIV_ZERO' : values.reduce((total, value) => total + value, 0) / values.length;
        case 'MIN': {
          if (values.length === 0) return 0;
          let min = values[0];
          for (let i = 1; i < values.length; i += 1) if (values[i] < min) min = values[i];
          return min;
        }
        case 'MAX': {
          if (values.length === 0) return 0;
          let max = values[0];
          for (let i = 1; i < values.length; i += 1) if (values[i] > max) max = values[i];
          return max;
        }
        case 'COUNT':
          return values.length;
      }
      break;
    }
  }
  return 'PARSE';
}

function createContext(grid: string[][], formulaCells: Map<CellKey, string>): EvalContext {
  return { grid, formulaCells, memo: new Map(), visiting: new Set() };
}

function evaluateFormulaString(formula: string, ctx: EvalContext): number | FormulaErrorKind {
  const parsed = parseFormula(formula);
  if (!parsed.ok) return 'PARSE';
  return evaluateNode(parsed.ast, ctx);
}

/** 在表格上下文中求值单条公式（自动解析其依赖的公式单元格，含循环/越界检测）。 */
export function evaluateFormulaInTable(input: string, grid: string[][]): FormulaEvaluation {
  const formulaCells = extractFormulaCells(grid);
  const parsed = parseFormula(input);
  if ('ast' in parsed) {
    const ctx = createContext(grid, formulaCells);
    const value = evaluateNode(parsed.ast, ctx);
    return typeof value === 'number' ? { ok: true, value } : { ok: false, error: value };
  }
  return { ok: false, error: parsed.error, message: parsed.message };
}

// ===== 方案 A 存储：源码保留公式注释 + 显示计算值 =====

/** 把「计算值 + 公式」编码为单元格源码：`值 <!--zeditor-formula:公式-->`。 */
export function encodeFormulaCell(value: string, formula: string): string {
  const trimmedFormula = formula.trim();
  const trimmedValue = value.trim();
  return `${trimmedValue} <!--${FORMULA_COMMENT_PREFIX}${trimmedFormula}-->`;
}

/** 从单元格源码中拆出「显示值」与「公式」；无公式注释时 formula 为 null。 */
export function decodeFormulaCell(cell: string): { value: string; formula: string | null } {
  const match = FORMULA_COMMENT_PATTERN.exec(cell);
  if (!match) return { value: cell.trim(), formula: null };
  const formula = match[1].trim();
  const value = cell.replace(FORMULA_COMMENT_PATTERN, '').trim();
  return { value, formula };
}

/** 扫描表格，抽取所有带公式注释的单元格：键 `row,col` → 公式串。 */
export function extractFormulaCells(grid: string[][]): Map<CellKey, string> {
  const formulas = new Map<CellKey, string>();
  for (let row = 0; row < grid.length; row += 1) {
    const line = grid[row];
    for (let col = 0; col < line.length; col += 1) {
      const decoded = decodeFormulaCell(line[col]);
      if (decoded.formula) formulas.set(`${row},${col}`, decoded.formula);
    }
  }
  return formulas;
}

// ===== 依赖图 / 循环检测 / 增量重算 =====

/** 正向依赖图：公式单元格 → 其引用的全部单元格键。 */
export function buildDependencyGraph(formulaCells: Map<CellKey, string>): Map<CellKey, Set<CellKey>> {
  const graph = new Map<CellKey, Set<CellKey>>();
  for (const [key, formula] of formulaCells) {
    const deps = new Set<CellKey>();
    const parsed = parseFormula(formula);
    if (parsed.ok) {
      for (const ref of collectRefs(parsed.ast)) {
        const depKey = refToCellKey(ref);
        if (depKey !== key) deps.add(depKey);
      }
    }
    graph.set(key, deps);
  }
  return graph;
}

/** 反向依赖图：单元格 → 直接依赖它的公式单元格。 */
export function buildReverseGraph(graph: Map<CellKey, Set<CellKey>>): Map<CellKey, Set<CellKey>> {
  const reverse = new Map<CellKey, Set<CellKey>>();
  for (const [key, deps] of graph) {
    for (const dep of deps) {
      if (!reverse.has(dep)) reverse.set(dep, new Set());
      reverse.get(dep)!.add(key);
    }
  }
  return reverse;
}

/** 依赖图环检测（DFS 三色标记）；返回一个环上的单元格键序列，无环返回 null。 */
export function detectCycles(graph: Map<CellKey, Set<CellKey>>): CellKey[] | null {
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map<CellKey, number>();
  const stack: CellKey[] = [];
  let cycle: CellKey[] | null = null;

  const dfs = (key: CellKey): boolean => {
    color.set(key, GRAY);
    stack.push(key);
    for (const dep of graph.get(key) ?? []) {
      if (!graph.has(dep)) continue; // 普通值单元格无边
      const state = color.get(dep) ?? WHITE;
      if (state === GRAY) {
        const start = stack.indexOf(dep);
        cycle = stack.slice(start < 0 ? 0 : start);
        cycle.push(dep);
        return true;
      }
      if (state === WHITE && dfs(dep)) return true;
    }
    stack.pop();
    color.set(key, BLACK);
    return false;
  };

  for (const key of graph.keys()) {
    if ((color.get(key) ?? WHITE) === WHITE && dfs(key)) return cycle;
  }
  return null;
}

/** 给定变更单元格集合，传播出全部受影响的公式单元格（传递闭包，BFS）。 */
export function findDependents(
  reverseGraph: Map<CellKey, Set<CellKey>>,
  changedKeys: Iterable<CellKey>,
): Set<CellKey> {
  const affected = new Set<CellKey>(changedKeys);
  const queue: CellKey[] = [...changedKeys];
  while (queue.length > 0) {
    const key = queue.shift()!;
    const dependents = reverseGraph.get(key);
    if (!dependents) continue;
    for (const dep of dependents) {
      if (!affected.has(dep)) {
        affected.add(dep);
        queue.push(dep);
      }
    }
  }
  return affected;
}

export interface RecalcResult {
  /** 公式单元格的计算值（仅成功者）。 */
  values: Map<CellKey, number>;
  /** 公式单元格的错误（仅失败者）。 */
  errors: Map<CellKey, FormulaErrorKind>;
}

/** 重算全部公式单元格（基线；递归求值已保证依赖顺序与循环检测）。 */
export function recalculateGrid(grid: string[][], formulaCells: Map<CellKey, string>): RecalcResult {
  const ctx = createContext(grid, formulaCells);
  const values = new Map<CellKey, number>();
  const errors = new Map<CellKey, FormulaErrorKind>();
  for (const key of formulaCells.keys()) {
    const value = resolveCell(key, ctx);
    if (typeof value === 'number') values.set(key, value);
    else errors.set(key, value);
  }
  return { values, errors };
}

/** 增量重算：只重算变更单元格及其传递依赖涉及的公式单元格。 */
export function recalculateAfterChange(
  grid: string[][],
  formulaCells: Map<CellKey, string>,
  changedKeys: Iterable<CellKey>,
): RecalcResult {
  const graph = buildDependencyGraph(formulaCells);
  const reverse = buildReverseGraph(graph);
  const affected = findDependents(reverse, changedKeys);
  const ctx = createContext(grid, formulaCells);
  const values = new Map<CellKey, number>();
  const errors = new Map<CellKey, FormulaErrorKind>();
  for (const key of affected) {
    if (!formulaCells.has(key)) continue; // 只重算公式单元格
    const value = resolveCell(key, ctx);
    if (typeof value === 'number') values.set(key, value);
    else errors.set(key, value);
  }
  return { values, errors };
}

export interface RecalculateTableResult {
  /** 重算后的表格（公式单元格更新为 `新值 <!--公式-->`；出错单元格保持原样）。 */
  grid: string[][];
  /** 各公式单元格的错误（仅失败者）。 */
  errors: Map<CellKey, FormulaErrorKind>;
}

/**
 * 端到端重算：扫描表格中的公式注释 → 重算 → 回写显示值（保留公式注释）。
 * 这是方案 A 的主入口，供表格编辑链路在内容变化后调用。
 */
export function recalculateTable(grid: string[][]): RecalculateTableResult {
  const formulaCells = extractFormulaCells(grid);
  const { values, errors } = recalculateGrid(grid, formulaCells);
  const next = grid.map((row) => [...row]);
  for (const [key, value] of values) {
    const { row, col } = cellKeyToRef(key);
    const formula = formulaCells.get(key)!;
    next[row][col] = encodeFormulaCell(formatNumber(value), formula);
  }
  return { grid: next, errors };
}
