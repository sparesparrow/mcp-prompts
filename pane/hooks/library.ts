// The mcp-prompts library as its server loads it: which files are prompts, their groups,
// the profiles in profiles.json, and which prompts a profile serves. It follows
// src/prompt-store.ts (loadTree, checkPromptData, loadProfiles, matchesEntry,
// selectionFilter) and site/src/lib/library.ts, which is checked against the server.
// Pure functions: the hooks module reads the files and hands them in.

export type Selector = 'all' | string[];

export type Selection = {
  prompts: Selector;
  templates: Selector;
  exclude: string[];
};

export const SELECT_ALL: Selection = { prompts: 'all', templates: 'all', exclude: [] };

export type LibraryPrompt = {
  id: string;
  name: string;
  description?: string;
  isTemplate: boolean;
  tags: string[];
  /** Variable names of a template, in file order. */
  variables: string[];
  /** Directory relative to the library root, with / separators; '' at the root. */
  group: string;
  content: string;
};

export type Profile = {
  name: string;
  description: string;
  selection: Selection;
};

export type Library = {
  prompts: LibraryPrompt[];
  profiles: Profile[];
  /** Files the server would skip, with the reason. */
  skipped: { path: string; reason: string }[];
};

const NOT_PROMPTS = ['index.json', 'profiles.json'];

/** A .json file that is not index.json or profiles.json and has no hidden segment. */
export function isPromptPath(relativePath: string): boolean {
  const segments = relativePath.split('/');
  const name = segments[segments.length - 1] ?? '';
  return (
    name.endsWith('.json') &&
    !NOT_PROMPTS.includes(name) &&
    segments.every(segment => segment !== '' && !segment.startsWith('.'))
  );
}

export function groupOf(relativePath: string): string {
  return relativePath.split('/').slice(0, -1).join('/');
}

// The server walks each directory in name order (plain < comparison) and descends as it
// goes, which is comparing paths segment by segment.
export function compareLoadOrder(first: string, second: string): number {
  const left = first.split('/');
  const right = second.split('/');
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const a = left[i] ?? '';
    const b = right[i] ?? '';
    if (a !== b) return a < b ? -1 : 1;
  }
  return left.length - right.length;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const optional = (value: unknown, check: (v: unknown) => boolean) => value === undefined || check(value);
const isString = (v: unknown) => typeof v === 'string';
const isStringArray = (v: unknown) => Array.isArray(v) && v.every(isString);

/** The prompt in a file, or the reason the server would skip it (its PromptFileSchema). */
export function parsePromptFile(raw: unknown, relativePath: string): LibraryPrompt | { error: string } {
  if (!isRecord(raw)) return { error: 'not a JSON object' };
  if (typeof raw.id !== 'string' || raw.id.length === 0) return { error: 'id: expected a non-empty string' };
  if (typeof raw.name !== 'string' || raw.name.length === 0) return { error: 'name: expected a non-empty string' };
  if (typeof raw.content !== 'string') return { error: 'content: expected a string' };
  const checks: [string, boolean][] = [
    ['description', optional(raw.description, isString)],
    ['isTemplate', optional(raw.isTemplate, v => typeof v === 'boolean')],
    ['tags', optional(raw.tags, isStringArray)],
    ['category', optional(raw.category, isString)],
    [
      'variables',
      optional(raw.variables, v => Array.isArray(v) && v.every(item => isString(item) || (isRecord(item) && isString(item.name)))),
    ],
    ['metadata', optional(raw.metadata, isRecord)],
    ['version', optional(raw.version, v => typeof v === 'number' || typeof v === 'string')],
    ['createdAt', optional(raw.createdAt, isString)],
    ['updatedAt', optional(raw.updatedAt, isString)],
  ];
  const failed = checks.find(([, ok]) => !ok);
  if (failed) return { error: `${failed[0]}: unexpected type` };
  const variables = ((raw.variables as unknown[] | undefined) ?? []).map(item =>
    typeof item === 'string' ? item : String((item as { name: string }).name),
  );
  return {
    id: raw.id,
    name: raw.name,
    description: raw.description as string | undefined,
    isTemplate: (raw.isTemplate as boolean | undefined) ?? false,
    tags: (raw.tags as string[] | undefined) ?? [],
    variables,
    group: groupOf(relativePath),
    content: raw.content,
  };
}

/**
 * The library from its files (path relative to the library root, parsed JSON), loaded as
 * the server loads them: in load order, a later file with the same id replacing an
 * earlier one in place.
 */
export function buildPrompts(files: { path: string; data: unknown }[]): Pick<Library, 'prompts' | 'skipped'> {
  const byId = new Map<string, LibraryPrompt>();
  const skipped: Library['skipped'] = [];
  const ordered = files.filter(file => isPromptPath(file.path)).sort((a, b) => compareLoadOrder(a.path, b.path));
  for (const file of ordered) {
    const parsed = parsePromptFile(file.data, file.path);
    if ('error' in parsed) {
      skipped.push({ path: file.path, reason: parsed.error });
      continue;
    }
    byId.set(parsed.id, parsed);
  }
  return { prompts: Array.from(byId.values()), skipped };
}

const PROFILE_NAME = /^[a-z0-9][a-z0-9-]*$/;

function profileSelector(value: unknown): Selector | undefined {
  if (value === undefined || value === 'all') return 'all';
  if (value === 'none') return [];
  if (Array.isArray(value) && value.every(item => typeof item === 'string' && item.length > 0)) return value as string[];
  return undefined;
}

/** profiles.json as the server reads it: any invalid part and the whole file is ignored. */
export function parseProfiles(raw: unknown): Profile[] {
  if (!isRecord(raw) || !isRecord(raw.profiles)) return [];
  const profiles: Profile[] = [];
  for (const [name, value] of Object.entries(raw.profiles)) {
    if (!PROFILE_NAME.test(name) || !isRecord(value)) return [];
    if (Object.keys(value).some(key => !['description', 'prompts', 'templates', 'exclude'].includes(key))) return [];
    const prompts = profileSelector(value.prompts);
    const templates = profileSelector(value.templates);
    const exclude = value.exclude ?? [];
    if (
      prompts === undefined ||
      templates === undefined ||
      !optional(value.description, isString) ||
      !(Array.isArray(exclude) && exclude.every(item => typeof item === 'string' && item.length > 0))
    ) {
      return [];
    }
    profiles.push({
      name,
      description: (value.description as string | undefined) ?? '',
      selection: { prompts, templates, exclude: exclude as string[] },
    });
  }
  return profiles;
}

/** An entry (a group, an id or tag:<name>) matches a prompt; a group covers its subgroups. */
export function matchesEntry(entry: string, prompt: Pick<LibraryPrompt, 'id' | 'tags' | 'group'>): boolean {
  if (entry.startsWith('tag:')) return prompt.tags.includes(entry.slice('tag:'.length));
  return entry === prompt.id || entry === prompt.group || prompt.group.startsWith(`${entry}/`);
}

export function selects(selection: Selection, prompt: LibraryPrompt): boolean {
  if (selection.exclude.some(entry => matchesEntry(entry, prompt))) return false;
  const selector = prompt.isTemplate ? selection.templates : selection.prompts;
  return selector === 'all' || selector.some(entry => matchesEntry(entry, prompt));
}

/** The prompts a profile serves; the whole library for 'all' or a name the library lacks. */
export function servedBy(library: Pick<Library, 'prompts' | 'profiles'>, profileName: string): LibraryPrompt[] {
  const profile = library.profiles.find(one => one.name === profileName);
  return profile ? library.prompts.filter(prompt => selects(profile.selection, prompt)) : library.prompts;
}

/** Prompts whose id, name, description, group or a tag contains the query, case ignored. */
export function searchPrompts(prompts: LibraryPrompt[], query: string): LibraryPrompt[] {
  const text = query.trim().toLowerCase();
  if (!text) return prompts;
  return prompts.filter(prompt =>
    [prompt.id, prompt.name, prompt.description ?? '', prompt.group, ...prompt.tags].some(field =>
      field.toLowerCase().includes(text),
    ),
  );
}

/** The public read-only endpoint (AGENTS.md); clients use /mcp?profile=<name>. */
export const PUBLIC_ENDPOINT = 'https://mcp-prompts.vercel.app/mcp';

/** The Claude Code command that installs the stdio server for a profile ('all': whole library). */
export function installCommand(profileName: string): string {
  const profile = profileName === 'all' ? '' : ` --profile ${profileName}`;
  return `claude mcp add -s user mcp-prompts -- mcp-prompts${profile}`;
}

/** The Claude Code command that adds the public HTTP endpoint for a profile. */
export function urlCommand(profileName: string): string {
  const url = profileName === 'all' ? PUBLIC_ENDPOINT : `${PUBLIC_ENDPOINT}?profile=${profileName}`;
  // A URL with ? is quoted for the shell; a bare one needs nothing.
  return `claude mcp add -s user --transport http mcp-prompts ${url.includes('?') ? `'${url}'` : url}`;
}
