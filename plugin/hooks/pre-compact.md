<!-- Generated from data/prompts by `pnpm run sync:plugin` (src/plugin-hooks.ts); edit the template, not this file. -->
When you write the summary of this conversation, end it with a section headed "## Checkpoint",
written as the instructions below ask. Write the rest of the summary as you otherwise would.

# Checkpoint review

Moment: the context window is nearly full and the conversation is about to be compacted. Keep this short and about state. Do not read new documents or run long searches now: that fills the context faster. What you write here is what the next context starts from.

## The request

> let's look back on what we have achieved so far and what's before us, think about different further approach strategies or directions we might continue from here, and whether some skills or mcp servers could help us in further development and testing, what we should consider for optimalization and cost, how to make this piece of our work easily deployable on other systems for other users (heading towards monetization if possible - letting users wanting to pay for our product), and whether we should optimize or create new prompts and templates with mcp-prompts and to adjust agent's awareness of the prompts so that the agent knows how and when to properly use these prompts and templates combined with all the feature of latest claude code version installed (see `claude --help` and read the latest docs and guidelines on using it as well as certain anthropic published papers that are relevant)

## Answer in this order

1. **Achieved.** What is done and verified, with evidence: commits, pull requests, test and CI runs. Keep "done" apart from "claimed but not verified".
2. **Current state.** Branch, uncommitted changes, open pull requests and issues, failing checks, anything still running.
3. **Before us.** The remaining work in order, the blockers, and the decisions that belong to a human.
4. **Directions.** Two or three distinct ways to continue, each with its trade-off and what would make it the right choice. Recommend one.
5. **Skills and MCP servers.** Which installed skills, subagents, plugins or MCP servers would help to develop and test this, and what each would do; which are missing and worth building.
6. **Optimization and cost.** Context and tokens (prompt caching, a narrower mcp-prompts profile, subagents for reading, code instead of round-trips through tool results), model and effort per task, CI minutes, hosting.
7. **Deployable for other users.** What stops someone else installing this on their system (packaging, configuration, secrets, platforms, docs), and the shortest path to a one-command install. Towards paying users: what could be paid for (hosted service, support, premium prompt packs, team features) and what has to exist first (license, billing, usage limits, opt-in telemetry, terms).
8. **Prompts and templates.** Which mcp-prompts prompts and templates to add, merge or improve from this work, and how agents learn when to use them: `metadata.triggers`, the server's instructions, skill descriptions, AGENTS.md lines, hooks.
9. **Claude Code.** Which features of the installed version would help here. Check `claude --version` and `claude --help`, and name only what you checked.
10. **Next actions.** Three to five concrete steps, each with how to tell it is done.

## Before compaction
- One line per item where you can. Skip items 5 to 9 unless something changed in this session.
- Keep exact identifiers: paths, branch names, pull request and issue numbers, commands, ids. Summaries lose those first.
- End with the very next action, so work resumes without re-reading.
