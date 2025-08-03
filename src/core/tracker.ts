import fs from 'fs-extra';
import path from 'path';
import { CCUsageFile, UsageEntry } from '../models/usage';
import { MetadataType } from '../models/metadata';
import crypto from 'crypto';

export class UsageTracker {
  private static readonly USAGE_FILE = '.ccusage';
  private static readonly VERSION = '1.0.0';
  
  private projectRoot: string;
  private usageFilePath: string;
  private usage: CCUsageFile;

  constructor(projectRoot: string = process.cwd()) {
    this.projectRoot = projectRoot;
    this.usageFilePath = path.join(projectRoot, UsageTracker.USAGE_FILE);
    this.usage = {
      version: UsageTracker.VERSION,
      installations: []
    };
  }

  async load(): Promise<void> {
    if (await fs.pathExists(this.usageFilePath)) {
      try {
        this.usage = await fs.readJson(this.usageFilePath);
      } catch (error) {
        console.warn('Failed to load usage file, creating new one:', error);
        await this.save();
      }
    }
  }

  async save(): Promise<void> {
    await fs.writeJson(this.usageFilePath, this.usage, { spaces: 2 });
  }

  async addInstallation(entry: Omit<UsageEntry, 'installed'>): Promise<void> {
    const existingIndex = this.usage.installations.findIndex(
      i => i.type === entry.type && i.name === entry.name
    );

    const newEntry: UsageEntry = {
      ...entry,
      installed: new Date().toISOString()
    };

    if (existingIndex >= 0) {
      this.usage.installations[existingIndex] = newEntry;
    } else {
      this.usage.installations.push(newEntry);
    }

    await this.save();
  }

  async removeInstallation(type: MetadataType, name: string): Promise<boolean> {
    const initialLength = this.usage.installations.length;
    this.usage.installations = this.usage.installations.filter(
      i => !(i.type === type && i.name === name)
    );

    if (this.usage.installations.length < initialLength) {
      await this.save();
      return true;
    }

    return false;
  }

  getInstallation(type: MetadataType, name: string): UsageEntry | undefined {
    return this.usage.installations.find(
      i => i.type === type && i.name === name
    );
  }

  getInstallations(): UsageEntry[] {
    return [...this.usage.installations];
  }

  getInstallationsByType(type: MetadataType): UsageEntry[] {
    return this.usage.installations.filter(i => i.type === type);
  }

  async checkFileModification(entry: UsageEntry): Promise<boolean> {
    const filePath = path.join(this.projectRoot, entry.path);
    
    if (!await fs.pathExists(filePath)) {
      return false;
    }

    const content = await fs.readFile(filePath, 'utf-8');
    const currentHash = crypto.createHash('sha256').update(content).digest('hex');
    
    return currentHash !== entry.hash;
  }

  async markAsModified(type: MetadataType, name: string): Promise<void> {
    const entry = this.getInstallation(type, name);
    
    if (entry && !entry.modified) {
      entry.modified = true;
      entry.originalHash = entry.hash;
      
      const filePath = path.join(this.projectRoot, entry.path);
      const content = await fs.readFile(filePath, 'utf-8');
      entry.hash = crypto.createHash('sha256').update(content).digest('hex');
      
      await this.save();
    }
  }

  async getModifiedInstallations(): Promise<UsageEntry[]> {
    const modified: UsageEntry[] = [];
    
    for (const entry of this.usage.installations) {
      if (await this.checkFileModification(entry)) {
        modified.push(entry);
      }
    }
    
    return modified;
  }

  async getInstallationPath(type: MetadataType, name: string): Promise<string | undefined> {
    const entry = this.getInstallation(type, name);
    return entry ? path.join(this.projectRoot, entry.path) : undefined;
  }

  async isModified(type: MetadataType, name: string): Promise<boolean> {
    const entry = this.getInstallation(type, name);
    if (!entry) {
      return false;
    }
    
    return await this.checkFileModification(entry);
  }
}