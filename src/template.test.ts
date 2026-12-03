import { describe, expect, it } from 'vitest';
import { createTemplateHelperRegistry, renderTemplate, TemplateError, templateVariables } from './template';

describe('template blocks: #if / else if / else / #unless', () => {
  it('renders the branch whose condition holds', () => {
    const t = '{{#if detail}}Detail: {{detail}}{{else}}No detail{{/if}}';
    expect(renderTemplate(t, { detail: 'x' }).text).toBe('Detail: x');
    expect(renderTemplate(t, {}).text).toBe('No detail');
    expect(renderTemplate(t, {}).missing).toEqual([]);
  });

  it('treats empty, "false", "0", "no", "off", false, 0 and [] as false', () => {
    for (const value of ['', 'false', 'FALSE', '0', 'no', 'off', false, 0, []]) {
      expect(renderTemplate('{{#if v}}yes{{else}}no{{/if}}', { v: value }).text, JSON.stringify(value)).toBe('no');
    }
    for (const value of ['x', 'true', 1, true, ['a'], { a: 1 }]) {
      expect(renderTemplate('{{#if v}}yes{{else}}no{{/if}}', { v: value }).text, JSON.stringify(value)).toBe('yes');
    }
  });

  it('compares with == and != (trimmed, case-insensitive), with else if chains', () => {
    const t = '{{#if trigger == "pre-compact"}}A{{else if trigger == \'pull-request\'}}B{{else if trigger != handoff}}C{{else}}D{{/if}}';
    expect(renderTemplate(t, { trigger: 'pre-compact' }).text).toBe('A');
    expect(renderTemplate(t, { trigger: ' Pull-Request ' }).text).toBe('B');
    expect(renderTemplate(t, { trigger: 'milestone' }).text).toBe('C');
    expect(renderTemplate(t, { trigger: 'handoff' }).text).toBe('D');
    // A comparison with a variable that is not given: == is false, != is true.
    expect(renderTemplate(t, {}).text).toBe('C');
  });

  it('negates with #unless and supports else there', () => {
    expect(renderTemplate('{{#unless quiet}}loud{{else}}quiet{{/unless}}', { quiet: 'yes' }).text).toBe('quiet');
    expect(renderTemplate('{{#unless quiet}}loud{{/unless}}', {}).text).toBe('loud');
  });

  it('reports only the placeholders of the branch taken as missing, and condition variables as used', () => {
    const rendered = renderTemplate('{{#if a}}{{x}}{{else}}{{y}}{{/if}}', { a: 'on', extra: 1 });
    expect(rendered.missing).toEqual(['x']);
    expect(rendered.unused).toEqual(['extra']);
  });

  it('nests blocks', () => {
    const t = '{{#if a}}[{{#if b}}ab{{else}}a{{/if}}]{{/if}}';
    expect(renderTemplate(t, { a: 1, b: 1 }).text).toBe('[ab]');
    expect(renderTemplate(t, { a: 1 }).text).toBe('[a]');
    expect(renderTemplate(t, {}).text).toBe('');
  });

  it('removes lines that hold nothing but a block tag', () => {
    const t = 'Start\n{{#if a}}\n  inside\n{{else}}\n  other\n{{/if}}\nEnd\n';
    expect(renderTemplate(t, { a: 'x' }).text).toBe('Start\n  inside\nEnd\n');
    expect(renderTemplate(t, {}).text).toBe('Start\n  other\nEnd\n');
    expect(renderTemplate('A\r\n  {{#if a}}  \r\nB\r\n{{/if}}\r\nC', { a: 1 }).text).toBe('A\r\nB\r\nC');
    // A tag that shares its line with text keeps the line.
    expect(renderTemplate('x {{#if a}}y{{/if}} z\n', { a: 1 }).text).toBe('x y z\n');
  });
});

describe('template blocks: #each', () => {
  it('repeats the body for each item, with this, @index, @number, @first and @last', () => {
    const t = '{{#each items}}{{@number}}. {{this}}{{#unless @last}}, {{/unless}}{{/each}}';
    expect(renderTemplate(t, { items: ['a', 'b', 'c'] }).text).toBe('1. a, 2. b, 3. c');
    expect(renderTemplate('{{#each items}}{{@index}}{{#if @first}}!{{/if}}{{/each}}', { items: ['a', 'b'] }).text).toBe('0!1');
  });

  it('reads fields of object items as this.field or by name, and outer variables by name', () => {
    const t = '{{#each people}}{{this.name}}/{{role}}@{{team}};{{/each}}';
    const rendered = renderTemplate(t, { people: [{ name: 'Ada', role: 'dev' }, { name: 'Bo', role: 'ops' }], team: 'core' });
    expect(rendered.text).toBe('Ada/dev@core;Bo/ops@core;');
    expect(rendered.unused).toEqual([]);
  });

  it('accepts a JSON array or newline-separated lines as a string (MCP prompt arguments are strings)', () => {
    const t = '{{#each steps}}- {{this}}\n{{/each}}';
    expect(renderTemplate(t, { steps: '["build","test"]' }).text).toBe('- build\n- test\n');
    expect(renderTemplate(t, { steps: 'build\n\n  test  \n' }).text).toBe('- build\n- test\n');
  });

  it('renders else for an empty list, and reports a list that is not given and has no else as missing', () => {
    expect(renderTemplate('{{#each xs}}{{this}}{{else}}none{{/each}}', { xs: [] }).text).toBe('none');
    expect(renderTemplate('{{#each xs}}{{this}}{{else}}none{{/each}}', {}).missing).toEqual([]);
    expect(renderTemplate('{{#each xs}}{{this}}{{/each}}', {}).missing).toEqual(['xs']);
  });

  it('caps the length of the rendered text', () => {
    const many = Array.from({ length: 1000 }, (_, i) => i);
    const t = '{{#each a}}{{#each a}}{{#each a}}{{this}}{{/each}}{{/each}}{{/each}}';
    expect(() => renderTemplate(t, { a: many })).toThrow(TemplateError);
  });
});

describe('template partials', () => {
  const library: Record<string, string> = {
    header: '# {{title}}',
    footer: '-- {{author}}',
    loop: 'again {{> loop}}',
  };
  const partial = (id: string) => library[id];

  it('inserts another prompt, filled with the same values', () => {
    const rendered = renderTemplate('{{> header}}\nbody\n{{>footer}}', { title: 'T', author: 'A' }, { partial });
    expect(rendered.text).toBe('# T\nbody\n-- A');
    expect(rendered.missing).toEqual([]);
  });

  it('leaves an unknown or recursive partial as written and says why', () => {
    const unknown = renderTemplate('{{> nope}}', {}, { partial });
    expect(unknown.text).toBe('{{> nope}}');
    expect(unknown.warnings?.[0]).toMatch(/nope/);
    const cyclic = renderTemplate('{{> loop}}', {}, { partial });
    expect(cyclic.text).toBe('again {{> loop}}');
    expect(cyclic.warnings?.[0]).toMatch(/includes itself/);
    // Without a resolver, partials stay as written too.
    expect(renderTemplate('{{> header}}', {}).text).toBe('{{> header}}');
  });
});

describe('template robustness', () => {
  it('leaves tags of malformed blocks as text, with a warning, and still fills the rest', () => {
    const unclosed = renderTemplate('{{#if a}}x {{v}}', { a: 1, v: 'V' });
    expect(unclosed.text).toBe('{{#if a}}x V');
    expect(unclosed.warnings?.[0]).toMatch(/never closed/);
    const stray = renderTemplate('x{{/each}}{{v}}', { v: 'V' });
    expect(stray.text).toBe('x{{/each}}V');
    expect(stray.warnings?.[0]).toMatch(/no open block/);
    const crossed = renderTemplate('{{#if a}}{{#each b}}x{{/if}}{{/each}}', { a: 1, b: [1] });
    expect(crossed.warnings?.length).toBeGreaterThan(0);
    const twoElses = renderTemplate('{{#if a}}1{{else}}2{{else}}3{{/if}}', {});
    expect(twoElses.warnings?.[0]).toMatch(/else/);
  });

  it('keeps the result shape of plain templates (no warnings key)', () => {
    expect(renderTemplate('Hi {{who}}', { who: 'x' })).toEqual({ text: 'Hi x', missing: [], unused: [] });
  });

  it('parses a megabyte of block tags in linear time', () => {
    const hostile = `${'{{#if a}}'.repeat(50_000)}${' '.repeat(500_000)}${'{{/if}}'.repeat(50_000)}`;
    const started = Date.now();
    renderTemplate(hostile, { a: 1 });
    renderTemplate(`${'  {{else}}'.repeat(100_000)}`, {});
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe('templateVariables', () => {
  it('lists the variables a template reads, its partials, and structural errors', () => {
    const t = '{{#if trigger == "x"}}{{a}}{{else}}{{b^}}{{/if}}{{#each items}}{{this}} {{this.k}} {{@index}} {{c}}{{/each}}{{> part}}';
    expect(templateVariables(t)).toEqual({ variables: ['trigger', 'a', 'b', 'items', 'c'], partials: ['part'], errors: [] });
    expect(templateVariables('{{#if a}}').errors.length).toBe(1);
  });
});


describe('template helper pipelines', () => {
  it('applies built-in helpers in order and supports arguments', () => {
    expect(renderTemplate('{{name | toUpperCase}}', { name: 'Ada' }).text).toBe('ADA');
    expect(renderTemplate('{{name | toLowerCase}}', { name: 'ADA' }).text).toBe('ada');
    expect(renderTemplate('{{value | jsonStringify}}', { value: { a: 1 } }).text).toBe('{"a":1}');
    expect(renderTemplate('{{items | join "; "}}', { items: ['a', 'b'] }).text).toBe('a; b');
    expect(renderTemplate('{{name | default "anonymous" | toUpperCase}}', { name: '' }).text).toBe('ANONYMOUS');
  });

  it('allows callers to register and override helpers', () => {
    const helpers = createTemplateHelperRegistry().register('surround', (value, wrapper = '!') => `${wrapper}${String(value)}${wrapper}`);
    expect(renderTemplate('{{value | surround "?"}}', { value: 'x' }, { helpers }).text).toBe('?x?');
    helpers.register('toUpperCase', value => `[${String(value)}]`);
    expect(renderTemplate('{{value | toUpperCase}}', { value: 'x' }, { helpers }).text).toBe('[x]');
  });

  it('preserves unknown helpers as text and reports a warning', () => {
    const rendered = renderTemplate('{{value | notRegistered}}', { value: 'x' });
    expect(rendered.text).toBe('{{value | notRegistered}}');
    expect(rendered.warnings?.[0]).toMatch(/unknown template helper/);
  });

  it('uses default for absent variables while preserving other missing placeholders', () => {
    const rendered = renderTemplate('{{missing | default "anonymous" | toUpperCase}} / {{other}}', {});
    expect(rendered.text).toBe('ANONYMOUS / {{other}}');
    expect(rendered.missing).toEqual(['other']);
  });

  it('keeps missing variables visible when no default helper leads the pipeline', () => {
    const rendered = renderTemplate('{{missing | toUpperCase}}', {});
    expect(rendered.text).toBe('{{missing | toUpperCase}}');
    expect(rendered.missing).toEqual(['missing']);
  });
});
