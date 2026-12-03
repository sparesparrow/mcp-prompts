#!/usr/bin/env node

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { logger } from './utils.js';
import { createMcpServer, packageVersion, type McpServerOptions } from './mcp-prompts-server.js';
import { formatCatalog, formatInstallSnippets, formatProfiles, type ProfileListing } from './install-commands.js';
import { HELP_TEXT, OptionsError, openConfiguredStore, openStore, resolveOptions, type CommandLine } from './server-options.js';
import { PromptNotFoundError, PromptStorageError, PromptUsageError, type PromptStore } from './prompt-store.js';
import * as fs from 'fs';
import { exportSkills } from './skills.js';

// The `mcp-prompts` binary: serves MCP over stdio, or with `catalog` / `config` shows what an install
// can serve and how to install exactly that, with `export` writes it as Agent Skills, and with
// `render` prints one prompt or filled template. Options come from flags, environment variables and
// a config file (see server-options.ts).

export { createMcpServer, type McpServerOptions } from './mcp-prompts-server.js';
export { renderTemplate, createTemplateHelperRegistry, TemplateHelperRegistry } from './template.js';
export type { TemplateHelper, RenderOptions, RenderedTemplate } from './template.js';

export async function startMcpServer(options: McpServerOptions = {}) {
  const server = await createMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  logger.info('MCP Prompts server started on stdio transport');
  return server;
}

const COMMANDS = ['profiles', 'catalog', 'config', 'export', 'render'];

/**
 * mcp-prompts render: prints a plain prompt as it is, or a template filled with --vars and --var.
 * The text goes to stdout unchanged, so it can be redirected into a file; what is missing or was
 * left as text goes to stderr, and makes the exit code 1 so a script notices.
 */
function renderCommand(store: PromptStore, commandLine: CommandLine): number {
  const id = commandLine.target as string;
  let values: Record<string, unknown> = {};
  if (commandLine.varsFile !== undefined) {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(commandLine.varsFile, 'utf8'));
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('it is not a JSON object');
      values = parsed as Record<string, unknown>;
    } catch (error) {
      process.stderr.write(`mcp-prompts: cannot read --vars ${commandLine.varsFile}: ${error instanceof Error ? error.message : String(error)}\n`);
      return 2;
    }
  }
  values = { ...values, ...commandLine.vars };
  try {
    const prompt = store.get(id);
    if (!prompt.isTemplate) {
      process.stdout.write(commandLine.json ? `${JSON.stringify({ id, text: prompt.content, missing: [], unused: Object.keys(values) }, null, 2)}\n` : prompt.content);
      return 0;
    }
    const rendered = store.render(id, values);
    process.stdout.write(commandLine.json ? `${JSON.stringify({ id, ...rendered }, null, 2)}\n` : rendered.text);
    if (rendered.missing.length > 0) process.stderr.write(`warning: not filled: ${rendered.missing.map(name => `{{${name}}}`).join(', ')}\n`);
    if (rendered.unused.length > 0) process.stderr.write(`warning: not used by ${id}: ${rendered.unused.join(', ')}\n`);
    for (const warning of rendered.warnings ?? []) process.stderr.write(`warning: ${warning}\n`);
    return rendered.missing.length > 0 || rendered.warnings ? 1 : 0;
  } catch (error) {
    if (!(error instanceof PromptNotFoundError) && !(error instanceof PromptUsageError)) throw error;
    process.stderr.write(`mcp-prompts: ${error.message}${error instanceof PromptNotFoundError ? ' (mcp-prompts catalog lists the ids the options serve)' : ''}\n`);
    return 1;
  }
}

/**
 * Runs the command line. Resolves to an exit code for commands that finish, or undefined once the
 * stdio server is serving.
 */
export async function main(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd()
): Promise<number | undefined> {
  let resolved;
  try {
    resolved = resolveOptions(argv, env, cwd);
    const { command, json, name, url, mode } = resolved.commandLine;
    if (command !== undefined && !COMMANDS.includes(command)) {
      throw new OptionsError(`unknown command "${command}" (commands: ${COMMANDS.join(', ')})`);
    }
    if (mode !== undefined && mode !== 'mcp') {
      throw new OptionsError(mode === 'http'
        ? '--mode http is gone: mcp-prompts serves MCP over stdio; start the HTTP server with mcp-prompts-http'
        : `unknown --mode "${mode}" (mcp-prompts serves MCP over stdio; mcp-prompts-http serves HTTP)`);
    }
    if (json && command !== 'catalog' && command !== 'profiles' && command !== 'export' && command !== 'render') {
      throw new OptionsError('--json goes with the catalog, profiles, export and render commands');
    }
    if (command === 'render' && resolved.commandLine.target === undefined) {
      throw new OptionsError('render needs the id of a prompt, as in: mcp-prompts render checkpoint-review --var trigger=handoff');
    }
    if ((resolved.commandLine.vars !== undefined || resolved.commandLine.varsFile !== undefined) && command !== 'render') {
      throw new OptionsError('--var and --vars go with the render command');
    }
    if (command === 'export' && resolved.commandLine.skills === undefined) {
      throw new OptionsError('export needs --skills <dir>, the directory to write the skills to');
    }
    if (resolved.commandLine.skills !== undefined && command !== 'export') throw new OptionsError('--skills goes with the export command');
    if ((name !== undefined || url !== undefined) && command !== 'config') {
      throw new OptionsError('--name and --url go with the config command');
    }
  } catch (error) {
    if (!(error instanceof OptionsError)) throw error;
    process.stderr.write(`mcp-prompts: ${error.message}\nRun mcp-prompts --help to see the options.\n`);
    return 2;
  }

  const { options, commandLine } = resolved;
  if (commandLine.help) {
    process.stdout.write(HELP_TEXT);
    return 0;
  }
  if (commandLine.version) {
    process.stdout.write(`${packageVersion()}\n`);
    return 0;
  }

  let opened;
  try {
    // profiles, catalog and config only print. They read what a state directory holds but must
    // not create it: "mcp-prompts config --state-dir /var/lib/mcp-prompts" used to make that
    // directory, or fail without printing anything when it could not.
    opened = commandLine.command !== undefined
      ? openStore({ ...options, readOnly: true })
      : await openConfiguredStore(options);
  } catch (error) {
    if (error instanceof OptionsError) {
      // A profile the library does not have.
      process.stderr.write(`mcp-prompts: ${error.message}\nRun mcp-prompts profiles to see the profiles.\n`);
      return 2;
    }
    // The state directory cannot be written: say so in one line instead of a stack trace.
    if (!(error instanceof PromptStorageError)) throw error;
    process.stderr.write(`mcp-prompts: ${error.message}\n`);
    return 1;
  }
  const { base, store, warnings, close: closeStore } = opened;
  const allWarnings = [...resolved.warnings, ...warnings];

  if (commandLine.command !== undefined) {
    for (const warning of allWarnings) process.stderr.write(`warning: ${warning}\n`);
    if (commandLine.command === 'profiles') {
      // The library's own profiles, whatever this command line selects.
      const { library, totals } = base.catalog();
      const listing: ProfileListing = {
        library,
        total: { prompts: totals.prompts, templates: totals.templates },
        profiles: base.profiles(),
        unprofiled: base.unprofiled(),
      };
      for (const profile of listing.profiles) {
        for (const warning of profile.warnings) process.stderr.write(`warning: profile ${profile.name}: ${warning}\n`);
      }
      process.stdout.write(`${commandLine.json ? JSON.stringify(listing, null, 2) : formatProfiles(listing)}\n`);
    } else if (commandLine.command === 'catalog') {
      process.stdout.write(`${commandLine.json ? JSON.stringify(store.catalog(), null, 2) : formatCatalog(store.catalog())}\n`);
    } else if (commandLine.command === 'render') {
      return renderCommand(store, commandLine);
    } else if (commandLine.command === 'export') {
      const result = exportSkills(store.all(), commandLine.skills as string);
      for (const skipped of result.skipped) process.stderr.write(`warning: ${skipped.id} not exported: ${skipped.reason}\n`);
      process.stdout.write(commandLine.json
        ? `${JSON.stringify(result, null, 2)}\n`
        : `Wrote ${result.written.length} skills to ${result.dir}` +
          `${result.skipped.length > 0 ? ` (${result.skipped.length} skipped, see the warnings)` : ''}.\n`);
      // A skipped prompt is a conflict the user has to resolve, so a script running this notices.
      return result.skipped.length > 0 ? 1 : 0;
    } else {
      process.stdout.write(`${formatInstallSnippets(options, commandLine.name, commandLine.url)}\n`);
    }
    return 0;
  }

  // stdout carries JSON-RPC from here on; warnings go to the log on stderr.
  for (const warning of allWarnings) logger.warn(warning);
  const server = await startMcpServer({ store, expose: options.expose, readOnly: options.readOnly, profiles: options.profiles });
  // The database connections of a postgres install end with the server.
  server.server.onclose = () => { void closeStore(); };
  // As PID 1 in a container node ignores SIGTERM unless something handles it, and `docker stop`
  // would wait out its timeout and kill the process.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      server.close().then(closeStore).then(() => process.exit(0), () => process.exit(1));
    });
  }
  return undefined;
}

// Start only when run as a program (the npm binary, node dist/..., Docker), not when imported.
if (require.main === module) {
  main().then(
    code => {
      // exitCode rather than exit(), so output piped to another program is flushed first.
      if (code !== undefined) process.exitCode = code;
    },
    error => {
      console.error('Failed to start MCP server:', error);
      process.exit(1);
    }
  );
}
