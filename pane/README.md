# Prompt library pane

A pane beside the Claude Code chat for browsing the [mcp-prompts](https://github.com/sparesparrow/mcp-prompts)
library. Pick a profile to see the prompts it serves, search by id, name, tag or group, and open a
prompt to read its description, variables and first lines. Copy buttons put a prompt's full text or
id on the clipboard, and copy the `claude mcp add` command that installs the chosen profile, either
the local `mcp-prompts` server or the public endpoint at https://mcp-prompts.vercel.app.

It is a Claude Code mod: one hooks module (`hooks/register.tsx`) that draws the pane, with no MCP
server of its own. The `mcp-prompts` plugin in `../plugin` is separate; install either or both.

## Install

At the prompt of a terminal session:

```
/plugin install prompt-library --marketplace sparesparrow/mcp-prompts
```

Answer `y` to add the marketplace, then pick a scope. From a shell:
`claude plugin install prompt-library --marketplace sparesparrow/mcp-prompts`. In the desktop app,
click + next to the prompt box, then Plugins, Add marketplace with `sparesparrow/mcp-prompts`, then
Add plugin.

## Where it finds the library

The pane opens when a session starts and reads `data/prompts` from the working directory, from an
`mcp-prompts` checkout inside it, or from `node_modules/@sparesparrow/mcp-prompts`. Anywhere else,
point it at a checkout or a `data/prompts` folder with `/prompt-library <path>`; for a global npm
install that is the folder `npm root -g` prints, followed by `/@sparesparrow/mcp-prompts`. Press
Reload after the library changes.

## How it stays right

`hooks/library.ts` applies the server's own loading and profile rules (`src/prompt-store.ts`): which
files are prompts, their groups, and what each profile in `profiles.json` serves. The repository's
test `src/pane-library.test.ts` fails when the pane would serve different prompts than the server for
any profile, so a change to those rules has to change both.

## Developing it

```bash
claude --plugin-dir pane            # run a session with the pane loaded from this folder
claude plugin validate pane         # what the engine would refuse
claude plugin test pane             # tests/prompt-library.test.tsx
```

When Claude Code loads the folder it writes `tsconfig.json` and `.claude-plugin/types/` for the editor
and `tsc -p pane`; neither is committed.
