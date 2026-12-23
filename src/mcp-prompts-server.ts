import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ErrorCode,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ReadResourceRequestSchema,
  type CallToolResult,
  type ToolAnnotations,
} from '@modelcontextprotocol/sdk/types.js';
import { z, ZodError } from 'zod';
import * as fs from 'fs';
import * as path from 'path';
import { logger, SYNC_WAIT_MS, waitAtMost } from './utils.js';
import {
  CreatePromptParams,
  PromptConflictError,
  PromptNotFoundError,
  PromptStaleError,
  PromptStorageError,
  PromptStore,
  PromptUsageError,
  MAX_SUMMARY_DESCRIPTION,
  shorten,
  StoredPrompt,
  UpdatePromptParams,
} from './prompt-store.js';
import { openConfiguredStore, resolveOptions, type Capability } from './server-options.js';

// Builds the MCP server for one install: the prompts it serves (a store, possibly a selection of
// the library) and the capabilities it exposes. No side effects, so both the stdio entry point and
// the HTTP /mcp endpoint use it.

export interface McpServerOptions {
  /** Prompts to serve. Default: the bundled library (or PROMPTS_DIR), all of it. */
  store?: PromptStore;
  /** MCP capabilities to expose. Default: tools only. */
  expose?: Capability[];
  /** Leave out add_prompt, update_prompt and delete_prompt. */
  readOnly?: boolean;
  /** The profiles the store was narrowed to, named in the usage instructions. */
  profiles?: string[];
  /**
   * Ask a database-backed store, for at most a second, whether other servers changed anything
   * before each request is answered. Default true; the HTTP server turns it off because it asks
   * once per request itself.
   */
  syncBeforeRead?: boolean;
}

export const RESOURCE_SCHEME = 'prompts://';

/** Report the installed package version rather than a hard-coded one that drifts. */
export function packageVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/**
 * "7 of the 49 library prompts (profile software-dev)" when the store serves part of its library,
 * otherwise undefined.
 */
export function selectionNote(store: PromptStore, profiles: string[] = []): string | undefined {
  const { totals } = store.catalog();
  const total = totals.prompts + totals.templates;
  const selected = totals.selectedPrompts + totals.selectedTemplates;
  if (selected >= total) return undefined;
  const named = profiles.length > 0 ? ` (profile ${profiles.join(', ')})` : '';
  return `${selected} of the ${total} library prompts${named}`;
}

/**
 * Moments a prompt can ask, in `metadata.triggers`, to be used at without the user asking for it.
 * Other words are passed on to the model as written.
 */
export const TRIGGER_MOMENTS: Record<string, string> = {
  'pre-compact': 'the context window is nearly full, or before compacting the conversation',
  'pull-request': 'before opening or updating a pull request',
  handoff: 'before handing work to another agent, a subagent or a later session',
  milestone: 'after finishing a milestone, or when asked to look back and plan ahead',
  'session-start': 'at the start of a session on a project you have not seen yet',
  stuck: 'after the same approach has failed twice',
};

/** A served prompt that asks to be used at certain moments (its `metadata.triggers`). */
export interface TriggerHint {
  id: string;
  isTemplate: boolean;
  moments: string[];
  /** The template variable to set to the moment's name (`metadata.triggerArgument`). */
  argument?: string;
}

/** Most prompts named in the trigger hints; the hints are in the model's context all the time. */
const MAX_TRIGGER_HINTS = 5;

/** The prompts of a store that declare metadata.triggers, in id order. Malformed entries are ignored. */
export function triggerHints(store: PromptStore): TriggerHint[] {
  const hints: TriggerHint[] = [];
  for (const prompt of store.all()) {
    const metadata = prompt.metadata as Record<string, unknown> | undefined;
    const triggers = metadata?.triggers;
    if (!Array.isArray(triggers)) continue;
    const moments = triggers.filter((moment): moment is string => typeof moment === 'string' && moment.trim() !== '').map(moment => moment.trim());
    if (moments.length === 0) continue;
    const argument = typeof metadata?.triggerArgument === 'string' && prompt.isTemplate ? metadata.triggerArgument : undefined;
    hints.push({ id: prompt.id, isTemplate: prompt.isTemplate === true, moments, ...(argument ? { argument } : {}) });
  }
  return hints.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, MAX_TRIGGER_HINTS);
}

function triggerLines(hints: TriggerHint[], expose: Capability[]): string[] {
  if (hints.length === 0) return [];
  const lines = ['', 'Use these without being asked, at the moments named:'];
  for (const hint of hints) {
    const moments = hint.moments.map(moment => {
      const said = TRIGGER_MOMENTS[moment];
      return said ? `${said} (${moment})` : moment;
    }).join('; ');
    const setArgument = hint.argument ? ` with ${hint.argument} set to the word in brackets` : '';
    let how: string;
    if (expose.includes('tools')) how = hint.isTemplate ? `apply_template ${hint.id}${setArgument}` : `get_prompt ${hint.id}`;
    else if (expose.includes('prompts')) how = `the MCP prompt ${hint.id}${setArgument}`;
    else how = `${RESOURCE_SCHEME}${hint.id}`;
    lines.push(`- ${how}, then follow its text: ${moments}.`);
  }
  return lines;
}

/**
 * Usage notes that MCP clients put in the model's context, so it knows how to use what this
 * install exposes without a separate skill.
 */
export function buildInstructions(options: {
  expose: Capability[];
  readOnly: boolean;
  selectionNote?: string;
  /** Where changes are saved: 'file' (a state directory) and 'postgres' survive a restart. */
  storage?: 'memory' | 'file' | 'postgres';
  /** Served prompts that ask to be used at certain moments. */
  triggers?: TriggerHint[];
}): string {
  const tools = options.expose.includes('tools');
  const prompts = options.expose.includes('prompts');
  const resources = options.expose.includes('resources');
  const lines: string[] = [];

  if (tools && !prompts && !resources) {
    lines.push('Prompt library. This server exposes tools only (no MCP prompts capability), so prompts are not slash commands.');
  } else {
    lines.push(`Prompt library. This server exposes MCP ${options.expose.join(', ')}.`);
  }
  if (prompts) {
    lines.push('Each prompt is also an MCP prompt named by its id (a slash command in clients that support them). A template\'s arguments are its variables; getting the prompt fills them in, and any left out stay as literal {{name}}.');
  }
  if (resources) {
    lines.push(`Each prompt is also a resource at ${RESOURCE_SCHEME}<id> holding its raw content, for attaching as context.`);
  }
  if (options.selectionNote) {
    lines.push(`This install serves ${options.selectionNote}; prompts outside that selection are not available here.`);
  }
  if (tools) {
    lines.push(
      '',
      'Finding and using a prompt. Lists are capped (default 20 summaries a page, at most 50), so work from categories down:',
      '1. list_categories shows the categories this server serves and how many prompts each holds.',
      '2. list_prompts with `category` (add `tags`, `search` or `isTemplate` to narrow it). Tags match any of the ones given, so a broad tag also returns unrelated prompts. When has_more is true, call it again with offset set to next_offset.',
      '3. get_prompt with the id. The result is JSON; its `variables` array names every value the template needs.',
      '4. apply_template with the id and a value for every variable. A variable you leave out stays as a literal {{name}}, except one that only decides an {{#if}} block, which may be left out.',
      '5. apply_template names the variables it could not fill (`missing`); use the text only when that list is empty.',
    );
  }
  lines.push(...triggerLines(options.triggers ?? [], options.expose));
  if (options.readOnly) {
    lines.push('', 'Read-only: this install has no add_prompt, update_prompt or delete_prompt.');
  } else if (tools) {
    const saved = options.storage === 'postgres' ? 'database' : options.storage === 'file' ? 'state directory' : undefined;
    lines.push('', saved
      ? `Persistence: add_prompt, update_prompt and delete_prompt are saved to this server's ${saved} and survive a restart. Give add_prompt an \`id\` to choose a stable one; otherwise it assigns a random id.`
      : 'Persistence: add_prompt, update_prompt and delete_prompt change memory only and are lost when the server restarts. Give add_prompt an `id` to choose a stable one; otherwise it assigns a random id. A prompt that must last is a JSON file under data/prompts/ with a stable id, added by pull request.');
  }
  return lines.join('\n');
}

function variableNames(prompt: StoredPrompt): Array<{ name: string; description?: string }> {
  return (prompt.variables ?? []).map(variable =>
    typeof variable === 'string' ? { name: variable } : { name: variable.name, description: variable.description }
  );
}

/** The code the MCP specification gives a resources/read for a resource that does not exist. */
export const RESOURCE_NOT_FOUND = -32002;

/**
 * A JSON-RPC error for a prompts/get or resources/read request. The SDK sends an error's code and
 * message as they are; its own McpError puts "MCP error <code>:" in the message, which the client
 * then adds a second time.
 */
function rpcError(code: number, message: string): Error {
  return Object.assign(new Error(message), { code });
}

function getOrRpcError(store: PromptStore, id: string, code: number): StoredPrompt {
  try {
    return store.get(id);
  } catch (error) {
    if (error instanceof PromptNotFoundError) throw rpcError(code, error.message);
    throw error;
  }
}

export async function createMcpServer(options: McpServerOptions = {}): Promise<McpServer> {
  const expose = options.expose ?? ['tools'];
  const readOnly = options.readOnly ?? false;
  let store = options.store;
  let closeStore: (() => Promise<void>) | undefined;
  if (!store) {
    const opened = await openConfiguredStore(resolveOptions([], process.env).options);
    store = opened.store;
    closeStore = opened.close;
  }
  const prompts: PromptStore = store;

  const server = new McpServer(
    { name: 'mcp-prompts', version: packageVersion() },
    {
      instructions: buildInstructions({
        expose,
        readOnly,
        selectionNote: selectionNote(prompts, options.profiles),
        storage: prompts.storage,
        triggers: triggerHints(prompts),
      }),
    }
  );

  // A store opened here (and its database connections) ends with the server.
  if (closeStore) {
    const close = closeStore;
    server.server.onclose = () => { void close(); };
  }

  // Clients that list prompts or resources hear about changes made through the tools.
  const notifyListChanged = () => {
    if (!server.isConnected()) return;
    if (expose.includes('prompts')) server.server.sendPromptListChanged().catch(() => undefined);
    if (expose.includes('resources')) server.server.sendResourceListChanged().catch(() => undefined);
  };

  // Reads are served from memory, and a database-backed store only checks for other servers'
  // changes in the background: the first read after a quiet time would show old content.
  const syncFirst = options.syncBeforeRead ?? true;
  const fresh = async () => {
    if (syncFirst && prompts.backendKind === 'postgres') await waitAtMost(prompts.sync(), SYNC_WAIT_MS);
  };

  if (expose.includes('tools')) registerTools(server, prompts, readOnly, notifyListChanged, fresh);
  if (expose.includes('prompts')) registerPrompts(server, prompts, fresh);
  if (expose.includes('resources')) registerResources(server, prompts, fresh);

  return server;
}

// What the tools return as structuredContent. Clients check results against these, so they
// describe exactly what the handlers produce; the prompt schema is loose because library files
// carry keys of their own (lang, status, agentConfig).
const VersionSchema = z.union([z.number(), z.string()]);
const SummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  tags: z.array(z.string()),
  isTemplate: z.boolean(),
  category: z.string().optional(),
  createdAt: z.string(),
  version: VersionSchema,
  language: z.string().optional(),
});
const PageSchema = z.object({
  total: z.number().int().describe('Prompts matching the filter'),
  count: z.number().int().describe('Prompts in this page'),
  offset: z.number().int(),
  limit: z.number().int(),
  has_more: z.boolean(),
  next_offset: z.number().int().optional().describe('Offset of the next page; present when has_more is true'),
  prompts: z.array(SummarySchema),
});
const PromptOutputSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  content: z.string(),
  isTemplate: z.boolean(),
  tags: z.array(z.string()),
  category: z.string().optional(),
  variables: z.array(z.union([z.string(), z.looseObject({ name: z.string() })])).optional(),
  metadata: z.record(z.string(), z.any()).optional(),
  version: VersionSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
const ChangeSchema = z.object({
  id: z.string(),
  name: z.string(),
  version: VersionSchema,
  persisted: z.boolean().describe('True when the change was saved (to the state directory or the database), false when it is in memory only'),
});
const RenderSchema = z.object({
  id: z.string(),
  version: z.union([z.string(), z.number()]).optional().describe('The version of the template that was filled'),
  text: z.string().describe('The template with the given values filled in'),
  missing: z.array(z.string()).describe('Placeholders left in the text because no value was given'),
  unused: z.array(z.string()).describe('Values given that the template does not use'),
  warnings: z.array(z.string()).optional().describe('Block tags or partials that could not be used and were left in the text as written'),
});
const CategoriesSchema = z.object({
  categories: z.array(z.object({ category: z.string(), count: z.number(), templates: z.number() })),
});

const StatsSchema = z.object({
  total: z.number().int(),
  templates: z.number().int(),
  regular: z.number().int(),
  tags: z.array(z.string()),
  categories: z.array(z.string()),
  storage: z.enum(['memory', 'file', 'postgres']),
  sources: z.object({
    bundled: z.number().int(),
    catalog: z.number().int(),
    user: z.number().int(),
    session: z.number().int(),
  }),
});

const ListPromptsInput = z.strictObject({
  tags: z.array(z.string()).optional().describe('Return prompts carrying any of these tags'),
  search: z.string().optional().describe('Text to look for in the name, description or content (case-insensitive)'),
  category: z.string().optional().describe('Return prompts of this category, e.g. "embedded" (list_categories shows them with sizes)'),
  isTemplate: z.boolean().optional().describe('true for templates only, false for plain prompts only'),
  limit: z.number().int().min(1).max(50).default(20).describe('Most prompts to return (1-50, default 20)'),
  offset: z.number().int().min(0).default(0).describe('Prompts to skip; use next_offset from the previous page'),
});
const IdInput = z.strictObject({ id: z.string().min(1).describe('Prompt ID, as returned by list_prompts') });
const AddPromptInput = z.strictObject(CreatePromptParams.shape);
const UpdatePromptInput = z.strictObject({
  id: z.string().min(1).describe('Prompt ID'),
  updates: z.strictObject(UpdatePromptParams.shape).describe('The fields to change; fields left out keep their value'),
});
const ApplyTemplateInput = z.strictObject({
  id: z.string().min(1).describe('ID of a template prompt'),
  variables: z.record(z.string(), z.any()).default({}).describe('Values for the template variables, by name, e.g. {"module": "app"}'),
});
const NoInput = z.strictObject({});

const READ_ONLY: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

interface ToolConfig {
  title: string;
  description: string;
  inputSchema: z.ZodType;
  outputSchema: z.ZodType;
  annotations: ToolAnnotations;
}

function text(value: string): CallToolResult['content'][number] {
  return { type: 'text', text: value };
}

/** A tool result: text for the model to read, and the same facts as structured content. */
function result(content: CallToolResult['content'], structured: object): CallToolResult {
  return { content, structuredContent: structured as Record<string, unknown> };
}

/** What went wrong, said so the caller can fix it; internals stay in the log. */
function describeFailure(action: string, error: unknown): string {
  if (error instanceof PromptNotFoundError) return `${error.message}. Call list_prompts to see the ids this server serves.`;
  // Someone else changed the prompt; the store has read their version, so asking again works.
  if (error instanceof PromptStaleError) return error.message;
  if (error instanceof PromptConflictError) return `${error.message}. Choose another id, or change the existing prompt with update_prompt.`;
  if (error instanceof PromptUsageError || error instanceof PromptStorageError) return error.message;
  if (error instanceof ZodError) {
    return `Invalid arguments: ${error.issues.map(issue => `${issue.path.join('.') || 'arguments'}: ${issue.message}`).join('; ')}`;
  }
  logger.error({ err: error }, `Unexpected error while ${action}`);
  return `Internal error while ${action}; the server log has the details.`;
}

function registerTools(server: McpServer, store: PromptStore, readOnly: boolean, changed: () => void, fresh: () => Promise<void>): void {
  // The SDK's generic registerTool overloads make tsc give up on these schemas (TS2589, type
  // instantiation too deep). The SDK still validates arguments against inputSchema before a
  // handler runs and results against outputSchema after, so the handlers take the parsed type.
  const register = server.registerTool.bind(server) as unknown as (
    name: string,
    config: ToolConfig,
    handler: (args: never) => CallToolResult | Promise<CallToolResult>
  ) => unknown;

  const tool = <Schema extends z.ZodType>(
    name: string,
    config: Omit<ToolConfig, 'inputSchema'> & { inputSchema: Schema },
    action: string,
    run: (args: z.output<Schema>) => CallToolResult | Promise<CallToolResult>
  ) => {
    register(name, config, (async (args: z.output<Schema>) => {
      try {
        // Reads see what other servers saved; a change decides against the store's own view, so a
        // stale one is reported as such.
        if (config.annotations.readOnlyHint) await fresh();
        return await run(args);
      } catch (error) {
        return { isError: true, content: [text(describeFailure(action, error))] };
      }
    }) as (args: never) => Promise<CallToolResult>);
  };

  const persisted = () => store.storage !== 'memory';
  const storageNote = () => store.storage === 'postgres'
    ? 'Saved to the database; it survives a restart.'
    : persisted()
      ? 'Saved to the state directory; it survives a restart.'
      : 'Kept in memory only; it is lost when the server restarts.';
  const change = (prompt: StoredPrompt) => ({ id: prompt.id, name: prompt.name, version: prompt.version, persisted: persisted() });

  tool('list_prompts', {
    title: 'List prompts',
    description:
      'List the prompts this server serves, as summaries (id, name, description, tags, isTemplate, category, version, language). ' +
      'Filter with tags (any match), category, isTemplate and search (name, description and content). ' +
      'Returns up to `limit` prompts starting at `offset`; when has_more is true, call again with offset = next_offset. ' +
      'Use get_prompt for the content of one prompt.',
    inputSchema: ListPromptsInput,
    outputSchema: PageSchema,
    annotations: READ_ONLY,
  }, 'listing prompts', ({ limit, offset, ...filter }) => {
    const page = store.page(filter, { limit, offset });
    const range = page.count === 0
      ? (page.total > 0 ? `, none at offset ${page.offset}` : '')
      : page.count < page.total ? `, showing ${page.offset + 1}-${page.offset + page.count}` : '';
    const lines = page.prompts.map(p => {
      const details = [
        ...(p.isTemplate ? ['(template)'] : []),
        ...(p.language ? [`(language ${p.language})`] : []),
      ];
      return `- **${p.name}** (${p.id}): ${p.description} [${p.tags.join(', ')}]${details.length ? ` ${details.join(' ')}` : ''}`;
    });
    const more = page.has_more ? `\n\nMore: call list_prompts again with offset=${page.next_offset}.` : '';
    return result([text(`Found ${page.total} prompts${range}:\n\n${lines.join('\n')}${more}`)], page);
  });

  tool('get_prompt', {
    title: 'Get a prompt',
    description:
      'Get one prompt by id, as JSON: its content, description, tags, and for a template the `variables` it needs. ' +
      'Fails with an error naming the id when no such prompt is served.',
    inputSchema: IdInput,
    outputSchema: PromptOutputSchema,
    annotations: READ_ONLY,
  }, 'getting the prompt', ({ id }) => {
    const prompt = store.get(id);
    return result([text(JSON.stringify(prompt, null, 2))], prompt);
  });

  tool('apply_template', {
    title: 'Fill a template',
    description:
      'Fill a template prompt\'s {{variables}} and return the resulting text. Only prompts with isTemplate true can be applied. ' +
      'A placeholder with no value stays in the text as written and is named in `missing`; a value the template does not use is named in `unused`. ' +
      '{{name^}} inserts the value with its first letter upper-cased. Templates may also hold blocks: {{#if name}} or {{#if name == "value"}} with ' +
      '{{else if …}} and {{else}}, {{#unless name}}, {{#each list}} (a list, a JSON array string or one item per line) and {{> other-id}}; ' +
      'a variable read only by a condition may be left out.',
    inputSchema: ApplyTemplateInput,
    outputSchema: RenderSchema,
    annotations: READ_ONLY,
  }, 'applying the template', ({ id, variables }) => {
    const rendered = store.render(id, variables);
    const notes: string[] = [];
    if (rendered.missing.length > 0) {
      const shown = rendered.missing.slice(0, 10).map(name => `{{${name}}}`).join(', ');
      const rest = rendered.missing.length > 10 ? ` and ${rendered.missing.length - 10} more` : '';
      notes.push(`Not filled: ${shown}${rest}. Call apply_template again with a value for each; get_prompt lists the template's variables.`);
    }
    if (rendered.unused.length > 0) {
      notes.push(`Not used by this template: ${rendered.unused.join(', ')} (check the spelling against get_prompt's variables).`);
    }
    if (rendered.warnings) notes.push(`Left as text: ${rendered.warnings.join('; ')}.`);
    // The filled text stays a block of its own so it can be used as it is.
    return result(
      [text(rendered.text), ...(notes.length > 0 ? [text(`[mcp-prompts] ${notes.join(' ')}`)] : [])],
      { id, version: store.get(id).version, ...rendered }
    );
  });

  tool('list_categories', {
    title: 'List categories',
    description:
      'List the prompt categories this server serves with the number of prompts and templates in each. ' +
      'Start here, then call list_prompts with a category to see only that part of the library.',
    inputSchema: NoInput,
    outputSchema: CategoriesSchema,
    annotations: READ_ONLY,
  }, 'listing categories', () => {
    const categories = store.categories();
    const lines = categories.map(c => `- ${c.category}: ${c.count} (${c.templates} templates)`);
    return result([text(lines.length ? lines.join('\n') : 'No categories.')], { categories });
  });

  tool('get_stats', {
    title: 'Library statistics',
    description: 'Counts of prompts and templates, the tags and categories in use, and where changes are saved (`storage`: memory, file or postgres).',
    inputSchema: NoInput,
    outputSchema: StatsSchema,
    annotations: READ_ONLY,
  }, 'getting the statistics', () => {
    const stats = store.stats();
    return result([text(JSON.stringify(stats, null, 2))], stats);
  });

  if (readOnly) return;

  tool('add_prompt', {
    title: 'Add a prompt',
    description:
      'Add a new prompt. Set isTemplate and variables to make it a template that apply_template can fill. ' +
      'Give `id` to choose a stable id (it fails if the id is taken); otherwise a random one is assigned. ' +
      'The result says whether the prompt was saved to disk or is kept in memory only.',
    inputSchema: AddPromptInput,
    outputSchema: ChangeSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, 'adding the prompt', async params => {
    const prompt = await store.add(params);
    changed();
    return result([text(`Prompt "${prompt.name}" added successfully with ID: ${prompt.id}\n${storageNote()}`)], change(prompt));
  });

  tool('update_prompt', {
    title: 'Update a prompt',
    description:
      'Change fields of an existing prompt; fields left out of `updates` keep their value, and the version goes up. ' +
      'Replaces the previous values, which are not kept.',
    inputSchema: UpdatePromptInput,
    outputSchema: ChangeSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, 'updating the prompt', async ({ id, updates }) => {
    const prompt = await store.update(id, updates);
    changed();
    return result([text(`Prompt "${prompt.name}" updated successfully (version ${prompt.version})\n${storageNote()}`)], change(prompt));
  });

  tool('delete_prompt', {
    title: 'Delete a prompt',
    description: 'Delete a prompt by its id. This cannot be undone through the tools.',
    inputSchema: IdInput,
    outputSchema: ChangeSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, 'deleting the prompt', async ({ id }) => {
    const prompt = await store.delete(id);
    changed();
    const note = persisted()
      ? 'The deletion is saved; it stays deleted after a restart.'
      : 'Deleted from memory only; a prompt from the library comes back when the server restarts.';
    return result([text(`Prompt "${prompt.name}" deleted successfully\n${note}`)], change(prompt));
  });
}

// Prompts and resources are served by handlers that read the store on every request, so prompts
// added or removed through the tools show up without re-registering anything.

/** Most entries prompts/list and resources/list return at once; the cursor leads to the rest. */
const LIST_PAGE_SIZE = 50;

const encodeCursor = (offset: number) => Buffer.from(JSON.stringify({ offset })).toString('base64url');

function decodeCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  try {
    const { offset } = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { offset?: unknown };
    if (typeof offset === 'number' && Number.isInteger(offset) && offset >= 0) return offset;
  } catch {
    // fall through to the error below
  }
  throw rpcError(ErrorCode.InvalidParams, 'Invalid cursor: use the nextCursor of a previous list result');
}

/** One page of the store's prompts for a list request, and the cursor of the next page if there is one. */
function listPage(store: PromptStore, cursor: string | undefined): { items: StoredPrompt[]; nextCursor?: string } {
  const offset = decodeCursor(cursor);
  const all = store.all();
  const items = all.slice(offset, offset + LIST_PAGE_SIZE);
  return offset + items.length < all.length ? { items, nextCursor: encodeCursor(offset + items.length) } : { items };
}

const listedDescription = (prompt: StoredPrompt) =>
  prompt.description ? { description: shorten(prompt.description, MAX_SUMMARY_DESCRIPTION) } : {};

function registerPrompts(server: McpServer, store: PromptStore, fresh: () => Promise<void>): void {
  server.server.registerCapabilities({ prompts: { listChanged: true } });

  server.server.setRequestHandler(ListPromptsRequestSchema, async request => {
    await fresh();
    const { items, nextCursor } = listPage(store, request.params?.cursor);
    return {
      prompts: items.map(prompt => ({
        name: prompt.id,
        title: prompt.name,
        ...listedDescription(prompt),
        ...(prompt.isTemplate
          ? { arguments: variableNames(prompt).map(variable => ({ ...variable, required: false })) }
          : {}),
      })),
      ...(nextCursor ? { nextCursor } : {}),
    };
  });

  server.server.setRequestHandler(GetPromptRequestSchema, async request => {
    await fresh();
    const prompt = getOrRpcError(store, request.params.name, ErrorCode.InvalidParams);
    const text = prompt.isTemplate ? store.applyTemplate(prompt.id, request.params.arguments ?? {}) : prompt.content;
    return {
      ...(prompt.description ? { description: prompt.description } : {}),
      messages: [{ role: 'user' as const, content: { type: 'text' as const, text } }],
    };
  });
}

function registerResources(server: McpServer, store: PromptStore, fresh: () => Promise<void>): void {
  server.server.registerCapabilities({ resources: { listChanged: true } });

  const uriOf = (id: string) => `${RESOURCE_SCHEME}${encodeURIComponent(id)}`;

  server.server.setRequestHandler(ListResourcesRequestSchema, async request => {
    await fresh();
    const { items, nextCursor } = listPage(store, request.params?.cursor);
    return {
      resources: items.map(prompt => ({
        uri: uriOf(prompt.id),
        name: prompt.id,
        title: prompt.name,
        ...listedDescription(prompt),
        mimeType: 'text/plain',
      })),
      ...(nextCursor ? { nextCursor } : {}),
    };
  });

  server.server.setRequestHandler(ListResourceTemplatesRequestSchema, () => ({
    resourceTemplates: [{
      uriTemplate: `${RESOURCE_SCHEME}{id}`,
      name: 'prompt',
      title: 'Prompt by id',
      description: 'The raw content of the prompt with this id',
      mimeType: 'text/plain',
    }],
  }));

  server.server.setRequestHandler(ReadResourceRequestSchema, async request => {
    await fresh();
    const { uri } = request.params;
    if (!uri.startsWith(RESOURCE_SCHEME)) {
      throw rpcError(ErrorCode.InvalidParams, `Unknown resource ${uri}: expected ${RESOURCE_SCHEME}<id>`);
    }
    let id: string;
    try {
      id = decodeURIComponent(uri.slice(RESOURCE_SCHEME.length));
    } catch {
      // A stray % is the caller's mistake; it used to be reported as an internal error.
      throw rpcError(ErrorCode.InvalidParams, `Malformed resource URI ${uri}: the id after ${RESOURCE_SCHEME} is not valid percent-encoding`);
    }
    const prompt = getOrRpcError(store, id, RESOURCE_NOT_FOUND);
    return { contents: [{ uri, mimeType: 'text/plain', text: prompt.content }] };
  });
}
