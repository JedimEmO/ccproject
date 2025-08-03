import { MetadataBase } from './metadata';

export interface CommandFrontmatter {
  'allowed-tools'?: string;
  description?: string;
  model?: string;
  temperature?: number;
  'max-tokens'?: number;
}

export interface Command extends MetadataBase {
  content: string;
  frontmatter?: CommandFrontmatter;
  namespace?: string;
  arguments?: string[];
}

export interface CommandFile {
  name: string;
  path: string;
  content: string;
  frontmatter?: CommandFrontmatter;
}

export function parseCommandName(filename: string): { name: string; namespace?: string } {
  const nameWithoutExt = filename.replace(/\.md$/, '');
  const parts = nameWithoutExt.split(':');
  
  if (parts.length === 2) {
    return { namespace: parts[0], name: parts[1] };
  }
  
  return { name: nameWithoutExt };
}