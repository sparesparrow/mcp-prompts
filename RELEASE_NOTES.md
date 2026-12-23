# Release notes

## 4.6.0

### Server
- `apply_template` reports the version of the filled template in its structured result, as
  `version`, so a record of its use can be compared across versions. The HTTP
  `POST /v1/prompts/:id/apply` response carries `version` too.

### Prompt library pane
- A second Claude Code plugin in the same marketplace, `prompt-library`, adds a pane beside the chat
  for browsing the library by profile, with search and copy buttons for a prompt's text or an install
  command. It installs from the repository, not from npm. See [pane/README.md](pane/README.md).

### Upgrading
Nothing to change: tools, prompt ids, endpoints and install options are the same, and `version` is an
added field in both responses.

---
## 4.5.2

### Claude Code plugin: prompts that fit the work
- `list_prompts` shows only the prompts that fit the repository and the current request. The
  repository sets the allowed profiles; one small model call per typed prompt picks among them.
  `get_prompt` and `apply_template` refuse library prompts outside the allowed profiles. Your own
  prompts are never filtered. This is a relevance filter, not access control.
- It is on by default. The `matching` setting `off` turns it off and `profiles` sets the allowed
  profiles yourself. It needs a Claude Code version that loads plugin mods; where mods are off,
  nothing is filtered.

### Listing
- `server.json` and `mcpName` prepare the listing in the MCP Registry as
  `io.github.sparesparrow/mcp-prompts`.

### Library
- `sdlc-local-gate` compares test counts with the base and fetches explicit refspecs.

### Upgrading
Server tools, prompt ids, endpoints and install options are the same. Plugin users get the matching
above; set `matching` to `off` for the previous lists.

---
## 4.5.1

### Library
- Eight prompts say what to do instead of what to avoid, with the same meaning: `sdlc-slice-brief`
  (also loses the fixed model co-author line and the install, push and secrets prohibitions),
  `checkpoint-review` (milestone sources point to the indexes), `mia-subagent-pr-brief`,
  `android-browser-agent`, `android-automation-router`, `termux-api-commands`,
  `termux-proot-bridge` and `scenario-multi-ai-pr-review`. Prompt ids and variables are unchanged.
- `ai-self-improvement-orchestrator` and `claudepy-esp32-android-bridge-workflow` are rewritten as goal,
  facts and success criteria (2.0.0), without preset status claims or example code. Same ids and variables.

### Docs
- CLAUDE.md is 15 kB instead of 33 kB: status, roadmap, test logs and examples of tools that no longer
  exist are gone; commands, architecture, tools, storage, configuration and security are unchanged.

### Upgrading
Nothing to change. Ids, variables, endpoints and install options are the same, so clients that read
prompts from the Vercel URL or from a pinned install keep working; the Vercel deployment of `main`
already serves the new texts.

---
## 4.5.0

### Checkpoint reviews, and agents that know when to use them
- New template `checkpoint-review`: look back and plan ahead (achieved, state, what is next, other
  directions, helpful skills and MCP servers, cost, deployability and paid use, prompt upkeep,
  Claude Code features), with depth and output set by `trigger`: `pre-compact`, `pull-request`,
  `handoff` or `milestone`.
- Prompts can declare `metadata.triggers`. The server's MCP instructions then tell the model, in any
  MCP client, to use them unprompted at those moments.
- Claude Code plugin: a `checkpoint` skill, a PreCompact hook that makes every compaction summary end
  with a checkpoint, and a reminder after compaction (`MCP_PROMPTS_CHECKPOINT_HOOKS=off` turns the
  hooks off). The hook texts are generated from the library and checked by a test. They reach plugin
  users with the plugin's pin to 4.5.0, after this version is published.

### Templates
- Blocks: `{{#if name}}`, `{{#if name == "v"}}` / `!=` with `{{else if}}` and `{{else}}`, `{{#unless}}`,
  `{{#each list}}` (`this`, `this.field`, `@index`, `@number`, `@first`, `@last`) and `{{> id}}` partials
  (#12, #14, #15). Malformed blocks stay as text and are reported in a new `warnings` field.
- `mcp-prompts render <id> [--var name=value] [--vars file.json] [--json]` prints a prompt or a filled
  template, for scripts, hooks and generated files.
- `ai-self-improvement-orchestrator` no longer uses Jinja and fills completely.

### Library
- New group and profile `agent-workflow`: `checkpoint-review`, `agents-md`, `claude-md-shim`,
  `repo-consolidation`, `learning-cycle-report`, `pr-description`, `commit-message`,
  `code-review-checklist`, plus the `sdlc` templates (which had no profile).
- `software-dev`, `embedded-iot` and `learning-loop` serve `checkpoint-review` (and a few workflow
  templates); 105 prompts in all.

### Fixes
- Servers sharing a state directory no longer overwrite each other: changes are made under a lock
  file with a version check, as with Postgres. Before, four servers recording 100 deletions kept 31 to
  37 of them, and an update made from a stale read overwrote another server's change (#11).
- Exported Agent Skills explain template blocks.
- Docs: templates guide rewritten; CLAUDE.md lists eight tools and the right list limits.

### Upgrading
Nothing to change. A template whose text happened to contain `{{#if …}}`, `{{else}}` or `{{/each}}`
now treats them as blocks; before, they were reported as unfilled placeholders.

---

## 3.14.0 (archived notes)

## 🎉 New Release

**Date**: January 7, 2026
**Version**: 3.14.0
**Tag**: `v3.14.0`

## 📦 Published Platforms

- ✅ **npm**: `@sparesparrow/mcp-prompts@3.14.0`
- ✅ **GitHub Packages**: `@sparesparrow/mcp-prompts@3.14.0`
- ✅ **Cloudsmith**: `mcp-prompts@3.14.0`
- ✅ **Docker**: `ghcr.io/sparesparrow/mcp-prompts:3.14.0`

## 🆕 What's New

### 🚀 Major Architecture Improvements

#### Configurable Storage Backends (No AWS Dependency)
- **File Storage**: Local filesystem-based prompt storage
- **Memory Storage**: In-memory storage for testing/development
- **PostgreSQL Support**: Planned for future release
- **AWS Storage**: Optional, only when explicitly configured

#### Event Publishing Made Optional
- **Local Development**: No AWS services required
- **Configurable Event Bus**: Memory-based for local, SQS for cloud
- **Zero Breaking Changes**: Existing AWS deployments unaffected

#### New Storage Adapters
- `FilePromptRepository`: Persistent file-based storage
- `MemoryPromptRepository`: Volatile in-memory storage
- `MemoryEventBus`: Local event publishing (no AWS)
- `FileCatalogRepository`: Local catalog management

### 🔧 Technical Improvements

#### Build System Overhaul
- **CommonJS Migration**: Resolved ES module compatibility issues
- **Dynamic Imports**: AWS dependencies loaded only when needed
- **Improved Module Resolution**: Better Node.js compatibility

#### API Consistency Fixes
- **Tool Schema Alignment**: Fixed create_prompt parameter mapping
- **Error Handling**: Better validation and user feedback
- **MCP Compliance**: Enhanced protocol adherence

### 📊 Storage Type Comparison

| Feature | File Storage | Memory Storage | PostgreSQL | AWS |
|---------|-------------|----------------|------------|-----|
| **AWS Dependency** | ❌ None | ❌ None | ❌ None | ✅ Required |
| **Persistence** | ✅ File-based | ❌ Ephemeral | ✅ Database | ✅ S3/DynamoDB |
| **Performance** | ⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐ |
| **Setup Complexity** | ⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐ | ⭐ |

### 🔒 Security & Compatibility

- **No Breaking Changes**: Existing AWS deployments continue working
- **Backward Compatible**: All existing APIs maintained
- **Local Development**: No AWS credentials required
- **Production Ready**: All storage types tested and validated

### 🐛 Bug Fixes

- Fixed ES module compatibility issues
- Resolved create_prompt tool parameter validation
- Corrected event publishing for local storage types
- Improved error messages and validation

---

# Release Notes - v3.12.6

## 🎉 New Release

**Date**: January 1, 2026  
**Version**: 3.12.6  
**Tag**: `v3.12.6`

## 📦 Published Platforms

- ✅ **npm**: `@sparesparrow/mcp-prompts@3.12.6`
- ✅ **GitHub Packages**: `@sparesparrow/mcp-prompts@3.12.6`
- ✅ **Cloudsmith**: `mcp-prompts@3.12.6`
- ✅ **Docker**: `ghcr.io/sparesparrow/mcp-prompts:3.12.6`

## 🆕 What's New

### ESP32 Embedded Development Prompts
Added 6 atomic prompts for ESP32 development workflows:
- `esp32-network-ap-mode-configuration` - WiFi AP mode setup
- `esp32-platformio-serial-upload-debugging` - Build/upload troubleshooting
- `esp32-flatbuffers-schema-sync-workflow` - Schema regeneration
- `esp32-mcp-server-http-api-integration` - HTTP API setup
- `mcp-server-file-storage-index-sync` - Index synchronization
- `embedded-audio-fft-memory-constraints` - Memory optimization

### Meta-Workflow
- `embedded-esp32-full-bringup-workflow` - Complete ESP32 setup workflow combining all atomic prompts

### Self-Improving Learning Loop
- Validation script: `scripts/validate_learned_knowledge.sh`
- Index regeneration: `scripts/regenerate_index.py`
- Knowledge reusability map: `docs/knowledge-reusability-map.md`
- Implementation summary: `docs/self-improving-loop-implementation-summary.md`

### Publishing Infrastructure
- GitHub Packages publishing workflow
- Cloudsmith upload support
- Docker image publishing
- Comprehensive release workflow

## 📋 Installation

### npm
```bash
npm install @sparesparrow/mcp-prompts@3.12.6
```

### GitHub Packages
```bash
npm install @sparesparrow/mcp-prompts@3.12.6 --registry https://npm.pkg.github.com
```

### Docker
```bash
docker pull ghcr.io/sparesparrow/mcp-prompts:3.12.6
```

### Cloudsmith
```bash
cloudsmith download raw sparesparrow-conan/sparetools \
  --name "mcp-prompts" \
  --version "3.12.6"
```

## 🔗 Links

- **GitHub Release**: https://github.com/sparesparrow/mcp-prompts/releases/tag/v3.12.6
- **npm Package**: https://www.npmjs.com/package/@sparesparrow/mcp-prompts
- **GitHub Packages**: https://github.com/sparesparrow/mcp-prompts/packages
- **Cloudsmith**: https://cloudsmith.io/~sparesparrow-conan/repos/sparetools/packages/

## 📊 Statistics

- **Total Prompts**: 46
- **New Prompts**: 7 (6 atomic + 1 meta-workflow)
- **Categories**: ESP32, Embedded, MCP Development
- **Documentation**: 4 new documentation files

## 🚀 Next Steps

1. Monitor GitHub Actions workflows for publication status
2. Verify packages are available on all platforms
3. Test installation from each platform
4. Update dependent projects to use new version