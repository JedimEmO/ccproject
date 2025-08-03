import { parseRepositoryUrl } from './url';

/**
 * Format a repository URL for display
 * Converts full URLs to shorthand when possible
 */
export function formatRepositoryUrl(url: string): string {
  if (!url) return '';
  
  // Try to parse the URL
  const parsed = parseRepositoryUrl(url);
  if (!parsed) return url;
  
  // Check if it's a GitHub URL
  if (url.includes('github.com')) {
    return `github:${parsed.user}/${parsed.repo}`;
  }
  
  // Check if it's a GitLab URL
  if (url.includes('gitlab.com')) {
    return `gitlab:${parsed.user}/${parsed.repo}`;
  }
  
  // Check if it's a Bitbucket URL
  if (url.includes('bitbucket.org')) {
    return `bitbucket:${parsed.user}/${parsed.repo}`;
  }
  
  // Return original URL if not a recognized provider
  return url;
}