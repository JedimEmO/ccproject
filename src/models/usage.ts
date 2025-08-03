import { MetadataType } from './metadata';

export interface UsageEntry {
  type: MetadataType;
  name: string;
  source: string;
  hash: string;
  path: string;
  installed: string;
  modified?: boolean;
  originalHash?: string;
}

export interface CCUsageFile {
  version: string;
  installations: UsageEntry[];
}