---
name: checkpoint
description: Run a checkpoint review with the mcp-prompts checkpoint-review template - what was achieved, the current state, what is next, other directions, helpful skills and MCP servers, cost, deployability and prompt upkeep. Use before /compact or when the context is nearly full, before opening or updating a pull request, before handing work to another agent, subagent or session, after a milestone, or when the user asks to look back and plan ahead.
argument-hint: "[pre-compact | pull-request | handoff | milestone]"
---

# Checkpoint review

The tools below belong to the mcp-prompts plugin's `prompts` server. Run one review per moment, not
one per message.

1. **Choose the moment.** Use `$ARGUMENTS` if it names one. Otherwise: `pull-request` when you are about
   to open or update a pull request, `handoff` when the work goes to another agent, a subagent or a later
   session, `pre-compact` when the context is nearly full, and `milestone` for everything else.
2. **Get the text.** Call `apply_template` with id `checkpoint-review`, `trigger` set to the moment and
   `project` set to the repository or feature name (for a handoff, `handoff_file` if the note should go to
   a file). If the server says there is no such prompt, its package predates the template: answer the ten
   points below from step 3 directly.
3. **Answer from evidence.** Look before you write: `git status`, `git log`, the open pull request and its
   checks, the test output, the task list. The ten points are: achieved (with evidence), current state,
   before us, two or three directions with a recommendation, helpful skills and MCP servers, optimization
   and cost, deployability for other users and paid use, prompts and templates to add or improve and how
   agents learn to use them, Claude Code features you checked (`claude --help`), and three to five next
   actions with how to tell each is done. Mark anything you did not check.
4. **Put it where the moment needs it.**
   - `pre-compact`: as your last message before compacting; keep exact paths, branches, pull request
     numbers and commands, and end with the next action.
   - `pull-request`: in the body as Claim, Proof, Not proven and Next; the rest in a comment only if new.
   - `handoff`: in the handoff file or the subagent's brief; the next action first.
   - `milestone`: show it, and offer to save it as an issue, a doc or a learning-cycle log.

The plugin's hooks already add a checkpoint to every compaction summary, so before an automatic
compaction you do not need to run this skill yourself.
