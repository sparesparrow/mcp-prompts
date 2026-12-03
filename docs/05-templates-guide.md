# Templates

A template is a prompt with `"isTemplate": true` whose content has placeholders. `apply_template`
(MCP tool), `prompts/get` (MCP prompt, with `--expose prompts`), `POST /v1/prompts/:id/apply` (HTTP)
and `mcp-prompts render` (command line) fill it in, all with the same engine (`src/template.ts`).

```json
{
  "id": "greeting",
  "name": "Greeting",
  "content": "Hello, {{name}}! Today is {{date}}.",
  "isTemplate": true,
  "variables": ["name", { "name": "date", "description": "ISO date", "required": false }]
}
```

`variables` lists every name the content reads; the library tests fail when one is missing.

## Placeholders

| Syntax | Result |
|---|---|
| `{{name}}`, `{{ name }}` | The value. Objects and lists are written as JSON. |
| `{{name^}}` | The value with its first letter upper-cased (`assemble{{variant^}}` → `assembleDebug`). |
| `{{name | toUpperCase}}` | Apply a built-in value helper; helpers can be chained. |

A placeholder with no value stays in the text as written and is named in `missing`; a value the
template does not use is named in `unused` (often a misspelt name). The text is filled in one pass,
so a value that itself contains `{{other}}` is inserted as written.

## Value helpers

Use a pipe after a variable to transform its value. Helpers run from left to right, and an optional
argument is a quoted string:

```text
{{name | toUpperCase}}
{{name | toLowerCase}}
{{payload | jsonStringify}}
{{date | formatDate}}
{{items | join ", "}}
{{name | default "anonymous" | toUpperCase}}
```

The built-ins are `toUpperCase`, `toLowerCase`, `jsonStringify`, `formatDate` (medium date in
`en-US` by default; pass a locale such as `"cs-CZ"` to change it), `default` (for missing,
null or empty-string values) and `join` (arrays, with an optional separator). Unknown helpers are
left in the template and reported in `warnings`.

Applications can extend or replace helpers without changing the engine:

```ts
import { createTemplateHelperRegistry, renderTemplate } from '@sparesparrow/mcp-prompts';

const helpers = createTemplateHelperRegistry()
  .register('slug', value => String(value).toLowerCase().replace(/\\s+/g, '-'));

const rendered = renderTemplate('{{title | slug}}', { title: 'Hello World' }, { helpers });
```

A registry is passed per render, so custom helpers do not leak between callers.

## Blocks

```text
{{#if trigger == "pre-compact"}}
Keep it short.
{{else if trigger == "handoff"}}
Write for a reader who has none of this conversation.
{{else}}
Go deep.
{{/if}}

{{#unless quiet}}Say why.{{/unless}}

{{#each steps}}
{{@number}}. {{this}}
{{else}}
No steps given.
{{/each}}

{{> footer-prompt-id}}
```

- **`{{#if name}}`** takes the branch when the value is present and not false: missing, empty,
  `false`, `0`, an empty list and the strings `"false"`, `"0"`, `"no"` and `"off"` are false (MCP prompt
  arguments are always strings). **`{{#if name == "value"}}`** and **`!=`** compare the value as text,
  trimmed and ignoring case; the value may be quoted with `"` or `'`, or bare. Chain with
  **`{{else if …}}`**, end with one **`{{else}}`**.
- **`{{#unless name}}`** is the reverse of `#if`, with an optional `{{else}}`.
- **`{{#each list}}`** repeats its body per item. The list is a JSON array, or a string holding a JSON
  array or one item per line. Inside: `{{this}}`, `{{this.field}}` (or `{{field}}`) for object items,
  `{{@index}}` (from 0), `{{@number}}` (from 1), `{{@first}}`, `{{@last}}`; other names are the
  template's variables. `{{else}}` is used for an empty list.
- **`{{> id}}`** inserts another prompt served by the same install, filled with the same values.

A variable that only a condition reads may be left out and is never reported as missing. A list that
`#each` needs and that is not given is missing, unless the block has an `{{else}}`.

A line that holds nothing but a block tag is removed together with the tag, so blocks can sit on
lines of their own without leaving blank lines. Tags that do not form a valid block (an `{{/if}}`
without its `{{#if}}`, a block never closed, a second plain `{{else}}`), partials that name no served
prompt and partials that include themselves are left in the text as written and reported in
`warnings`. Blocks nest up to 64 deep; the filled text is at most 4 MB and `#each` takes at most
10,000 items.

Jinja control-flow tags (`{% if %}`) are not supported. The pipe syntax above is the mcp-prompts
helper pipeline, not full Jinja compatibility.

## Templates that ask to be used at certain moments

A prompt can say when an agent should reach for it without being asked:

```json
"metadata": {
  "triggers": ["pre-compact", "pull-request", "handoff", "milestone"],
  "triggerArgument": "trigger"
}
```

The server's MCP instructions (which clients put in the model's context) then name the prompt, the
moments and the variable to set to the moment's name. Known moments are `pre-compact`,
`pull-request`, `handoff`, `milestone`, `session-start` and `stuck`; other words are passed on as
written. At most five such prompts are named, so keep `triggers` for prompts that matter at those
moments. `checkpoint-review` is the bundled example.

## Rendering outside an MCP client

```bash
mcp-prompts render checkpoint-review --var trigger=handoff --var project=mia
mcp-prompts render agents-md --vars repo.json > AGENTS.md     # lists work in a JSON file
mcp-prompts render agents-md --vars repo.json --json          # text, missing, unused, warnings
```

The text goes to stdout unchanged. Anything missing, unused or left as text is reported on stderr
and makes the exit code 1. The install options (`--profile`, `--prompts-dir`, …) apply, so a profile
limits what can be rendered and which partials resolve.

## Checking a template

`templateVariables(content)` in `src/template.ts` returns `{ variables, partials, errors }` without
rendering. The library tests use it to require that every variable is declared, every partial exists
and no block is malformed; run `pnpm test` after adding a template.
