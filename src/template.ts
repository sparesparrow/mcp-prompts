// The template language of mcp-prompts: {{name}} placeholders plus a small, Handlebars-like set of
// blocks, so one template can serve several situations without a copy per case.
//
//   {{name}}  {{ name }}  {{name^}}             a value; ^ upper-cases its first letter
//   {{#if name}} … {{else if name == "v"}} … {{else}} … {{/if}}
//   {{#unless name}} … {{else}} … {{/unless}}
//   {{#each list}} {{this}} {{this.field}} {{@index}} {{@number}} {{@first}} {{@last}} {{else}} … {{/each}}
//   {{> prompt-id}}                             another prompt, filled with the same values
//
// A value is false when it is missing, empty, false, 0, an empty list or one of the strings "false",
// "0", "no" and "off" (MCP prompt arguments are always strings). == and != compare the value as text,
// trimmed and ignoring case. #each takes a list, or a string holding a JSON array or one item per
// line. A line that holds nothing but a block tag is removed with the tag, so blocks can sit on lines
// of their own. Tags that do not form a valid block are left in the text as written, with a warning.

export interface RenderedTemplate {
  text: string;
  /** Placeholders left in the text because no value was given for them. */
  missing: string[];
  /** Values that were given but that the template does not use (often a misspelt name). */
  unused: string[];
  /** Block tags and partials that could not be used, left in the text as written. Absent when there are none. */
  warnings?: string[];
}

export type TemplateHelper = (value: unknown, argument?: string) => unknown;

/** Extensible registry for template value helpers. Registering an existing name replaces it. */
export class TemplateHelperRegistry {
  private readonly helpers = new Map<string, TemplateHelper>();

  register(name: string, helper: TemplateHelper): this {
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(name)) throw new TypeError(`Invalid template helper name: ${name}`);
    if (typeof helper !== 'function') throw new TypeError(`Template helper ${name} must be a function`);
    this.helpers.set(name, helper);
    return this;
  }

  get(name: string): TemplateHelper | undefined {
    return this.helpers.get(name);
  }
}

/** Built-in helpers, with a fresh registry for callers that want to add or replace helpers. */
export function createTemplateHelperRegistry(): TemplateHelperRegistry {
  return new TemplateHelperRegistry()
    .register('toUpperCase', value => stringify(value).toUpperCase())
    .register('toLowerCase', value => stringify(value).toLowerCase())
    .register('jsonStringify', value => JSON.stringify(value) ?? 'null')
    .register('formatDate', (value, locale = 'en-US') => {
      const date = value instanceof Date ? value : new Date(String(value));
      return Number.isNaN(date.getTime())
        ? stringify(value)
        : new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date);
    })
    .register('default', (value, fallback = '') => value === undefined || value === null || value === '' ? fallback : value)
    .register('join', (value, separator = ', ') => Array.isArray(value) ? value.join(separator) : stringify(value));
}

const DEFAULT_HELPERS = createTemplateHelperRegistry();

export interface RenderOptions {
  /** The content of another prompt, for {{> id}}; undefined when there is no such prompt. */
  partial?: (id: string) => string | undefined;
  /** Helpers available to value pipelines. Defaults to the built-in helper registry. */
  helpers?: TemplateHelperRegistry;
}

/** The template cannot be rendered within the limits (output size). */
export class TemplateError extends Error {}

/** Longest text a render may produce; nested #each over long lists could otherwise fill memory. */
export const MAX_RENDERED_CHARS = 4_000_000;
/** Deepest nesting of blocks and partials; deeper tags are left as text. */
const MAX_DEPTH = 64;
/** Most items #each repeats its body for. */
const MAX_EACH_ITEMS = 10_000;
const MAX_WARNINGS = 20;

// {{…}} with no braces inside. Spaces are trimmed in code: a pattern with \s* on both sides of a lazy
// group took time cubic in the length of an unclosed "{{   ...", and a prompt may be a megabyte long.
const TAG = /\{\{([^{}]+)\}\}/g;
const NAME = /^(?:@[A-Za-z]+|[A-Za-z_][\w.-]*)$/;
const PARTIAL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const CONDITION = /^(\S+?)\s*(?:(==|!=)\s*(?:"([^"]*)"|'([^']*)'|(\S+)))?$/;

interface Condition {
  name: string;
  op?: '==' | '!=';
  value?: string;
  /** #unless: the branch is taken when the condition does not hold. */
  negate?: boolean;
}

type Node =
  | { kind: 'text'; text: string }
  | { kind: 'var'; raw: string; name: string; helpers?: Array<{ name: string; argument?: string }> }
  | { kind: 'partial'; raw: string; id: string }
  | { kind: 'if'; branches: Array<{ cond?: Condition; body: Node[] }> }
  | { kind: 'each'; name: string; body: Node[]; otherwise?: Node[] };

interface Frame {
  kind: 'if' | 'unless' | 'each' | 'root';
  /** Literal text of the opening tag, and of each else tag, to restore a block that is never closed. */
  opener: string;
  branches: Array<{ cond?: Condition; tag: string; body: Node[] }>;
  name?: string;
  hasElse: boolean;
}

interface Parsed {
  nodes: Node[];
  warnings: string[];
}

/** Split a value expression on pipes, without splitting quoted helper arguments. */
function parsePipeline(expression: string): { name: string; helpers: Array<{ name: string; argument?: string }> } | undefined {
  const parts: string[] = [];
  let quote = '';
  let escaped = false;
  let start = 0;
  for (let i = 0; i < expression.length; i++) {
    const char = expression[i];
    if (escaped) { escaped = false; continue; }
    if (quote === '"' && char === '\\') { escaped = true; continue; }
    if (quote) { if (char === quote) quote = ''; continue; }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === '|') { parts.push(expression.slice(start, i).trim()); start = i + 1; }
  }
  if (parts.length === 0) return undefined;
  parts.push(expression.slice(start).trim());
  const name = parts.shift()!;
  if (!NAME.test(name)) return undefined;
  const helpers: Array<{ name: string; argument?: string }> = [];
  for (const part of parts) {
    const match = /^([A-Za-z][A-Za-z0-9]*)(?:\s+("(?:[^"\\]|\\.)*"|'[^']*'))?$/.exec(part);
    if (!match) return undefined;
    let argument: string | undefined;
    if (match[2]) {
      argument = match[2][0] === '"' ? JSON.parse(match[2]) as string : match[2].slice(1, -1);
    }
    helpers.push({ name: match[1], ...(argument === undefined ? {} : { argument }) });
  }
  return { name, helpers };
}

function parseCondition(text: string): Condition | undefined {
  const match = CONDITION.exec(text.trim());
  if (!match || !NAME.test(match[1])) return undefined;
  const [, name, op, double, single, bare] = match;
  return op ? { name, op: op as '==' | '!=', value: double ?? single ?? bare } : { name };
}

function isSpace(code: number): boolean {
  return code === 32 || code === 9 || code === 13;
}

/**
 * Where a block tag at [start, end) sits alone on its line, the span from the start of that line to
 * just after its newline; otherwise undefined. Only the whitespace around the tag is scanned, back to
 * the previous tag at most, so parsing stays linear in the length of the template.
 */
function standalone(content: string, start: number, end: number, previousEnd: number): [number, number] | undefined {
  let i = start - 1;
  while (i >= previousEnd && (content.charCodeAt(i) === 32 || content.charCodeAt(i) === 9)) i--;
  let lineStart: number;
  if (i >= previousEnd) {
    if (content.charCodeAt(i) !== 10) return undefined;
    lineStart = i + 1;
  } else {
    // Only whitespace since the previous tag: that tag must have ended a line (or the text begins here).
    if (previousEnd !== 0 && content.charCodeAt(previousEnd - 1) !== 10) return undefined;
    lineStart = previousEnd;
  }
  let j = end;
  while (j < content.length && isSpace(content.charCodeAt(j))) j++;
  if (j < content.length && content.charCodeAt(j) !== 10) return undefined;
  return [lineStart, j < content.length ? j + 1 : j];
}

function parse(content: string): Parsed {
  const warnings: string[] = [];
  const warn = (message: string) => { warnings.push(message); };
  const root: Frame = { kind: 'root', opener: '', branches: [{ tag: '', body: [] }], hasElse: false };
  const stack: Frame[] = [root];
  const top = () => stack[stack.length - 1];
  const body = () => { const branches = top().branches; return branches[branches.length - 1].body; };
  const pushText = (text: string) => {
    if (text === '') return;
    const nodes = body();
    const last = nodes[nodes.length - 1];
    if (last && last.kind === 'text') last.text += text;
    else nodes.push({ kind: 'text', text });
  };

  let cursor = 0;
  let previousEnd = 0;
  TAG.lastIndex = 0;
  for (let match = TAG.exec(content); match; match = TAG.exec(content)) {
    const start = match.index;
    const end = start + match[0].length;
    const raw = match[0];
    const inner = match[1].trim();
    const keyword = /^(#if|#unless|#each|else if|else|\/if|\/unless|\/each)(?:\s+|$)/.exec(inner)?.[1];

    if (!keyword) {
      pushText(content.slice(cursor, start));
      cursor = end;
      previousEnd = end;
      if (inner === '') pushText(raw);
      else if (inner.startsWith('>') && PARTIAL_ID.test(inner.slice(1).trim())) {
        body().push({ kind: 'partial', raw, id: inner.slice(1).trim() });
      } else {
        const pipeline = parsePipeline(inner);
        body().push(pipeline
          ? { kind: 'var', raw, name: pipeline.name, helpers: pipeline.helpers }
          : { kind: 'var', raw, name: inner });
      }
      continue;
    }

    // A block tag. Alone on its line, the line goes with it.
    const span = standalone(content, start, end, previousEnd);
    const [cutStart, cutEnd] = span ?? [start, end];
    pushText(content.slice(cursor, Math.max(cursor, cutStart)));
    const literal = content.slice(Math.max(cursor, cutStart), cutEnd);
    cursor = cutEnd;
    previousEnd = cutEnd;
    const argument = inner.slice(keyword.length).trim();
    const frame = top();

    if (keyword === '#if' || keyword === '#unless' || keyword === '#each') {
      const cond = keyword === '#each' ? (NAME.test(argument) ? { name: argument } : undefined) : parseCondition(argument);
      if (!cond || (keyword !== '#if' && cond.op)) {
        warn(`${raw}: not a valid block tag; left as text`);
        pushText(literal);
      } else if (stack.length > MAX_DEPTH) {
        warn(`${raw}: blocks nested deeper than ${MAX_DEPTH}; left as text`);
        pushText(literal);
      } else {
        stack.push({
          kind: keyword.slice(1) as Frame['kind'],
          opener: literal,
          branches: [{ cond, tag: literal, body: [] }],
          name: cond.name,
          hasElse: false,
        });
      }
      continue;
    }

    if (keyword === 'else' || keyword === 'else if') {
      const cond = keyword === 'else if' ? parseCondition(argument) : undefined;
      const valid = frame.kind !== 'root' && !frame.hasElse && (keyword === 'else'
        ? argument === ''
        : frame.kind === 'if' && cond !== undefined);
      if (!valid) {
        warn(`${raw}: no #if, #unless or #each it can belong to here (or a second plain else); left as text`);
        pushText(literal);
      } else {
        if (keyword === 'else') frame.hasElse = true;
        frame.branches.push({ cond, tag: literal, body: [] });
      }
      continue;
    }

    // A closing tag.
    if (frame.kind !== keyword.slice(1)) {
      warn(`${raw}: no open block of that kind to close; left as text`);
      pushText(literal);
      continue;
    }
    stack.pop();
    body().push(toNode(frame));
  }
  pushText(content.slice(cursor));

  // Blocks never closed: their tags are text again, their contents stay in place.
  while (stack.length > 1) {
    const frame = stack.pop() as Frame;
    warn(`${frame.opener.trim()}: never closed with {{/${frame.kind}}}; left as text`);
    for (const branch of frame.branches) {
      pushText(branch.tag);
      for (const node of branch.body) {
        if (node.kind === 'text') pushText(node.text);
        else body().push(node);
      }
    }
  }

  if (warnings.length > MAX_WARNINGS) {
    const rest = warnings.length - MAX_WARNINGS;
    warnings.length = MAX_WARNINGS;
    warnings.push(`… and ${rest} more`);
  }
  return { nodes: root.branches[0].body, warnings };
}

function toNode(frame: Frame): Node {
  if (frame.kind === 'each') {
    const [first, otherwise] = frame.branches;
    return { kind: 'each', name: frame.name as string, body: first.body, ...(otherwise ? { otherwise: otherwise.body } : {}) };
  }
  if (frame.kind === 'unless') {
    // unless x = if (not x); its else is the branch where x holds.
    const [first, otherwise] = frame.branches;
    const branches: Array<{ cond?: Condition; body: Node[] }> = [
      { cond: { ...(first.cond as Condition), negate: true }, body: first.body },
    ];
    if (otherwise) branches.push({ body: otherwise.body });
    return { kind: 'if', branches };
  }
  return { kind: 'if', branches: frame.branches.map(({ cond, body }) => ({ cond, body })) };
}

function stringify(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

const FALSE_WORDS = new Set(['', 'false', '0', 'no', 'off']);

function truthy(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return !FALSE_WORDS.has(value.trim().toLowerCase());
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0 && !Number.isNaN(value);
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function toList(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        // Not JSON: one item per line, below.
      }
    }
    return value.split(/\r?\n/).map(line => line.trim()).filter(line => line !== '');
  }
  return [value];
}

const own = (object: unknown, key: string): boolean =>
  typeof object === 'object' && object !== null && Object.prototype.hasOwnProperty.call(object, key);

interface Scope {
  item?: { value: unknown; index: number; count: number };
}

interface Context {
  variables: Record<string, unknown>;
  options: RenderOptions;
  used: Set<string>;
  missing: Set<string>;
  warnings: string[];
  partials: string[];
  helpers: TemplateHelperRegistry;
  length: number;
}

const ABSENT = Symbol('absent');

function lookup(name: string, scope: Scope, ctx: Context): unknown {
  // Inside #each: the item, its fields and its position. Outside, these names are ordinary variables.
  const item = scope.item;
  if (item) {
    if (name === 'this') return item.value;
    if (name.startsWith('this.')) {
      const key = name.slice(5);
      return own(item.value, key) ? (item.value as Record<string, unknown>)[key] : ABSENT;
    }
    switch (name) {
      case '@index': return item.index;
      case '@number': return item.index + 1;
      case '@first': return item.index === 0;
      case '@last': return item.index === item.count - 1;
    }
    if (own(item.value, name)) return (item.value as Record<string, unknown>)[name];
  }
  if (own(ctx.variables, name)) {
    const value = ctx.variables[name];
    if (value === undefined || value === null) return ABSENT;
    ctx.used.add(name);
    return value;
  }
  return ABSENT;
}

function holds(cond: Condition, scope: Scope, ctx: Context): boolean {
  const value = lookup(cond.name, scope, ctx);
  let result: boolean;
  if (!cond.op) result = value !== ABSENT && truthy(value);
  else {
    const same = value !== ABSENT && stringify(value).trim().toLowerCase() === (cond.value ?? '').trim().toLowerCase();
    result = cond.op === '==' ? same : !same;
  }
  return cond.negate ? !result : result;
}

function emit(out: string[], text: string, ctx: Context): void {
  ctx.length += text.length;
  if (ctx.length > MAX_RENDERED_CHARS) {
    throw new TemplateError(`The filled template would be longer than ${MAX_RENDERED_CHARS} characters; give shorter lists or values`);
  }
  out.push(text);
}

function renderNodes(nodes: Node[], scope: Scope, ctx: Context, out: string[]): void {
  for (const node of nodes) {
    switch (node.kind) {
      case 'text':
        emit(out, node.text, ctx);
        break;
      case 'var': {
        let value = lookup(node.name, scope, ctx);
        // A leading default helper deliberately handles an absent value; otherwise it stays missing.
        if (value === ABSENT && node.helpers?.[0]?.name === 'default') value = undefined;
        if (value !== ABSENT) {
          let failed = false;
          for (const filter of node.helpers ?? []) {
            const helper = ctx.helpers.get(filter.name);
            if (!helper) {
              ctx.warnings.push(`{{${node.name} | ${filter.name}}}: unknown template helper; left as text`);
              failed = true;
              break;
            }
            try {
              value = helper(value, filter.argument);
            } catch (error) {
              ctx.warnings.push(`{{${node.name} | ${filter.name}}}: helper failed (${error instanceof Error ? error.message : String(error)}); left as text`);
              failed = true;
              break;
            }
          }
          emit(out, failed ? node.raw : stringify(value), ctx);
          break;
        }
        if (node.name.endsWith('^')) {
          value = lookup(node.name.slice(0, -1), scope, ctx);
          if (value !== ABSENT) {
            const text = stringify(value);
            emit(out, text.charAt(0).toUpperCase() + text.slice(1), ctx);
            break;
          }
        }
        ctx.missing.add(node.name);
        emit(out, node.raw, ctx);
        break;
      }
      case 'if': {
        const branch = node.branches.find(candidate => !candidate.cond || holds(candidate.cond, scope, ctx));
        if (branch) renderNodes(branch.body, scope, ctx, out);
        break;
      }
      case 'each': {
        const value = lookup(node.name, scope, ctx);
        const items = value === ABSENT ? [] : toList(value);
        if (items.length === 0) {
          if (node.otherwise) renderNodes(node.otherwise, scope, ctx, out);
          else if (value === ABSENT) ctx.missing.add(node.name);
          break;
        }
        if (items.length > MAX_EACH_ITEMS) {
          throw new TemplateError(`{{#each ${node.name}}} got ${items.length} items; at most ${MAX_EACH_ITEMS} are allowed`);
        }
        items.forEach((item, index) => renderNodes(node.body, { item: { value: item, index, count: items.length } }, ctx, out));
        break;
      }
      case 'partial': {
        const content = ctx.options.partial?.(node.id);
        if (content === undefined) {
          if (ctx.options.partial) ctx.warnings.push(`{{> ${node.id}}}: no prompt with that id is served; left as text`);
          emit(out, node.raw, ctx);
        } else if (ctx.partials.includes(node.id)) {
          ctx.warnings.push(`{{> ${node.id}}}: the prompt includes itself; left as text`);
          emit(out, node.raw, ctx);
        } else if (ctx.partials.length >= MAX_DEPTH) {
          ctx.warnings.push(`{{> ${node.id}}}: partials nested deeper than ${MAX_DEPTH}; left as text`);
          emit(out, node.raw, ctx);
        } else {
          const parsed = parse(content);
          ctx.warnings.push(...parsed.warnings.map(message => `in {{> ${node.id}}}: ${message}`));
          ctx.partials.push(node.id);
          renderNodes(parsed.nodes, scope, ctx, out);
          ctx.partials.pop();
        }
        break;
      }
    }
  }
}

/**
 * Fills a template in one pass over its text, so a value that itself contains {{other}} is inserted
 * as written instead of being filled in by a later variable.
 */
export function renderTemplate(content: string, variables: Record<string, unknown>, options: RenderOptions = {}): RenderedTemplate {
  const parsed = parse(content);
  const ctx: Context = {
    variables,
    options,
    used: new Set(),
    missing: new Set(),
    warnings: [...parsed.warnings],
    partials: [],
    helpers: options.helpers ?? DEFAULT_HELPERS,
    length: 0,
  };
  const out: string[] = [];
  renderNodes(parsed.nodes, {}, ctx, out);
  return {
    text: out.join(''),
    missing: Array.from(ctx.missing),
    unused: Object.keys(variables).filter(name => !ctx.used.has(name)),
    ...(ctx.warnings.length > 0 ? { warnings: ctx.warnings } : {}),
  };
}

const isLocal = (name: string) => name === 'this' || name.startsWith('this.') || name.startsWith('@');

/**
 * What a template reads, without rendering it: the variables (in order of first use; names used only
 * as #each item fields count too, so write those as this.field), the partials it includes, and the
 * tags that do not form valid blocks.
 */
export function templateVariables(content: string): { variables: string[]; partials: string[]; errors: string[] } {
  const parsed = parse(content);
  const variables = new Set<string>();
  const partials = new Set<string>();
  const add = (name: string | undefined) => {
    if (!name || isLocal(name)) return;
    variables.add(name.endsWith('^') ? name.slice(0, -1) : name);
  };
  const walk = (nodes: Node[]) => {
    for (const node of nodes) {
      if (node.kind === 'var') add(node.name);
      else if (node.kind === 'partial') partials.add(node.id);
      else if (node.kind === 'if') {
        for (const branch of node.branches) {
          add(branch.cond?.name);
          walk(branch.body);
        }
      } else if (node.kind === 'each') {
        add(node.name);
        walk(node.body);
        if (node.otherwise) walk(node.otherwise);
      }
    }
  };
  walk(parsed.nodes);
  return { variables: Array.from(variables), partials: Array.from(partials), errors: parsed.warnings };
}
