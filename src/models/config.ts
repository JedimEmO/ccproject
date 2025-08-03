export interface CCProjectConfig {
  repository?: string;
  branch?: string;
  autoSync?: boolean;
  cachePath?: string;
}

export interface UserConfig extends CCProjectConfig {
  defaultRepository?: string;
  repositories?: Record<string, RepositoryConfig>;
}

export interface ProjectConfig extends CCProjectConfig {
  ignorePatterns?: string[];
}

export interface RepositoryConfig {
  url: string;
  branch?: string;
  name?: string;
  description?: string;
}