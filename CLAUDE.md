# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## ccproject - Claude Code Metadata Sync Tool

ccproject is a TypeScript CLI tool that manages Claude Code metadata (slash commands, agent files) by syncing them from git repositories. It tracks installations in a `.ccusage` file and supports multiple repositories.

## Development Commands

```bash
# Install dependencies
npm install

# Build the project
npm run build

# Development mode (watch for changes)
npm run dev

# Run linter
npm run lint

# Run tests (configured but no tests written yet)
npm test

# Run the CLI after building
node dist/cli.js
# Or use npm start
npm start
```

## CLI Commands Overview

### Main Commands
- `init [repository-url]` - Initialize ccproject with a metadata repository
- `list [type]` (alias: `ls`) - List available/installed metadata items
- `add <type> <name>` (alias: `install`) - Add metadata item to project
- `remove <type> <name>` (alias: `rm`) - Remove metadata item from project
- `status` (alias: `st`) - Show installation status and check for updates
- `update [type] [name]` - Update installed items from repository

### Repository Commands (`repo`)
- `repo create <path>` - Create a new metadata repository structure
- `repo push <type> <name>` - Push changes back to repository (creates PR)
  - `--new <file>` - Push a new file
  - `--delete` - Delete item from repository
  - `-m <message>` - Commit message

### Configuration Commands (`config`)
- `config show` - Show current configuration
- `config set <key> <value>` - Set configuration value
  - Use `-g` flag for global configuration

## Architecture Overview

### Core Components

1. **CLI Layer** (`src/cli.ts`)
   - Commander.js-based CLI interface with subcommands
   - Improved command structure with aliases and consistent patterns
   - Interactive prompts using inquirer for better UX
   - Rich help text with examples and workflows

2. **Sync Manager** (`src/core/sync.ts`)
   - Central orchestrator for all sync operations
   - Handles git repository cloning and caching
   - Manages manifest loading (auto-generates if missing)
   - Implements install operations with hash verification
   - Supports push operations: new files, updates, and deletions

3. **Configuration System** (`src/core/config.ts`)
   - Two-tier configuration: project (`.ccproject.json`) and user (`~/.ccproject/config.json`)
   - Merged configuration resolution with project overriding user settings
   - Repository cache management in `~/.ccproject/cache/` by default

4. **Usage Tracker** (`src/core/tracker.ts`)
   - Manages `.ccusage` file for tracking installed items
   - Tracks: type, name, source repo, file hash, install path, modification status
   - Detects local modifications by comparing file hashes

5. **Git Integration** (`src/core/git.ts`)
   - Wrapper around simple-git library
   - Handles clone, pull, status, commit, and push operations
   - Repository validation and remote URL retrieval
   - Branch management for PR creation

### Data Flow

1. User runs command → CLI validates input
2. ConfigManager loads project + user configs
3. SyncManager initializes with config, clones/updates repo cache
4. Operations interact with UsageTracker to record changes
5. Files are copied to appropriate Claude Code locations:
   - Commands: `.claude/commands/`
   - Agents: `.claude/agents/`

### Key Design Decisions

- **Repository Caching**: Repos are cloned to a cache directory to avoid repeated clones
- **Hash-based Tracking**: SHA-256 hashes detect file modifications
- **Manifest Optional**: If no `manifest.json`, automatically scans repository structure
- **Type Safety**: Full TypeScript with strict mode enabled
- **Async Throughout**: All I/O operations use async/await
- **Consistent UX**: All item operations follow `<command> <type> <name>` pattern

### Metadata Repository Structure

Expected structure for metadata repositories:
```
├── commands/       # Slash commands (*.md with frontmatter)
├── agents/         # Agent files
└── manifest.json   # Optional explicit manifest
```

### Installation Tracking

The `.ccusage` file maintains installation state:
- Prevents duplicate installations (unless --force)
- Tracks source repository and commit hash
- Enables modification detection
- Supports clean uninstall
- Records installation timestamp

### Push Operations

The `repo push` command supports three modes:
1. **Update existing**: Push local modifications back to source
2. **Add new**: Push a new file to the repository (`--new`)
3. **Delete**: Remove an item from the repository (`--delete`)

All push operations create a new branch and provide PR creation instructions.