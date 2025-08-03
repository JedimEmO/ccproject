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
import { UsageEntry } from './models/usage';
import { expandRepositoryUrl, isValidRepositoryUrl } from './utils/url';
import { formatRepositoryUrl } from './utils/format';
import fs from 'fs-extra';

const program = new Command();

// Main program setup
program
  .name('ccproject')
  .description('Manage Claude Code metadata (commands, agents) from git repositories')
  .version('0.3.0')
  .addHelpText('after', `
${chalk.bold('Examples:')}
  $ ccproject init github:user/claude-metadata      # GitHub shorthand
  $ ccproject init https://github.com/user/claude-metadata
  $ ccproject add command hello-world
  $ ccproject update --all
  $ ccproject status

${chalk.bold('Workflow:')}
  1. Initialize with a metadata repository: ${chalk.cyan('ccproject init <repo-url>')}
  2. Browse available items: ${chalk.cyan('ccproject list')}
  3. Add items to your project: ${chalk.cyan('ccproject add <type> <name>')}
  4. Check for updates: ${chalk.cyan('ccproject status')}
  5. Update items: ${chalk.cyan('ccproject update')}

${chalk.bold('Repository URL Shorthands:')}
  ${chalk.cyan('github:user/repo')} or ${chalk.cyan('gh:user/repo')} → https://github.com/user/repo.git
  ${chalk.cyan('gitlab:user/repo')} or ${chalk.cyan('gl:user/repo')} → https://gitlab.com/user/repo.git
  ${chalk.cyan('bitbucket:user/repo')} or ${chalk.cyan('bb:user/repo')} → https://bitbucket.org/user/repo.git
`);

// ========== Project Setup Commands ==========

program
  .command('init [repository-url]')
  .description('Initialize ccproject in current directory with a metadata repository')
  .option('-b, --branch <branch>', 'Use specific branch (default: main)')
  .option('-f, --force', 'Overwrite existing configuration')
  .addHelpText('after', `
${chalk.bold('Examples:')}
  $ ccproject init github:user/claude-metadata     # GitHub shorthand
  $ ccproject init gh:user/claude-metadata         # GitHub shorthand (short)
  $ ccproject init https://github.com/user/claude-metadata
  $ ccproject init  # Interactive mode
  $ ccproject init -b develop github:user/claude-metadata
`)
  .action(async (repositoryUrl, options) => {
    try {
      const config = new ConfigManager();
      
      // Check if already initialized
      if (!options.force && await fs.pathExists('.ccproject.json')) {
        console.error(chalk.red('Project already initialized. Use --force to reinitialize.'));
        process.exit(1);
      }
      
      let repository = repositoryUrl;
      if (!repository) {
        const { repo } = await inquirer.prompt([{
          type: 'input',
          name: 'repo',
          message: 'Enter metadata repository URL (e.g., github:user/repo or https://github.com/user/repo):',
          validate: (input) => {
            if (!input) return 'Repository URL is required';
            if (!isValidRepositoryUrl(input)) {
              return 'Please enter a valid repository URL or shorthand (e.g., github:user/repo)';
            }
            return true;
          }
        }]);
        repository = repo;
      }
      
      // Expand shorthand URLs
      repository = expandRepositoryUrl(repository);
      
      const spinner = ora('Initializing ccproject...').start();
      
      // Test repository access
      spinner.text = 'Validating repository access...';
      const sync = new SyncManager(config);
      try {
        await config.saveProjectConfig({
          repository,
          branch: options.branch || 'main'
        });
        await sync.initialize();
      } catch (error: any) {
        spinner.fail(chalk.red('Failed to access repository'));
        console.error(chalk.gray(error.message));
        await fs.remove('.ccproject.json'); // Clean up
        process.exit(1);
      }
      
      spinner.succeed(chalk.green('✓ Initialized ccproject successfully!'));
      console.log(chalk.gray(`Repository: ${formatRepositoryUrl(repository)}`));
      console.log(chalk.gray(`Configuration saved to .ccproject.json`));
      console.log(chalk.gray(`\nNext step: Run ${chalk.cyan('ccproject list')} to see available items`));
    } catch (error) {
      console.error(chalk.red('Failed to initialize'));
      console.error(error);
      process.exit(1);
    }
  });

// ========== Metadata Management Commands ==========

program
  .command('list [search]')
  .alias('ls')
  .description('List or search metadata items')
  .option('-t, --type <type>', 'Filter by type (command/agent)')
  .option('-i, --installed', 'Show only installed items')
  .option('-a, --available', 'Show only available (not installed) items')
  .option('-d, --detailed', 'Show detailed information')
  .option('--install', 'Interactive mode to install items')
  .addHelpText('after', `
${chalk.bold('Examples:')}
  $ ccproject list                    # List all items
  $ ccproject list git                # Search for items with "git"
  $ ccproject list -t command         # List only commands
  $ ccproject list --installed        # Show what's installed
  $ ccproject ls -a                   # Show available items
  $ ccproject ls git --install        # Search and install interactively
`)
  .action(async (search, options) => {
    const spinner = ora('Loading metadata...').start();
    
    try {
      const config = new ConfigManager();
      await config.loadConfigs();
      
      const sync = new SyncManager(config);
      await sync.initialize();
      
      const tracker = new UsageTracker();
      await tracker.load();
      
      const allItems = await sync.listAvailable(options.type as MetadataType);
      const installations = tracker.getInstallations();
      
      spinner.stop();
      
      // Apply search filter if provided
      let itemsToShow = allItems;
      if (search) {
        const searchQuery = search.toLowerCase();
        itemsToShow = allItems.filter(item => 
          item.name.toLowerCase().includes(searchQuery) ||
          (item.description && item.description.toLowerCase().includes(searchQuery)) ||
          (item.tags && item.tags.some(tag => tag.toLowerCase().includes(searchQuery)))
        );
      }
      
      // Filter based on installation status
      if (options.installed) {
        itemsToShow = itemsToShow.filter(item => 
          installations.some(i => i.type === item.type && i.name === item.name)
        );
      } else if (options.available) {
        itemsToShow = itemsToShow.filter(item => 
          !installations.some(i => i.type === item.type && i.name === item.name)
        );
      }
      
      if (itemsToShow.length === 0) {
        console.log(chalk.yellow(`No items found${search ? ` matching "${search}"` : ' matching criteria'}`));
        return;
      }
      
      // Interactive install mode
      if (options.install) {
        // Filter to only uninstalled items for interactive install
        const uninstalledItems = itemsToShow.filter(item => 
          !installations.some(i => i.type === item.type && i.name === item.name)
        );
        
        if (uninstalledItems.length === 0) {
          console.log(chalk.yellow('All items are already installed!'));
          
          // Show installed items instead
          console.log(chalk.bold('\nCurrently installed:'));
          const grouped = itemsToShow.reduce((acc, item) => {
            if (!acc[item.type]) acc[item.type] = [];
            acc[item.type].push(item);
            return acc;
          }, {} as Record<string, typeof itemsToShow>);
          
          Object.entries(grouped).forEach(([itemType, items]) => {
            console.log(chalk.bold(`\n${itemType}s:`));
            items.forEach(item => {
              console.log(`  ${chalk.cyan(item.name)} ${chalk.green('✓')} - ${item.description || 'No description'}`);
            });
          });
          return;
        }
        
        // Group uninstalled items by type for display
        const grouped = uninstalledItems.reduce((acc, item) => {
          if (!acc[item.type]) acc[item.type] = [];
          acc[item.type].push(item);
          return acc;
        }, {} as Record<string, typeof uninstalledItems>);
        
        // Interactive selection
        const { selectedItems } = await inquirer.prompt([{
          type: 'checkbox',
          name: 'selectedItems',
          message: `Select items to install from ${uninstalledItems.length} available:`,
          choices: Object.entries(grouped).flatMap(([itemType, items]) => [
            new inquirer.Separator(chalk.bold.cyan(`\n=== ${itemType.toUpperCase()}S ===`)),
            ...items.map(item => ({
              name: `  ${chalk.cyan(item.name)} - ${item.description || 'No description'}`,
              value: { type: item.type, name: item.name },
              short: item.name
            }))
          ]),
          loop: false,
          pageSize: 15
        }]);
        
        if (selectedItems.length === 0) {
          console.log(chalk.gray('No items selected'));
          return;
        }
        
        // Install selected items
        console.log('');
        let installed = 0;
        let failed = 0;
        
        for (const item of selectedItems) {
          const spinner = ora(`Adding ${item.type} "${item.name}"...`).start();
          try {
            const result = await sync.install(item.type as MetadataType, item.name, tracker, false);
            if (result) {
              spinner.succeed(chalk.green(`✓ Added ${item.type} "${item.name}"`));
              installed++;
            } else {
              spinner.fail(chalk.red(`Failed to add ${item.type} "${item.name}"`));
              failed++;
            }
          } catch (error) {
            spinner.fail(chalk.red(`Failed to add ${item.type} "${item.name}"`));
            failed++;
          }
        }
        
        // Summary
        console.log(chalk.bold('\nInstallation complete:'));
        if (installed > 0) console.log(chalk.green(`  ✓ ${installed} item${installed !== 1 ? 's' : ''} installed`));
        if (failed > 0) console.log(chalk.red(`  ✗ ${failed} item${failed !== 1 ? 's' : ''} failed`));
        
        return;
      }
      
      // Non-interactive display (original behavior)
      // Show search summary if searching
      if (search) {
        console.log(chalk.bold(`\nFound ${itemsToShow.length} item${itemsToShow.length !== 1 ? 's' : ''} matching "${search}":`));
      }
      
      // Group by type
      const grouped = itemsToShow.reduce((acc, item) => {
        if (!acc[item.type]) acc[item.type] = [];
        acc[item.type].push(item);
        return acc;
      }, {} as Record<string, typeof itemsToShow>);
      
      // Display items
      Object.entries(grouped).forEach(([itemType, items]) => {
        console.log(chalk.bold(`\n${itemType}s:`));
        
        items.forEach(item => {
          const installed = installations.some(i => i.type === item.type && i.name === item.name);
          const status = installed ? chalk.green(' ✓') : '';
          
          if (options.detailed) {
            console.log(`  ${chalk.cyan(item.name)}${status}`);
            if (item.description) console.log(`    ${chalk.gray(item.description)}`);
            if (item.author) console.log(`    ${chalk.gray('Author:')} ${item.author}`);
            if (item.tags?.length) console.log(`    ${chalk.gray('Tags:')} ${item.tags.join(', ')}`);
          } else {
            const desc = item.description ? chalk.gray(` - ${item.description}`) : '';
            console.log(`  ${chalk.cyan(item.name)}${status}${desc}`);
          }
        });
      });
      
      // Suggest interactive mode if there are uninstalled items
      const hasUninstalled = itemsToShow.some(item => 
        !installations.some(i => i.type === item.type && i.name === item.name)
      );
      if (hasUninstalled && !options.install) {
        console.log(chalk.gray(`\nTip: Use ${chalk.cyan('--install')} flag to install items directly`));
      }
      
    } catch (error) {
      spinner.fail(chalk.red('Failed to list metadata'));
      console.error(error);
      process.exit(1);
    }
  });

program
  .command('add [type] [name]')
  .alias('install')
  .description('Add metadata item to your project')
  .option('-f, --force', 'Force reinstall even if already exists')
  .option('-y, --yes', 'Skip confirmation prompts')
  .option('-s, --search <query>', 'Search for items by name or description')
  .addHelpText('after', `
${chalk.bold('Examples:')}
  $ ccproject add                      # Interactive mode
  $ ccproject add command hello-world   # Direct installation
  $ ccproject add --search git         # Search and install
  $ ccproject add agent my-assistant --force
`)
  .action(async (type?: string, name?: string, options?: any) => {
    try {
      const config = new ConfigManager();
      await config.loadConfigs();
      
      const sync = new SyncManager(config);
      await sync.initialize();
      
      const tracker = new UsageTracker();
      await tracker.load();
      
      // Interactive flow if no arguments provided
      if (!type) {
        // Select type interactively
        const { selectedType } = await inquirer.prompt([{
          type: 'list',
          name: 'selectedType',
          message: 'What type of item would you like to add?',
          choices: [
            { name: 'Commands - Slash commands for Claude', value: 'command' },
            { name: 'Agents - AI assistant configurations', value: 'agent' },
            { name: 'All - Browse all available items', value: 'all' }
          ]
        }]);
        
        type = selectedType === 'all' ? undefined : selectedType;
        
        // Load available items
        const availableItems = await sync.listAvailable(type as MetadataType);
        const installations = tracker.getInstallations();
        
        // Filter out already installed items
        const uninstalledItems = availableItems.filter(item => 
          !installations.some(i => i.type === item.type && i.name === item.name)
        );
        
        if (uninstalledItems.length === 0) {
          console.log(chalk.yellow('All available items are already installed!'));
          return;
        }
        
        // Interactive selection with search
        const { selectedItems } = await inquirer.prompt([{
          type: 'checkbox',
          name: 'selectedItems',
          message: 'Select items to install (use arrow keys to navigate, space to select, type to search):',
          choices: uninstalledItems.map(item => ({
            name: `[${item.type}] ${chalk.cyan(item.name)} - ${item.description || 'No description'}`,
            value: { type: item.type, name: item.name },
            short: item.name
          })),
          loop: false,
          pageSize: 15
        }]);
        
        if (selectedItems.length === 0) {
          console.log(chalk.gray('No items selected'));
          return;
        }
        
        // Show summary before installation
        console.log(chalk.bold('\nItems to install:'));
        selectedItems.forEach((item: any) => {
          console.log(`  - ${item.type}: ${chalk.cyan(item.name)}`);
        });
        
        const { confirmInstall } = await inquirer.prompt([{
          type: 'confirm',
          name: 'confirmInstall',
          message: `Install ${selectedItems.length} item${selectedItems.length !== 1 ? 's' : ''}?`,
          default: true
        }]);
        
        if (!confirmInstall) return;
        
        // Install selected items
        let installed = 0;
        let failed = 0;
        
        for (const item of selectedItems) {
          const spinner = ora(`Adding ${item.type} "${item.name}"...`).start();
          try {
            const result = await sync.install(item.type as MetadataType, item.name, tracker, options?.force);
            if (result) {
              spinner.succeed(chalk.green(`✓ Added ${item.type} "${item.name}"`));
              installed++;
            } else {
              spinner.fail(chalk.red(`Failed to add ${item.type} "${item.name}"`));
              failed++;
            }
          } catch (error) {
            spinner.fail(chalk.red(`Failed to add ${item.type} "${item.name}"`));
            failed++;
          }
        }
        
        // Summary
        console.log(chalk.bold('\nInstallation complete:'));
        if (installed > 0) console.log(chalk.green(`  ✓ ${installed} item${installed !== 1 ? 's' : ''} installed`));
        if (failed > 0) console.log(chalk.red(`  ✗ ${failed} item${failed !== 1 ? 's' : ''} failed`));
        
        return;
      }
      
      // Search flow if --search option is used
      if (options.search && !name) {
        const availableItems = await sync.listAvailable(type === 'all' ? undefined : type as MetadataType);
        const searchQuery = options.search.toLowerCase();
        
        // Filter items by search query
        const matchingItems = availableItems.filter(item => 
          item.name.toLowerCase().includes(searchQuery) ||
          (item.description && item.description.toLowerCase().includes(searchQuery)) ||
          (item.tags && item.tags.some(tag => tag.toLowerCase().includes(searchQuery)))
        );
        
        if (matchingItems.length === 0) {
          console.log(chalk.yellow(`No items found matching "${options.search}"`));
          return;
        }
        
        // Interactive selection from search results
        const { selectedItem } = await inquirer.prompt([{
          type: 'list',
          name: 'selectedItem',
          message: `Found ${matchingItems.length} item${matchingItems.length !== 1 ? 's' : ''} matching "${options.search}":`,
          choices: matchingItems.map(item => ({
            name: `[${item.type}] ${chalk.cyan(item.name)} - ${item.description || 'No description'}`,
            value: { type: item.type, name: item.name }
          }))
        }]);
        
        type = selectedItem.type;
        name = selectedItem.name;
      }
      
      // Validate type if provided
      if (type && !['command', 'agent'].includes(type)) {
        console.error(chalk.red(`Invalid type "${type}". Must be "command" or "agent".`));
        process.exit(1);
      }
      
      // Direct installation flow (original behavior)
      if (!type || !name) {
        console.error(chalk.red('Type and name are required for direct installation'));
        console.log(chalk.gray('Run "ccproject add" without arguments for interactive mode'));
        process.exit(1);
      }
      
      // Check if already installed
      const existing = tracker.getInstallation(type as MetadataType, name);
      if (existing && !options.force) {
        console.log(chalk.yellow(`${type} "${name}" is already installed`));
        console.log(chalk.gray(`Use --force to reinstall`));
        return;
      }
      
      // Confirm if not using -y
      if (!options.yes && existing) {
        const { confirm } = await inquirer.prompt([{
          type: 'confirm',
          name: 'confirm',
          message: `${type} "${name}" is already installed. Reinstall?`,
          default: false
        }]);
        if (!confirm) return;
      }
      
      const spinner = ora(`Adding ${type} "${name}"...`).start();
      
      const result = await sync.install(type as MetadataType, name, tracker, options.force);
      
      if (result) {
        spinner.succeed(chalk.green(`✓ Added ${type} "${name}"`));
        console.log(chalk.gray(`Location: ${result.path}`));
      } else {
        spinner.fail(chalk.red(`Failed to add ${type} "${name}"`));
      }
    } catch (error) {
      console.error(chalk.red(`Failed to add item`));
      console.error(error);
      process.exit(1);
    }
  });

program
  .command('remove <type> <name>')
  .alias('rm')
  .description('Remove metadata item from your project')
  .option('-k, --keep-files', 'Keep files but remove from tracking')
  .option('-y, --yes', 'Skip confirmation prompt')
  .addHelpText('after', `
${chalk.bold('Examples:')}
  $ ccproject remove command hello-world
  $ ccproject remove agent my-assistant --keep-files
  $ ccproject rm command old-command -y
`)
  .action(async (type: string, name: string, options) => {
    try {
      const tracker = new UsageTracker();
      await tracker.load();
      
      const entry = tracker.getInstallation(type as MetadataType, name);
      if (!entry) {
        console.log(chalk.yellow(`${type} "${name}" is not installed`));
        return;
      }
      
      // Confirm removal
      if (!options.yes) {
        const { confirm } = await inquirer.prompt([{
          type: 'confirm',
          name: 'confirm',
          message: `Remove ${type} "${name}"${options.keepFiles ? ' (keeping files)' : ''}?`,
          default: false
        }]);
        if (!confirm) return;
      }
      
      const spinner = ora(`Removing ${type} "${name}"...`).start();
      
      if (!options.keepFiles) {
        await fs.remove(entry.path);
      }
      
      await tracker.removeInstallation(type as MetadataType, name);
      
      spinner.succeed(chalk.green(`✓ Removed ${type} "${name}"`));
      if (options.keepFiles) {
        console.log(chalk.gray('Files were kept but tracking was removed'));
      }
    } catch (error) {
      console.error(chalk.red(`Failed to remove ${type} "${name}"`));
      console.error(error);
      process.exit(1);
    }
  });

program
  .command('status')
  .alias('st')
  .description('Show installation status and check for updates')
  .option('-v, --verbose', 'Show detailed status information')
  .addHelpText('after', `
${chalk.bold('Examples:')}
  $ ccproject status
  $ ccproject st -v
`)
  .action(async (options) => {
    const spinner = ora('Checking status...').start();
    
    try {
      const config = new ConfigManager();
      await config.loadConfigs();
      
      const sync = new SyncManager(config);
      await sync.initialize();
      
      const tracker = new UsageTracker();
      await tracker.load();
      
      const installations = tracker.getInstallations();
      const modified = await tracker.getModifiedInstallations();
      
      // Check for updates by pulling latest
      spinner.text = 'Checking for updates...';
      await sync.pullLatest();
      
      // Check each installed item for updates
      const updates: typeof installations = [];
      for (const installation of installations) {
        const hasUpdate = await sync.checkForUpdate(installation.type, installation.name, tracker);
        if (hasUpdate) {
          updates.push(installation);
        }
      }
      
      spinner.stop();
      
      // Repository info
      console.log(chalk.bold('\nRepository:'));
      const repoUrl = config.getRepository() || '';
      const formattedUrl = formatRepositoryUrl(repoUrl);
      console.log(`  ${chalk.gray('URL:')} ${formattedUrl}`);
      console.log(`  ${chalk.gray('Branch:')} ${config.getBranch() || 'main'}`);
      
      // Installation summary
      console.log(chalk.bold('\nInstalled Items:'));
      
      if (installations.length === 0) {
        console.log(chalk.gray('  No items installed'));
      } else {
        const commandCount = installations.filter(i => i.type === MetadataType.Command).length;
        const agentCount = installations.filter(i => i.type === MetadataType.Agent).length;
        
        console.log(`  ${chalk.cyan(commandCount)} command${commandCount !== 1 ? 's' : ''}`);
        console.log(`  ${chalk.cyan(agentCount)} agent${agentCount !== 1 ? 's' : ''}`);
        
        if (options.verbose) {
          console.log(chalk.bold('\nDetails:'));
          installations.forEach(item => {
            const isModified = modified.some(m => m.type === item.type && m.name === item.name);
            const hasUpdate = updates.some(u => u.type === item.type && u.name === item.name);
            
            let status = '';
            if (isModified) status += chalk.yellow(' [modified]');
            if (hasUpdate) status += chalk.blue(' [update available]');
            
            console.log(`  ${chalk.cyan(item.name)} ${chalk.gray(`(${item.type})`)}${status}`);
            if (options.verbose) {
              console.log(`    ${chalk.gray('Path:')} ${item.path}`);
              console.log(`    ${chalk.gray('Source:')} ${item.source}`);
            }
          });
        }
      }
      
      // Status summary
      if (modified.length > 0) {
        console.log(chalk.bold(`\n⚠ Local Modifications (${modified.length}):`));
        modified.forEach(item => {
          console.log(`  ${chalk.yellow(item.name)} ${chalk.gray(`(${item.type})`)}`);
        });
      }
      
      if (updates.length > 0) {
        console.log(chalk.bold(`\n↻ Updates Available (${updates.length}):`));
        updates.forEach(item => {
          console.log(`  ${chalk.blue(item.name)} ${chalk.gray(`(${item.type})`)}`);
        });
        console.log(chalk.gray(`\nRun ${chalk.cyan('ccproject update')} to update all items`));
      } else if (installations.length > 0) {
        console.log(chalk.green('\n✓ All items are up to date'));
      }
      
    } catch (error) {
      spinner.fail(chalk.red('Failed to check status'));
      console.error(error);
      process.exit(1);
    }
  });

program
  .command('update [type] [name]')
  .description('Update installed items from repository')
  .option('-a, --all', 'Update all items')
  .option('-f, --force', 'Force update even with local modifications')
  .option('-y, --yes', 'Skip confirmation prompts')
  .option('-i, --interactive', 'Interactive mode to select items to update')
  .addHelpText('after', `
${chalk.bold('Examples:')}
  $ ccproject update                    # Interactive mode
  $ ccproject update --all              # Update everything
  $ ccproject update command hello      # Update specific item
  $ ccproject update --interactive      # Select items to update
  $ ccproject update --all --force      # Force update all
`)
  .action(async (type, name, options) => {
    try {
      const config = new ConfigManager();
      await config.loadConfigs();
      
      const sync = new SyncManager(config);
      await sync.initialize();
      
      const tracker = new UsageTracker();
      await tracker.load();
      
      // Pull latest changes
      const spinner = ora('Checking for updates...').start();
      await sync.pullLatest();
      
      let itemsToUpdate = [];
      
      // Interactive mode if no arguments or --interactive flag
      if ((!type && !name && !options.all) || options.interactive) {
        spinner.text = 'Checking for available updates...';
        
        const installations = tracker.getInstallations();
        const itemsWithUpdates = [];
        
        for (const item of installations) {
          const hasUpdate = await sync.checkForUpdate(item.type, item.name, tracker);
          if (hasUpdate) {
            itemsWithUpdates.push(item);
          }
        }
        
        spinner.stop();
        
        if (itemsWithUpdates.length === 0) {
          console.log(chalk.gray('All items are already up to date!'));
          return;
        }
        
        // Check for modifications
        const modified = await tracker.getModifiedInstallations();
        
        // Interactive selection
        const { selectedItems } = await inquirer.prompt([{
          type: 'checkbox',
          name: 'selectedItems',
          message: `Select items to update (${itemsWithUpdates.length} available):`,
          choices: itemsWithUpdates.map(item => {
            const isModified = modified.some(m => m.type === item.type && m.name === item.name);
            const modifiedLabel = isModified ? chalk.yellow(' [modified]') : '';
            return {
              name: `[${item.type}] ${chalk.cyan(item.name)}${modifiedLabel}`,
              value: item,
              checked: !isModified // Pre-select non-modified items
            };
          }),
          loop: false,
          pageSize: 15
        }]);
        
        if (selectedItems.length === 0) {
          console.log(chalk.gray('No items selected'));
          return;
        }
        
        itemsToUpdate = selectedItems;
      } else if (options.all) {
        itemsToUpdate = tracker.getInstallations();
      } else if (type && name) {
        const item = tracker.getInstallation(type as MetadataType, name);
        if (!item) {
          spinner.fail(chalk.yellow(`${type} "${name}" is not installed`));
          return;
        }
        itemsToUpdate = [item];
      } else {
        spinner.fail(chalk.red('Specify items to update or use --all'));
        console.log(chalk.gray('Examples: ccproject update --all'));
        console.log(chalk.gray('         ccproject update command hello'));
        console.log(chalk.gray('         ccproject update           # Interactive mode'));
        return;
      }
      
      // Check for modifications
      const modified = await tracker.getModifiedInstallations();
      const modifiedItems = itemsToUpdate.filter((item: UsageEntry) =>
        modified.some(m => m.type === item.type && m.name === item.name)
      );
      
      if (modifiedItems.length > 0 && !options.force) {
        spinner.stop();
        console.log(chalk.yellow('\nThe following items have local modifications:'));
        modifiedItems.forEach((item: UsageEntry) => {
          console.log(`  ${chalk.yellow(item.name)} ${chalk.gray(`(${item.type})`)}`);
        });
        
        if (!options.yes) {
          const { confirm } = await inquirer.prompt([{
            type: 'confirm',
            name: 'confirm',
            message: 'Continue and overwrite local changes?',
            default: false
          }]);
          if (!confirm) return;
        } else {
          console.log(chalk.red('Skipping update due to local modifications. Use --force to override.'));
          return;
        }
      }
      
      // Only check for updates if not already done in interactive mode
      let itemsWithUpdates = itemsToUpdate;
      let updateSpinner;
      
      if (!options.interactive && !(!type && !name && !options.all)) {
        updateSpinner = ora('Checking which items need updates...').start();
        
        // Filter to only items that actually have updates
        itemsWithUpdates = [];
        for (const item of itemsToUpdate) {
          const hasUpdate = await sync.checkForUpdate(item.type, item.name, tracker);
          if (hasUpdate) {
            itemsWithUpdates.push(item);
          }
        }
        
        if (itemsWithUpdates.length === 0) {
          updateSpinner.succeed(chalk.gray('All items are already up to date'));
          return;
        }
        
        updateSpinner.text = `Updating ${itemsWithUpdates.length} item${itemsWithUpdates.length !== 1 ? 's' : ''}...`;
      } else {
        // In interactive mode, items are already filtered
        updateSpinner = ora(`Updating ${itemsWithUpdates.length} item${itemsWithUpdates.length !== 1 ? 's' : ''}...`).start();
      }
      
      let updated = 0;
      let failed = 0;
      
      for (const item of itemsWithUpdates) {
        try {
          const result = await sync.install(item.type, item.name, tracker, true);
          if (result) {
            updated++;
          }
        } catch (error) {
          failed++;
          console.error(chalk.red(`Failed to update ${item.type} "${item.name}"`));
        }
      }
      
      updateSpinner.stop();
      
      if (updated > 0) {
        console.log(chalk.green(`✓ Updated ${updated} item${updated !== 1 ? 's' : ''}`));
      }
      if (failed > 0) {
        console.log(chalk.red(`✗ Failed to update ${failed} item${failed !== 1 ? 's' : ''}`));
      }
      if (updated === 0 && failed === 0) {
        console.log(chalk.gray('No updates needed'));
      }
      
    } catch (error) {
      console.error(chalk.red('Failed to update'));
      console.error(error);
      process.exit(1);
    }
  });

program
  .command('quick-add')
  .alias('qa')
  .description('Quickly browse and add multiple items')
  .option('-t, --tags <tags>', 'Filter by tags (comma-separated)')
  .option('-c, --category <category>', 'Filter by category')
  .addHelpText('after', `
${chalk.bold('Examples:')}
  $ ccproject quick-add               # Browse all categories
  $ ccproject qa --tags git,dev       # Filter by tags
  $ ccproject qa --category git       # Show only git-related items
`)
  .action(async (options?: any) => {
    const spinner = ora('Loading available items...').start();
    
    try {
      const config = new ConfigManager();
      await config.loadConfigs();
      
      const sync = new SyncManager(config);
      await sync.initialize();
      
      const tracker = new UsageTracker();
      await tracker.load();
      
      // Load all available items
      const allItems = await sync.listAvailable();
      const installations = tracker.getInstallations();
      
      // Filter out already installed items
      let availableItems = allItems.filter(item => 
        !installations.some(i => i.type === item.type && i.name === item.name)
      );
      
      spinner.stop();
      
      if (availableItems.length === 0) {
        console.log(chalk.yellow('All available items are already installed!'));
        return;
      }
      
      // Apply filters if provided
      if (options?.tags) {
        const filterTags = options.tags.split(',').map((t: string) => t.trim().toLowerCase());
        availableItems = availableItems.filter(item => 
          item.tags && item.tags.some(tag => filterTags.includes(tag.toLowerCase()))
        );
      }
      
      // Group items by category (using tags or type)
      const categorized = availableItems.reduce((acc, item) => {
        // Use first tag as category, or type if no tags
        const category = item.tags?.[0] || item.type;
        if (!acc[category]) acc[category] = [];
        acc[category].push(item);
        return acc;
      }, {} as Record<string, typeof availableItems>);
      
      // Filter by category if specified
      let categoriesToShow = Object.keys(categorized);
      if (options?.category) {
        categoriesToShow = categoriesToShow.filter(cat => 
          cat.toLowerCase().includes(options.category.toLowerCase())
        );
      }
      
      if (categoriesToShow.length === 0) {
        console.log(chalk.yellow('No items found matching filters'));
        return;
      }
      
      // Interactive category selection if multiple categories
      let selectedCategories = categoriesToShow;
      if (categoriesToShow.length > 1 && !options?.category) {
        const { categories } = await inquirer.prompt([{
          type: 'checkbox',
          name: 'categories',
          message: 'Select categories to browse:',
          choices: categoriesToShow.map(cat => ({
            name: `${cat} (${categorized[cat].length} items)`,
            value: cat,
            checked: true
          })),
          validate: (answer) => answer.length > 0 || 'Select at least one category'
        }]);
        selectedCategories = categories;
      }
      
      // Collect items from selected categories
      const itemsToShow = selectedCategories.flatMap(cat => categorized[cat]);
      
      console.log(chalk.bold(`\nBrowsing ${itemsToShow.length} available items:`));
      
      // Show items grouped by category
      const { selectedItems } = await inquirer.prompt([{
        type: 'checkbox',
        name: 'selectedItems',
        message: 'Select items to install (space to select, enter to confirm):',
        choices: selectedCategories.flatMap(category => {
          const categoryItems = categorized[category];
          return [
            new inquirer.Separator(chalk.bold.cyan(`\n=== ${category.toUpperCase()} ===`)),
            ...categoryItems.map(item => ({
              name: `  ${chalk.cyan(item.name)} - ${item.description || 'No description'}`,
              value: { type: item.type, name: item.name },
              short: item.name
            }))
          ];
        }),
        loop: false,
        pageSize: 20
      }]);
      
      if (selectedItems.length === 0) {
        console.log(chalk.gray('No items selected'));
        return;
      }
      
      // Preview and confirm
      console.log(chalk.bold('\nItems to install:'));
      const byType = selectedItems.reduce((acc: any, item: any) => {
        if (!acc[item.type]) acc[item.type] = [];
        acc[item.type].push(item.name);
        return acc;
      }, {});
      
      Object.entries(byType).forEach(([type, names]: [string, any]) => {
        console.log(`  ${chalk.bold(type)}s: ${names.map((n: string) => chalk.cyan(n)).join(', ')}`);
      });
      
      const { confirmInstall } = await inquirer.prompt([{
        type: 'confirm',
        name: 'confirmInstall',
        message: `Install ${selectedItems.length} item${selectedItems.length !== 1 ? 's' : ''}?`,
        default: true
      }]);
      
      if (!confirmInstall) return;
      
      // Install selected items
      console.log('');
      let installed = 0;
      let failed = 0;
      
      for (const item of selectedItems) {
        const spinner = ora(`Adding ${item.type} "${item.name}"...`).start();
        try {
          const result = await sync.install(item.type as MetadataType, item.name, tracker, false);
          if (result) {
            spinner.succeed(chalk.green(`✓ Added ${item.type} "${item.name}"`));
            installed++;
          } else {
            spinner.fail(chalk.red(`Failed to add ${item.type} "${item.name}"`));
            failed++;
          }
        } catch (error) {
          spinner.fail(chalk.red(`Failed to add ${item.type} "${item.name}"`));
          failed++;
        }
      }
      
      // Summary
      console.log(chalk.bold('\nQuick add complete:'));
      if (installed > 0) console.log(chalk.green(`  ✓ ${installed} item${installed !== 1 ? 's' : ''} installed successfully`));
      if (failed > 0) console.log(chalk.red(`  ✗ ${failed} item${failed !== 1 ? 's' : ''} failed to install`));
      
    } catch (error) {
      spinner.fail(chalk.red('Failed to run quick-add'));
      console.error(error);
      process.exit(1);
    }
  });

// ========== Repository Management Commands ==========

const repo = program.command('repo');
repo.description('Manage metadata repositories');

repo
  .command('create <path>')
  .description('Create a new metadata repository structure')
  .option('-t, --template <template>', 'Use template: basic, full')
  .option('-g, --git', 'Initialize as git repository')
  .addHelpText('after', `
${chalk.bold('Examples:')}
  $ ccproject repo create ./my-metadata
  $ ccproject repo create ./my-metadata --template basic --git
`)
  .action(async (repoPath: string, options) => {
    const spinner = ora('Creating metadata repository...').start();
    
    try {
      const setupPath = path.resolve(repoPath);
      
      // Check if directory exists
      if (await fs.pathExists(setupPath)) {
        const files = await fs.readdir(setupPath);
        if (files.length > 0) {
          spinner.fail(chalk.red('Directory already exists and is not empty'));
          return;
        }
      }
      
      // Create directory structure
      await fs.ensureDir(setupPath);
      await fs.ensureDir(path.join(setupPath, 'commands'));
      await fs.ensureDir(path.join(setupPath, 'agents'));
      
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
ccproject init <repository-url>

# List available items
ccproject list

# Install specific items
ccproject add command <command-name>
ccproject add agent <agent-name>
\`\`\`
`;
      
      await fs.writeFile(path.join(setupPath, 'README.md'), readmeContent);
      
      // Create manifest.json
      const manifestContent = {
        "name": path.basename(setupPath),
        "description": "Claude Code metadata repository",
        "version": "1.0.0",
        "items": {
          "commands": [],
          "agents": []
        }
      };
      
      await fs.writeJson(path.join(setupPath, 'manifest.json'), manifestContent, { spaces: 2 });
      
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
      
      await fs.writeFile(path.join(setupPath, '.gitignore'), gitignoreContent);
      
      // Add template files if requested
      if (options.template === 'basic' || options.template === 'full') {
        // Create sample command
        const sampleCommandContent = `---
name: hello
description: A simple hello world command
version: 1.0.0
author: Your Name
tags: [example, greeting]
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
        
        await fs.writeFile(path.join(setupPath, 'commands', 'hello.md'), sampleCommandContent);
        
        if (options.template === 'full') {
          // Add more examples for full template
          const gitCommandContent = `---
name: git-status
description: Show git repository status
version: 1.0.0
author: Your Name
tags: [git, vcs, productivity]
---

# Git Status Command

Shows the current git repository status with formatting.

## Usage

\`\`\`bash
/git-status [options]
\`\`\`

## Options

- \`--short\`: Show short format
- \`--branch\`: Show branch information

## Examples

\`\`\`bash
/git-status
/git-status --short
\`\`\`
`;
          
          await fs.writeFile(path.join(setupPath, 'commands', 'git-status.md'), gitCommandContent);
        }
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
      
      spinner.succeed(chalk.green(`✓ Created metadata repository at ${setupPath}`));
      
      console.log(chalk.gray('\nNext steps:'));
      console.log(chalk.gray('1. Add your metadata files to the appropriate directories'));
      console.log(chalk.gray('2. Push to a git repository'));
      console.log(chalk.gray(`3. Use ${chalk.cyan('ccproject init <repository-url>')} in your projects`));
      
    } catch (error) {
      spinner.fail(chalk.red('Failed to create metadata repository'));
      console.error(error);
      process.exit(1);
    }
  });

repo
  .command('push [type] [name]')
  .description('Push changes back to the repository (creates PR)')
  .option('-m, --message <message>', 'Commit message')
  .option('-n, --new <file>', 'Push a new file not yet in the repo')
  .option('-d, --delete', 'Delete the item from the repository')
  .option('-y, --yes', 'Skip confirmation prompts')
  .addHelpText('after', `
${chalk.bold('Examples:')}
  $ ccproject repo push                    # Interactive mode
  $ ccproject repo push command hello      # Push specific item
  $ ccproject repo push --new ./cmd.md     # Add new file interactively
  $ ccproject repo push --delete           # Delete item interactively
  
${chalk.bold('Note:')} This creates a pull request in the source repository
`)
  .action(async (type?: string, name?: string, options?: any) => {
    try {
      const config = new ConfigManager();
      await config.loadConfigs();
      
      const sync = new SyncManager(config);
      await sync.initialize();
      
      const tracker = new UsageTracker();
      await tracker.load();
      
      let selectedType = type;
      let selectedName = name;
      let selectedFile = options?.new;
      let commitMessage = options?.message;
      let pushMode: 'update' | 'new' | 'delete' = 'update';
      
      // Determine push mode
      if (options?.delete) {
        pushMode = 'delete';
      } else if (options?.new) {
        pushMode = 'new';
      }
      
      // Interactive mode if missing required parameters
      if (!type || !name || (pushMode === 'new' && !selectedFile)) {
        // Determine what to push
        if (!options?.delete && !options?.new) {
          const modified = await tracker.getModifiedInstallations();
          
          if (modified.length === 0 && !options?.new) {
            console.log(chalk.yellow('No modified items found to push.'));
            console.log(chalk.gray(`Use ${chalk.cyan('--new <file>')} to add a new item`));
            return;
          }
          
          // Ask what action to take
          const { action } = await inquirer.prompt([{
            type: 'list',
            name: 'action',
            message: 'What would you like to do?',
            choices: [
              ...(modified.length > 0 ? [{ name: 'Push changes to modified items', value: 'update' }] : []),
              { name: 'Add a new item to the repository', value: 'new' },
              { name: 'Delete an item from the repository', value: 'delete' }
            ]
          }]);
          
          pushMode = action;
        }
        
        // Handle different push modes interactively
        if (pushMode === 'update') {
          // Select from modified items
          const modified = await tracker.getModifiedInstallations();
          
          if (modified.length === 1) {
            // Auto-select if only one modified item
            selectedType = modified[0].type;
            selectedName = modified[0].name;
            console.log(chalk.gray(`Selected: ${selectedType} "${selectedName}"`));
          } else {
            // Let user select which item to push
            const { selectedItem } = await inquirer.prompt([{
              type: 'list',
              name: 'selectedItem',
              message: 'Select item to push:',
              choices: modified.map(item => ({
                name: `[${item.type}] ${chalk.cyan(item.name)}`,
                value: item
              }))
            }]);
            
            selectedType = selectedItem.type;
            selectedName = selectedItem.name;
          }
        } else if (pushMode === 'new') {
          // Get file path if not provided
          if (!selectedFile) {
            const { filePath } = await inquirer.prompt([{
              type: 'input',
              name: 'filePath',
              message: 'Enter path to the new file:',
              validate: async (input) => {
                if (!input) return 'File path is required';
                const resolved = path.resolve(input);
                if (!await fs.pathExists(resolved)) return 'File not found';
                return true;
              }
            }]);
            selectedFile = filePath;
          }
          
          // Determine type and name from file
          if (!selectedType || !selectedName) {
            const { itemType } = await inquirer.prompt([{
              type: 'list',
              name: 'itemType',
              message: 'What type of item is this?',
              choices: ['command', 'agent']
            }]);
            selectedType = itemType;
            
            // Suggest name from filename
            const suggestedName = path.basename(selectedFile, path.extname(selectedFile));
            const { itemName } = await inquirer.prompt([{
              type: 'input',
              name: 'itemName',
              message: 'Name for this item:',
              default: suggestedName,
              validate: (input) => input ? true : 'Name is required'
            }]);
            selectedName = itemName;
          }
        } else if (pushMode === 'delete') {
          // Select item to delete
          const installations = tracker.getInstallations();
          
          if (installations.length === 0) {
            console.log(chalk.yellow('No items installed to delete.'));
            return;
          }
          
          if (!selectedType || !selectedName) {
            const { selectedItem } = await inquirer.prompt([{
              type: 'list',
              name: 'selectedItem',
              message: 'Select item to delete from repository:',
              choices: installations.map(item => ({
                name: `[${item.type}] ${chalk.cyan(item.name)}`,
                value: item
              }))
            }]);
            
            selectedType = selectedItem.type;
            selectedName = selectedItem.name;
          }
        }
      }
      
      // Get commit message if not provided
      if (!commitMessage) {
        let defaultMessage = '';
        if (pushMode === 'delete') {
          defaultMessage = `Remove ${selectedType} "${selectedName}"`;
        } else if (pushMode === 'new') {
          defaultMessage = `Add new ${selectedType} "${selectedName}"`;
        } else {
          defaultMessage = `Update ${selectedType} "${selectedName}"`;
        }
        
        const { message } = await inquirer.prompt([{
          type: 'input',
          name: 'message',
          message: 'Commit message:',
          default: defaultMessage,
          validate: (input) => input ? true : 'Commit message is required'
        }]);
        commitMessage = message;
      }
      
      // Confirm before pushing
      if (!options?.yes) {
        let confirmMessage = '';
        if (pushMode === 'delete') {
          confirmMessage = `Delete ${selectedType} "${selectedName}" from repository?`;
        } else if (pushMode === 'new') {
          confirmMessage = `Add new ${selectedType} "${selectedName}" to repository?`;
        } else {
          confirmMessage = `Push changes to ${selectedType} "${selectedName}"?`;
        }
        
        const { confirm } = await inquirer.prompt([{
          type: 'confirm',
          name: 'confirm',
          message: confirmMessage,
          default: true
        }]);
        
        if (!confirm) {
          console.log(chalk.gray('Push cancelled'));
          return;
        }
      }
      
      const spinner = ora(`Creating pull request...`).start();
      let result: string;
      
      if (pushMode === 'delete') {
        result = await sync.pushDelete(
          selectedType as MetadataType,
          selectedName!,
          commitMessage
        );
      } else if (pushMode === 'new') {
        const filePath = path.resolve(selectedFile);
        result = await sync.pushNew(
          selectedType as MetadataType, 
          filePath, 
          selectedName!, 
          commitMessage
        );
      } else {
        result = await sync.pushChanges(
          selectedType as MetadataType,
          selectedName!,
          commitMessage,
          tracker
        );
      }
      
      spinner.succeed(chalk.green(`✓ Created pull request for ${selectedType} "${selectedName}"`));
      console.log(chalk.gray('\n' + result));
      
    } catch (error) {
      console.error(chalk.red('Failed to push changes'));
      console.error(error);
      process.exit(1);
    }
  });

// ========== Configuration Commands ==========

const config = program.command('config');
config.description('Manage ccproject configuration');

config
  .command('show')
  .description('Show current configuration')
  .option('-g, --global', 'Show global configuration')
  .action(async (options) => {
    try {
      const configManager = new ConfigManager();
      await configManager.loadConfigs();
      
      if (options.global) {
        console.log(chalk.bold('\nGlobal Configuration:'));
        const globalConfig = await configManager.loadUserConfig();
        console.log(JSON.stringify(globalConfig, null, 2));
      } else {
        console.log(chalk.bold('\nProject Configuration:'));
        const projectConfig = await configManager.loadProjectConfig();
        if (projectConfig) {
          console.log(JSON.stringify(projectConfig, null, 2));
        } else {
          console.log(chalk.gray('No project configuration found'));
        }
      }
    } catch (error) {
      console.error(chalk.red('Failed to show configuration'));
      console.error(error);
      process.exit(1);
    }
  });

config
  .command('set <key> <value>')
  .description('Set configuration value')
  .option('-g, --global', 'Set in global configuration')
  .action(async (key: string, value: string, options) => {
    try {
      const configManager = new ConfigManager();
      
      // Parse value if it looks like JSON
      let parsedValue: any = value;
      if (value.startsWith('{') || value.startsWith('[') || value === 'true' || value === 'false') {
        try {
          parsedValue = JSON.parse(value);
        } catch {
          // Keep as string if not valid JSON
        }
      }
      
      if (options.global) {
        const config = await configManager.loadUserConfig();
        if (!config) {
          console.error(chalk.red('No global configuration found.'));
          process.exit(1);
        }
        // Create a new config object with the updated value
        const updatedConfig = { ...config, [key]: parsedValue };
        await configManager.saveUserConfig(updatedConfig);
        console.log(chalk.green(`✓ Set global ${key} = ${value}`));
      } else {
        const config = await configManager.loadProjectConfig();
        if (!config) {
          console.error(chalk.red('No project configuration found. Run "ccproject init" first.'));
          process.exit(1);
        }
        // Create a new config object with the updated value
        const updatedConfig = { ...config, [key]: parsedValue };
        await configManager.saveProjectConfig(updatedConfig);
        console.log(chalk.green(`✓ Set project ${key} = ${value}`));
      }
    } catch (error) {
      console.error(chalk.red('Failed to set configuration'));
      console.error(error);
      process.exit(1);
    }
  });

// Parse arguments
program.parse();

// Show help if no command provided
if (!process.argv.slice(2).length) {
  program.outputHelp();
}