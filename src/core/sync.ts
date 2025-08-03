import path from 'path';
import fs from 'fs-extra';
import { GitClient } from './git';
import { ConfigManager } from './config';
import { UsageTracker } from './tracker';
import { MetadataType, MetadataItem, RepositoryManifest } from '../models/metadata';
import crypto from 'crypto';

export class SyncManager {
  private config: ConfigManager;
  private git: GitClient | null = null;
  private repoPath: string | null = null;
  private manifest: RepositoryManifest | null = null;

  constructor(config: ConfigManager) {
    this.config = config;
  }

  async initialize(): Promise<void> {
    await this.config.loadConfigs();
    const repository = this.config.getRepository();
    
    if (!repository) {
      throw new Error('No repository configured. Run "ccproject init" first.');
    }

    this.repoPath = await this.setupRepository(repository);
    this.git = new GitClient(this.repoPath);
    await this.loadManifest();
  }

  private async setupRepository(repoUrl: string): Promise<string> {
    const cachePath = await this.config.ensureCacheDir();
    const repoName = this.getRepoNameFromUrl(repoUrl);
    const localPath = path.join(cachePath, repoName);

    if (await fs.pathExists(localPath)) {
      const git = new GitClient(localPath);
      if (await git.isValidRepo()) {
        return localPath;
      }
      await fs.remove(localPath);
    }

    // Ensure the cache directory exists
    await fs.ensureDir(cachePath);
    
    // Use simple-git directly for cloning since GitClient needs an existing directory
    const simpleGit = (await import('simple-git')).default;
    const git = simpleGit();
    
    try {
      await git.clone(repoUrl, localPath);
      return localPath;
    } catch (error: any) {
      // If it's an authentication error, provide a helpful message
      if (error.message && error.message.includes('Authentication failed')) {
        throw new Error(`Authentication failed for ${repoUrl}. Please ensure the repository is public or you have proper credentials configured.`);
      }
      throw error;
    }
  }

  private getRepoNameFromUrl(url: string): string {
    const match = url.match(/([^/]+?)(?:\.git)?$/);
    return match ? match[1] : 'repository';
  }

  async pullLatest(): Promise<void> {
    if (!this.git) {
      throw new Error('SyncManager not initialized');
    }

    await this.git.pull();
    await this.loadManifest();
  }

  private async loadManifest(): Promise<void> {
    if (!this.repoPath) {
      throw new Error('Repository path not set');
    }

    const manifestPath = path.join(this.repoPath, 'manifest.json');
    if (await fs.pathExists(manifestPath)) {
      const manifest = await fs.readJson(manifestPath);
      // Check if manifest has any actual items
      const hasItems = Object.values(manifest.items || {}).some(
        (items: any) => Array.isArray(items) && items.length > 0
      );
      
      if (hasItems) {
        this.manifest = manifest;
      } else {
        // Manifest exists but is empty, generate from file tree
        this.manifest = await this.generateManifest();
      }
    } else {
      this.manifest = await this.generateManifest();
    }
  }

  private async generateManifest(): Promise<RepositoryManifest> {
    if (!this.repoPath) {
      throw new Error('Repository path not set');
    }

    const manifest: RepositoryManifest = {
      version: '1.0.0',
      name: 'Generated Repository',
      description: 'Auto-generated manifest',
      items: {}
    };

    const commandsDir = path.join(this.repoPath, 'commands');
    if (await fs.pathExists(commandsDir)) {
      manifest.items.command = await this.scanCommands(commandsDir);
    }

    const agentsDir = path.join(this.repoPath, 'agents');
    if (await fs.pathExists(agentsDir)) {
      manifest.items.agent = await this.scanAgents(agentsDir);
    }

    return manifest;
  }

  private async scanCommands(dir: string, baseDir: string = dir): Promise<MetadataItem[]> {
    const items: MetadataItem[] = [];
    const files = await fs.readdir(dir, { withFileTypes: true });

    for (const file of files) {
      const filePath = path.join(dir, file.name);
      
      if (file.isDirectory()) {
        const subItems = await this.scanCommands(filePath, baseDir);
        items.push(...subItems);
      } else if (file.name.endsWith('.md')) {
        const relativePath = path.relative(baseDir, filePath);
        const name = file.name.replace('.md', '');
        
        items.push({
          type: MetadataType.Command,
          name,
          path: path.join('commands', relativePath),
          description: `Command: ${name}`,
          category: path.dirname(relativePath) !== '.' ? path.dirname(relativePath) : undefined
        });
      }
    }

    return items;
  }

  private async scanAgents(dir: string, baseDir: string = dir): Promise<MetadataItem[]> {
    const items: MetadataItem[] = [];
    const files = await fs.readdir(dir, { withFileTypes: true });

    for (const file of files) {
      const filePath = path.join(dir, file.name);
      
      if (file.isDirectory()) {
        const subItems = await this.scanAgents(filePath, baseDir);
        items.push(...subItems);
      } else if (file.name.endsWith('.md')) {
        const relativePath = path.relative(baseDir, filePath);
        const name = file.name.replace('.md', '');
        
        items.push({
          type: MetadataType.Agent,
          name,
          path: path.join('agents', relativePath),
          description: `Agent: ${name}`,
          category: path.dirname(relativePath) !== '.' ? path.dirname(relativePath) : undefined
        });
      }
    }

    return items;
  }

  async listAvailable(type?: MetadataType): Promise<MetadataItem[]> {
    if (!this.manifest) {
      throw new Error('No manifest loaded');
    }

    const items: MetadataItem[] = [];

    if (!type || type === MetadataType.Command) {
      items.push(...(this.manifest.items.command || []));
    }
    if (!type || type === MetadataType.Agent) {
      items.push(...(this.manifest.items.agent || []));
    }

    return items;
  }

  async install(
    type: MetadataType, 
    name: string, 
    tracker: UsageTracker,
    force: boolean = false
  ): Promise<{ path: string; hash: string } | null> {
    if (!this.repoPath || !this.git) {
      throw new Error('SyncManager not initialized');
    }

    const existing = tracker.getInstallation(type, name);
    if (existing && !force) {
      return null;
    }

    const item = await this.findItem(type, name);
    if (!item) {
      throw new Error(`${type} "${name}" not found in repository`);
    }

    const sourcePath = path.join(this.repoPath, item.path);
    const targetPath = await this.getInstallPath(type, name);

    await fs.ensureDir(path.dirname(targetPath));
    await fs.copyFile(sourcePath, targetPath);

    const content = await fs.readFile(targetPath, 'utf-8');
    const hash = crypto.createHash('sha256').update(content).digest('hex');

    await tracker.addInstallation({
      type,
      name,
      source: this.config.getRepository() || '',
      hash,
      path: targetPath
    });

    return { path: targetPath, hash };
  }

  private async findItem(type: MetadataType, name: string): Promise<MetadataItem | null> {
    const items = await this.listAvailable(type);
    return items.find(item => item.name === name) || null;
  }
  
  async getSourceFileHash(type: MetadataType, name: string): Promise<string | null> {
    if (!this.repoPath) {
      throw new Error('SyncManager not initialized');
    }
    
    const item = await this.findItem(type, name);
    if (!item) {
      return null;
    }
    
    const sourcePath = path.join(this.repoPath, item.path);
    if (!await fs.pathExists(sourcePath)) {
      return null;
    }
    
    const content = await fs.readFile(sourcePath, 'utf-8');
    return crypto.createHash('sha256').update(content).digest('hex');
  }
  
  async checkForUpdate(type: MetadataType, name: string, tracker: UsageTracker): Promise<boolean> {
    const installation = tracker.getInstallation(type, name);
    if (!installation) {
      return false;
    }
    
    const sourceHash = await this.getSourceFileHash(type, name);
    if (!sourceHash) {
      return false;
    }
    
    // If the file has been locally modified, compare with original hash
    // Otherwise compare with current hash
    const installedHash = installation.originalHash || installation.hash;
    return sourceHash !== installedHash;
  }

  private async getInstallPath(type: MetadataType, name: string): Promise<string> {
    const projectRoot = process.cwd();

    switch (type) {
      case MetadataType.Command:
        return path.join(projectRoot, '.claude', 'commands', `${name}.md`);
      case MetadataType.Agent:
        return path.join(projectRoot, '.claude', 'agents', `${name}.md`);
      default:
        throw new Error(`Unknown metadata type: ${type}`);
    }
  }

  async pushChanges(type: MetadataType, name: string, message: string, tracker: UsageTracker): Promise<string> {
    if (!this.git || !this.repoPath) {
      throw new Error('Git client not initialized');
    }

    // Check if the item exists in usage tracker
    const entry = tracker.getInstallation(type, name);
    if (!entry) {
      throw new Error(`${type} "${name}" is not installed`);
    }

    // Check if there are local modifications
    const isModified = await tracker.isModified(type, name);
    if (!isModified) {
      throw new Error(`No local changes detected for ${type} "${name}"`);
    }

    // Read the local file
    const localContent = await fs.readFile(entry.path, 'utf-8');
    
    // Determine the path in the repository
    const repoRelativePath = this.getRepoPath(type, name);
    const repoFilePath = path.join(this.repoPath, repoRelativePath);

    // Stash any existing changes in the repo
    const hasChanges = await this.git.hasLocalChanges();
    if (hasChanges) {
      await this.git.stashChanges('ccproject-push-stash');
    }

    try {
      // Create a new branch for the changes
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
      const branchName = `ccproject-${type}-${name}-${timestamp}`;
      
      // Ensure we're on the main branch
      await this.git.checkout(this.config.getBranch() || 'main');
      
      // Pull latest changes
      await this.git.pull();
      
      // Create and checkout new branch
      await this.git.createBranch(branchName);

      // Copy the local file to the repository
      await fs.ensureDir(path.dirname(repoFilePath));
      await fs.writeFile(repoFilePath, localContent);

      // Add and commit the changes
      await this.git.add(repoRelativePath);
      await this.git.commit(message || `Update ${type} "${name}"`);

      // Push to origin
      await this.git.pushWithUpstream('origin', branchName);

      // Get the remote URL for PR creation
      const remoteUrl = await this.git.getRemoteUrl();
      if (!remoteUrl) {
        throw new Error('Could not determine remote repository URL');
      }

      // Return information about how to create a PR
      return `Changes pushed to branch: ${branchName}\n` +
             `Remote repository: ${remoteUrl}\n` +
             `Create a pull request at: ${this.getPRUrl(remoteUrl, branchName)}`;

    } finally {
      // Restore stashed changes if any
      if (hasChanges) {
        await this.git.checkout(this.config.getBranch() || 'main');
        await this.git.stashPop();
      }
    }
  }

  async pushNew(type: MetadataType, filePath: string, name: string, message: string): Promise<string> {
    if (!this.git || !this.repoPath) {
      throw new Error('Git client not initialized');
    }

    // Check if file exists
    const fileExists = await fs.pathExists(filePath);
    if (!fileExists) {
      throw new Error(`File not found: ${filePath}`);
    }

    // Read the file content
    const content = await fs.readFile(filePath, 'utf-8');
    
    // Determine the path in the repository
    const repoRelativePath = this.getRepoPath(type, name);
    const repoFilePath = path.join(this.repoPath, repoRelativePath);

    // Check if file already exists in repo
    if (await fs.pathExists(repoFilePath)) {
      throw new Error(`${type} "${name}" already exists in the repository`);
    }

    // Stash any existing changes in the repo
    const hasChanges = await this.git.hasLocalChanges();
    if (hasChanges) {
      await this.git.stashChanges('ccproject-push-new-stash');
    }

    try {
      // Create a new branch for the changes
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
      const branchName = `ccproject-new-${type}-${name}-${timestamp}`;
      
      // Ensure we're on the main branch
      await this.git.checkout(this.config.getBranch() || 'main');
      
      // Pull latest changes
      await this.git.pull();
      
      // Create and checkout new branch
      await this.git.createBranch(branchName);

      // Copy the file to the repository
      await fs.ensureDir(path.dirname(repoFilePath));
      await fs.writeFile(repoFilePath, content);

      // Add and commit the changes
      await this.git.add(repoRelativePath);
      await this.git.commit(message || `Add new ${type} "${name}"`);

      // Push to origin
      await this.git.pushWithUpstream('origin', branchName);

      // Get the remote URL for PR creation
      const remoteUrl = await this.git.getRemoteUrl();
      if (!remoteUrl) {
        throw new Error('Could not determine remote repository URL');
      }

      // Return information about how to create a PR
      return `New ${type} pushed to branch: ${branchName}\n` +
             `Remote repository: ${remoteUrl}\n` +
             `Create a pull request at: ${this.getPRUrl(remoteUrl, branchName)}`;

    } finally {
      // Restore stashed changes if any
      if (hasChanges) {
        await this.git.checkout(this.config.getBranch() || 'main');
        await this.git.stashPop();
      }
    }
  }

  private getRepoPath(type: MetadataType, name: string): string {
    switch (type) {
      case MetadataType.Command:
        return path.join('commands', `${name}.md`);
      case MetadataType.Agent:
        return path.join('agents', `${name}.md`);
      default:
        throw new Error(`Unknown metadata type: ${type}`);
    }
  }


  async pushDelete(type: MetadataType, name: string, message: string): Promise<string> {
    return this.removeUpstream(type, name, message);
  }

  async removeUpstream(type: MetadataType, name: string, message: string): Promise<string> {
    if (!this.git || !this.repoPath) {
      throw new Error('Git client not initialized');
    }

    // Check if the file exists in the repository
    const item = await this.findItem(type, name);
    if (!item) {
      throw new Error(`${type} "${name}" not found in repository`);
    }

    const repoRelativePath = this.getRepoPath(type, name);
    const repoFilePath = path.join(this.repoPath, repoRelativePath);

    // Verify file exists
    if (!await fs.pathExists(repoFilePath)) {
      throw new Error(`File not found in repository: ${repoRelativePath}`);
    }

    // Stash any existing changes in the repo
    const hasChanges = await this.git.hasLocalChanges();
    if (hasChanges) {
      await this.git.stashChanges('ccproject-remove-upstream-stash');
    }

    try {
      // Create a new branch for the removal
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
      const branchName = `ccproject-remove-${type}-${name}-${timestamp}`;
      
      // Ensure we're on the main branch
      await this.git.checkout(this.config.getBranch() || 'main');
      
      // Pull latest changes
      await this.git.pull();
      
      // Create and checkout new branch
      await this.git.createBranch(branchName);

      // Remove the file
      await fs.remove(repoFilePath);

      // Add and commit the changes
      await this.git.add(repoRelativePath);
      await this.git.commit(message || `Remove ${type} "${name}"`);

      // Push to origin
      await this.git.pushWithUpstream('origin', branchName);

      // Get the remote URL for PR creation
      const remoteUrl = await this.git.getRemoteUrl();
      if (!remoteUrl) {
        throw new Error('Could not determine remote repository URL');
      }

      // Return information about how to create a PR
      return `File removal pushed to branch: ${branchName}\n` +
             `Remote repository: ${remoteUrl}\n` +
             `Create a pull request at: ${this.getPRUrl(remoteUrl, branchName)}`;

    } finally {
      // Restore stashed changes if any
      if (hasChanges) {
        await this.git.checkout(this.config.getBranch() || 'main');
        await this.git.stashPop();
      }
    }
  }

  private getPRUrl(remoteUrl: string, branchName: string): string {
    // Handle different Git providers
    if (remoteUrl.includes('github.com')) {
      const match = remoteUrl.match(/github\.com[:/](.+?)\/(.+?)(\.git)?$/);
      if (match) {
        const [, owner, repo] = match;
        return `https://github.com/${owner}/${repo}/compare/${this.config.getBranch() || 'main'}...${branchName}?expand=1`;
      }
    } else if (remoteUrl.includes('gitlab.com')) {
      const match = remoteUrl.match(/gitlab\.com[:/](.+?)\/(.+?)(\.git)?$/);
      if (match) {
        const [, owner, repo] = match;
        return `https://gitlab.com/${owner}/${repo}/-/merge_requests/new?merge_request[source_branch]=${branchName}`;
      }
    }
    
    // Generic response for other providers
    return `Please create a pull/merge request from branch "${branchName}" to "${this.config.getBranch() || 'main'}"`;
  }
}