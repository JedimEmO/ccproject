#!/usr/bin/env node

import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import inquirer from 'inquirer';
import path from 'path';
import { ConfigManager } from './core/config';
import { UsageTracker } from './core/tracker';
import { SyncManager } from './core/sync';
import { MetadataType } from './models/metadata';
import fs from 'fs-extra';

const program = new Command();

program
  .name('ccproject')
  .description('Claude Code project metadata tool')
  .version('0.1.0');

program
  .command('init')
  .description('Initialize ccproject in the current project')
  .option('-r, --repository <url>', 'Repository URL to use')
  .option('-b, --branch <branch>', 'Branch to use (default: main)')
  .action(async (options) => {
    try {
      const config = new ConfigManager();
      
      let repository = options.repository;
      if (!repository) {
        const { repo } = await inquirer.prompt([{
          type: 'input',
          name: 'repo',
          message: 'Enter repository URL:',
          validate: (input) => input.length > 0 || 'Repository URL is required'
        }]);
        repository = repo;
      }
      
      const spinner = ora('Initializing ccproject...').start();
      
      await config.saveProjectConfig({
        repository,
        branch: options.branch || 'main'
      });
      
      spinner.succeed(chalk.green('Initialized ccproject successfully!'));
      console.log(chalk.gray(`Configuration saved to .ccproject.json`));
    } catch (error) {
      console.error(chalk.red('Failed to initialize'));
      console.error(error);
      process.exit(1);
    }
  });

program
  .command('list [type]')
  .description('List available metadata (commands, agents)')
  .option('-r, --repository <name>', 'Use specific repository')
  .action(async (type) => {
    const spinner = ora('Loading metadata...').start();
    
    try {
      const config = new ConfigManager();
      await config.loadConfigs();
      
      const sync = new SyncManager(config);
      await sync.initialize();
      
      const items = await sync.listAvailable(type as MetadataType);
      
      spinner.stop();
      
      if (items.length === 0) {
        console.log(chalk.yellow('No items found'));
        return;
      }
      
      console.log(chalk.bold(`\nAvailable ${type || 'items'}:\n`));
      
      items.forEach(item => {
        console.log(`  ${chalk.cyan(item.name)} ${chalk.gray(`(${item.type})`)}${item.description ? chalk.gray(` - ${item.description}`) : ''}`);
      });
      
    } catch (error) {
      spinner.fail(chalk.red('Failed to list metadata'));
      console.error(error);
      process.exit(1);
    }
  });

program
  .command('install <type> <name>')
  .description('Install a specific item (command, agent)')
  .option('-f, --force', 'Force installation even if already exists')
  .action(async (type: string, name: string, options) => {
    const spinner = ora(`Installing ${type} "${name}"...`).start();
    
    try {
      const config = new ConfigManager();
      await config.loadConfigs();
      
      const sync = new SyncManager(config);
      await sync.initialize();
      
      const tracker = new UsageTracker();
      await tracker.load();
      
      const result = await sync.install(type as MetadataType, name, tracker, options.force);
      
      if (result) {
        spinner.succeed(chalk.green(`Successfully installed ${type} "${name}"`));
        console.log(chalk.gray(`Installed to: ${result.path}`));
      } else {
        spinner.fail(chalk.yellow(`${type} "${name}" is already installed`));
      }
    } catch (error) {
      spinner.fail(chalk.red(`Failed to install ${type} "${name}"`));
      console.error(error);
      process.exit(1);
    }
  });

program
  .command('remove <type> <name>')
  .description('Remove an installed item')
  .option('-k, --keep-file', 'Keep the file but remove from tracking')
  .action(async (type: string, name: string, options) => {
    const spinner = ora(`Removing ${type} "${name}"...`).start();
    
    try {
      const tracker = new UsageTracker();
      await tracker.load();
      
      const entry = tracker.getInstallation(type as MetadataType, name);
      if (!entry) {
        spinner.fail(chalk.yellow(`${type} "${name}" is not installed`));
        return;
      }
      
      if (!options.keepFile) {
        await fs.remove(entry.path);
      }
      
      await tracker.removeInstallation(type as MetadataType, name);
      
      spinner.succeed(chalk.green(`Successfully removed ${type} "${name}"`));
    } catch (error) {
      spinner.fail(chalk.red(`Failed to remove ${type} "${name}"`));
      console.error(error);
      process.exit(1);
    }
  });

program
  .command('status')
  .description('Show installation status and local changes')
  .action(async () => {
    const spinner = ora('Checking status...').start();
    
    try {
      const tracker = new UsageTracker();
      await tracker.load();
      
      const installations = tracker.getInstallations();
      const modified = await tracker.getModifiedInstallations();
      
      spinner.stop();
      
      console.log(chalk.bold('\nInstalled items:\n'));
      
      if (installations.length === 0) {
        console.log(chalk.gray('  No items installed'));
      } else {
        installations.forEach(item => {
          const isModified = modified.some(m => m.type === item.type && m.name === item.name);
          const status = isModified ? chalk.yellow(' [modified]') : '';
          console.log(`  ${chalk.cyan(item.name)} ${chalk.gray(`(${item.type})`)}${status}`);
        });
      }
      
      if (modified.length > 0) {
        console.log(chalk.bold('\nLocal modifications:\n'));
        modified.forEach(item => {
          console.log(`  ${chalk.yellow(item.name)} ${chalk.gray(`(${item.type})`)}`);
        });
      }
      
    } catch (error) {
      spinner.fail(chalk.red('Failed to check status'));
      console.error(error);
      process.exit(1);
    }
  });

program
  .command('push <type> <name>')
  .description('Push local changes upstream')
  .option('-m, --message <message>', 'Commit message')
  .option('-n, --new <file>', 'Push a new file (not yet installed)')
  .action(async (type: string, name: string, options) => {
    const spinner = ora(`Pushing ${type} "${name}"...`).start();
    
    try {
      const config = new ConfigManager();
      await config.loadConfigs();
      
      const sync = new SyncManager(config);
      await sync.initialize();
      
      let result: string;
      
      if (options.new) {
        // Push a new file
        const filePath = path.resolve(options.new);
        result = await sync.pushNew(
          type as MetadataType, 
          filePath, 
          name, 
          options.message || `Add new ${type} "${name}"`
        );
      } else {
        // Push existing changes
        const tracker = new UsageTracker();
        await tracker.load();
        
        result = await sync.pushChanges(
          type as MetadataType,
          name,
          options.message || `Update ${type} "${name}"`,
          tracker
        );
      }
      
      spinner.succeed(chalk.green(`Successfully pushed ${type} "${name}"`));
      console.log(chalk.gray('\n' + result));
      
    } catch (error) {
      spinner.fail(chalk.red(`Failed to push ${type} "${name}"`));
      console.error(error);
      process.exit(1);
    }
  });

program
  .command('sync')
  .description('Sync with remote repository')
  .action(async () => {
    const spinner = ora('Syncing with remote...').start();
    
    try {
      const config = new ConfigManager();
      await config.loadConfigs();
      
      const sync = new SyncManager(config);
      await sync.initialize();
      await sync.pullLatest();
      
      spinner.succeed(chalk.green('Successfully synced with remote'));
    } catch (error) {
      spinner.fail(chalk.red('Failed to sync'));
      console.error(error);
      process.exit(1);
    }
  });

program
  .command('remove-upstream <type> <name>')
  .description('Remove a file from the upstream repository')
  .option('-m, --message <message>', 'Commit message')
  .action(async (type: string, name: string, options) => {
    const spinner = ora(`Removing ${type} "${name}" from upstream...`).start();
    
    try {
      const config = new ConfigManager();
      await config.loadConfigs();
      
      const sync = new SyncManager(config);
      await sync.initialize();
      
      const result = await sync.removeUpstream(
        type as MetadataType,
        name,
        options.message || `Remove ${type} "${name}"`
      );
      
      spinner.succeed(chalk.green(`Successfully created removal PR for ${type} "${name}"`));
      console.log(chalk.gray('\n' + result));
      
    } catch (error) {
      spinner.fail(chalk.red(`Failed to remove ${type} "${name}" from upstream`));
      console.error(error);
      process.exit(1);
    }
  });

program
  .command('setup <path>')
  .description('Set up a new metadata repository structure')
  .option('-t, --template <template>', 'Use predefined template (basic, full)')
  .option('-g, --git', 'Initialize as git repository')
  .action(async (path: string, options) => {
    const spinner = ora('Setting up metadata repository...').start();
    
    try {
      const setupPath = path;
      
      // Create directory structure
      await fs.ensureDir(setupPath);
      await fs.ensureDir(`${setupPath}/commands`);
      await fs.ensureDir(`${setupPath}/agents`);
      
      // Create README
      const readmeContent = `# Claude Code Metadata Repository

This repository contains metadata for Claude Code including:
- Slash commands
- Agent files

## Structure

\`\`\`
├── commands/       # Slash commands (*.md with frontmatter)
├── agents/         # Agent files
└── manifest.json   # Optional explicit manifest
\`\`\`

## Usage

Use \`ccproject\` to install items from this repository:

\`\`\`bash
# Initialize ccproject with this repository
ccproject init -r <repository-url>

# List available items
ccproject list

# Install specific items
ccproject install command <command-name>
ccproject install agent <agent-name>
\`\`\`
`;
      
      await fs.writeFile(`${setupPath}/README.md`, readmeContent);
      
      // Create sample manifest
      const manifestContent = {
        "name": "claude-code-metadata",
        "description": "Claude Code metadata repository",
        "version": "1.0.0",
        "items": {
          "commands": [],
          "agents": []
        }
      };
      
      await fs.writeJson(`${setupPath}/manifest.json`, manifestContent, { spaces: 2 });
      
      // Create .gitignore
      const gitignoreContent = `# OS files
.DS_Store
Thumbs.db

# Editor files
.vscode/
.idea/
*.swp
*.swo

# Temporary files
*.tmp
*.temp
`;
      
      await fs.writeFile(`${setupPath}/.gitignore`, gitignoreContent);
      
      // Add template files if requested
      if (options.template === 'basic' || options.template === 'full') {
        // Create sample command
        const sampleCommandContent = `---
name: hello
description: A simple hello world command
---

# Hello Command

This command prints a greeting message.

## Usage

\`\`\`bash
/hello [name]
\`\`\`

## Examples

\`\`\`bash
/hello
# Output: Hello, world!

/hello Claude
# Output: Hello, Claude!
\`\`\`
`;
        
        await fs.writeFile(`${setupPath}/commands/hello.md`, sampleCommandContent);
        
      }
      
      // Initialize git if requested
      if (options.git) {
        const simpleGit = (await import('simple-git')).default;
        const git = simpleGit(setupPath);
        await git.init();
        await git.add('.');
        await git.commit('Initial metadata repository setup');
        spinner.text = 'Initialized git repository';
      }
      
      spinner.succeed(chalk.green(`Successfully set up metadata repository at ${setupPath}`));
      
      console.log(chalk.gray('\nNext steps:'));
      console.log(chalk.gray('1. Add your metadata files to the appropriate directories'));
      console.log(chalk.gray('2. Push to a git repository'));
      console.log(chalk.gray('3. Use ccproject init -r <repository-url> in your projects'));
      
    } catch (error) {
      spinner.fail(chalk.red('Failed to set up metadata repository'));
      console.error(error);
      process.exit(1);
    }
  });

program.parse();