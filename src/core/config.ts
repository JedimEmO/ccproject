import fs from 'fs-extra';
import path from 'path';
import os from 'os';
import { UserConfig, ProjectConfig, CCProjectConfig } from '../models/config';

export class ConfigManager {
  private static readonly USER_CONFIG_DIR = path.join(os.homedir(), '.ccproject');
  private static readonly USER_CONFIG_FILE = 'config.json';
  private static readonly PROJECT_CONFIG_FILE = '.ccproject.json';
  private static readonly DEFAULT_CACHE_DIR = 'cache';

  private userConfig: UserConfig | null = null;
  private projectConfig: ProjectConfig | null = null;
  private projectRoot: string;

  constructor(projectRoot: string = process.cwd()) {
    this.projectRoot = projectRoot;
  }

  async loadConfigs(): Promise<void> {
    await this.loadUserConfig();
    await this.loadProjectConfig();
  }

  async loadUserConfig(): Promise<UserConfig | null> {
    const configPath = path.join(ConfigManager.USER_CONFIG_DIR, ConfigManager.USER_CONFIG_FILE);
    
    if (await fs.pathExists(configPath)) {
      try {
        this.userConfig = await fs.readJson(configPath);
        return this.userConfig;
      } catch (error) {
        console.warn('Failed to load user config:', error);
      }
    }
    
    return null;
  }

  async loadProjectConfig(): Promise<ProjectConfig | null> {
    const configPath = path.join(this.projectRoot, ConfigManager.PROJECT_CONFIG_FILE);
    
    if (await fs.pathExists(configPath)) {
      try {
        this.projectConfig = await fs.readJson(configPath);
        return this.projectConfig;
      } catch (error) {
        console.warn('Failed to load project config:', error);
      }
    }
    
    return null;
  }

  async saveUserConfig(config: UserConfig): Promise<void> {
    const configPath = path.join(ConfigManager.USER_CONFIG_DIR, ConfigManager.USER_CONFIG_FILE);
    await fs.ensureDir(ConfigManager.USER_CONFIG_DIR);
    await fs.writeJson(configPath, config, { spaces: 2 });
    this.userConfig = config;
  }

  async saveProjectConfig(config: ProjectConfig): Promise<void> {
    const configPath = path.join(this.projectRoot, ConfigManager.PROJECT_CONFIG_FILE);
    await fs.writeJson(configPath, config, { spaces: 2 });
    this.projectConfig = config;
  }

  getEffectiveConfig(): CCProjectConfig {
    return {
      ...this.userConfig,
      ...this.projectConfig,
      cachePath: this.getCachePath()
    };
  }

  getRepository(): string | undefined {
    return this.projectConfig?.repository || this.userConfig?.defaultRepository;
  }

  getBranch(): string {
    return this.projectConfig?.branch || this.userConfig?.branch || 'main';
  }

  getCachePath(): string {
    const cachePath = this.projectConfig?.cachePath || 
                     this.userConfig?.cachePath || 
                     path.join(ConfigManager.USER_CONFIG_DIR, ConfigManager.DEFAULT_CACHE_DIR);
    
    return path.isAbsolute(cachePath) ? cachePath : path.join(this.projectRoot, cachePath);
  }

  async ensureCacheDir(): Promise<string> {
    const cachePath = this.getCachePath();
    await fs.ensureDir(cachePath);
    return cachePath;
  }

  getRepositoryConfig(repoName: string) {
    return this.userConfig?.repositories?.[repoName];
  }

  async addRepository(name: string, url: string, branch?: string): Promise<void> {
    if (!this.userConfig) {
      this.userConfig = {};
    }
    
    if (!this.userConfig.repositories) {
      this.userConfig.repositories = {};
    }
    
    this.userConfig.repositories[name] = { url, branch };
    await this.saveUserConfig(this.userConfig);
  }
}