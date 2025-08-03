/**
 * Expand shorthand repository URLs to full URLs
 * Supports:
 * - github:user/repo -> https://github.com/user/repo.git
 * - gh:user/repo -> https://github.com/user/repo.git
 * - gitlab:user/repo -> https://gitlab.com/user/repo.git
 * - gl:user/repo -> https://gitlab.com/user/repo.git
 * - bitbucket:user/repo -> https://bitbucket.org/user/repo.git
 * - bb:user/repo -> https://bitbucket.org/user/repo.git
 */
export function expandRepositoryUrl(url: string): string {
  // If it's already a full URL, return as-is
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('git@')) {
    return url;
  }

  // Match shorthand patterns
  const shorthandPattern = /^(github|gh|gitlab|gl|bitbucket|bb):(.+)$/;
  const match = url.match(shorthandPattern);

  if (!match) {
    // Not a recognized shorthand, return as-is
    return url;
  }

  const [, provider, repoPath] = match;
  
  // Map providers to their domains
  const providerMap: Record<string, string> = {
    'github': 'github.com',
    'gh': 'github.com',
    'gitlab': 'gitlab.com',
    'gl': 'gitlab.com',
    'bitbucket': 'bitbucket.org',
    'bb': 'bitbucket.org'
  };

  const domain = providerMap[provider.toLowerCase()];
  if (!domain) {
    return url;
  }

  // Ensure the repo path doesn't already have .git extension
  const cleanRepoPath = repoPath.replace(/\.git$/, '');
  
  return `https://${domain}/${cleanRepoPath}.git`;
}

/**
 * Validate repository URL or shorthand
 */
export function isValidRepositoryUrl(url: string): boolean {
  const expanded = expandRepositoryUrl(url);
  
  // Check if it's a valid git URL pattern
  const gitUrlPattern = /^(https?:\/\/|git@)[\w.-]+[/:].+\.git$/;
  const httpUrlPattern = /^https?:\/\/[\w.-]+\/.+$/;
  
  return gitUrlPattern.test(expanded) || httpUrlPattern.test(expanded);
}

/**
 * Extract user and repo name from various URL formats
 */
export function parseRepositoryUrl(url: string): { user: string; repo: string } | null {
  const expanded = expandRepositoryUrl(url);
  
  // Try different patterns
  const patterns = [
    // https://github.com/user/repo.git
    /https?:\/\/[\w.-]+\/([^/]+)\/([^/]+?)(?:\.git)?$/,
    // git@github.com:user/repo.git
    /git@[\w.-]+:([^/]+)\/([^/]+?)(?:\.git)?$/,
  ];

  for (const pattern of patterns) {
    const match = expanded.match(pattern);
    if (match) {
      return {
        user: match[1],
        repo: match[2]
      };
    }
  }

  return null;
}