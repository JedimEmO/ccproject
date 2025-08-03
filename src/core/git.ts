import simpleGit, { SimpleGit, SimpleGitOptions } from 'simple-git';
import path from 'path';
import fs from 'fs-extra';
import crypto from 'crypto';

export interface GitOptions {
  baseDir?: string;
  binary?: string;
  maxConcurrentProcesses?: number;
}

export class GitClient {
  private git: SimpleGit;
  private repoPath: string;

  constructor(repoPath: string, options?: GitOptions) {
    this.repoPath = repoPath;
    const gitOptions: Partial<SimpleGitOptions> = {
      baseDir: repoPath,
      ...options
    };
    this.git = simpleGit(gitOptions);
  }

  async clone(repoUrl: string, targetPath?: string): Promise<void> {
    const clonePath = targetPath || this.repoPath;
    await fs.ensureDir(path.dirname(clonePath));
    await this.git.clone(repoUrl, clonePath);
  }

  async pull(remote = 'origin', branch = 'main'): Promise<void> {
    await this.git.pull(remote, branch);
  }

  async fetch(remote = 'origin'): Promise<void> {
    await this.git.fetch(remote);
  }

  async checkout(branch: string): Promise<void> {
    await this.git.checkout(branch);
  }

  async getCurrentCommitHash(): Promise<string> {
    const result = await this.git.revparse(['HEAD']);
    return result.trim();
  }

  async getFileHash(filePath: string): Promise<string> {
    const content = await fs.readFile(path.join(this.repoPath, filePath), 'utf-8');
    return crypto.createHash('sha256').update(content).digest('hex');
  }

  async hasLocalChanges(): Promise<boolean> {
    const status = await this.git.status();
    return status.files.length > 0;
  }

  async getChangedFiles(): Promise<string[]> {
    const status = await this.git.status();
    return status.files.map(file => file.path);
  }

  async add(files: string | string[]): Promise<void> {
    await this.git.add(files);
  }

  async commit(message: string): Promise<void> {
    await this.git.commit(message);
  }

  async push(remote = 'origin', branch = 'main'): Promise<void> {
    await this.git.push(remote, branch);
  }

  async isValidRepo(): Promise<boolean> {
    try {
      await this.git.status();
      return true;
    } catch {
      return false;
    }
  }

  async getRemoteUrl(remote = 'origin'): Promise<string | null> {
    try {
      const remotes = await this.git.getRemotes(true);
      const origin = remotes.find(r => r.name === remote);
      return origin?.refs.fetch || null;
    } catch {
      return null;
    }
  }

  async getCurrentBranch(): Promise<string> {
    const status = await this.git.status();
    return status.current || 'main';
  }

  async createBranch(branchName: string): Promise<void> {
    await this.git.checkoutLocalBranch(branchName);
  }

  async branchExists(branchName: string): Promise<boolean> {
    try {
      const branches = await this.git.branchLocal();
      return branches.all.includes(branchName);
    } catch {
      return false;
    }
  }

  async listBranches(): Promise<string[]> {
    const branches = await this.git.branchLocal();
    return branches.all;
  }

  async addRemote(name: string, url: string): Promise<void> {
    await this.git.addRemote(name, url);
  }

  async pushWithUpstream(remote: string, branch: string): Promise<void> {
    await this.git.push(remote, branch, ['--set-upstream']);
  }

  async stashChanges(message?: string): Promise<void> {
    if (message) {
      await this.git.stash(['push', '-m', message]);
    } else {
      await this.git.stash();
    }
  }

  async stashPop(): Promise<void> {
    await this.git.stash(['pop']);
  }
}