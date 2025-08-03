export interface MetadataBase {
  name: string;
  description?: string;
  version?: string;
  author?: string;
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export enum MetadataType {
  Command = 'command',
  Agent = 'agent'
}

export interface RepositoryManifest {
  version: string;
  name: string;
  description: string;
  items: {
    [K in MetadataType]?: MetadataItem[];
  };
}

export interface MetadataItem extends MetadataBase {
  type: MetadataType;
  path: string;
  category?: string;
}