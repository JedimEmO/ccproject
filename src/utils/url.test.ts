import { expandRepositoryUrl, isValidRepositoryUrl, parseRepositoryUrl } from './url';

describe('URL utilities', () => {
  describe('expandRepositoryUrl', () => {
    it('should expand GitHub shorthand', () => {
      expect(expandRepositoryUrl('github:user/repo')).toBe('https://github.com/user/repo.git');
      expect(expandRepositoryUrl('gh:user/repo')).toBe('https://github.com/user/repo.git');
    });

    it('should expand GitLab shorthand', () => {
      expect(expandRepositoryUrl('gitlab:user/repo')).toBe('https://gitlab.com/user/repo.git');
      expect(expandRepositoryUrl('gl:user/repo')).toBe('https://gitlab.com/user/repo.git');
    });

    it('should expand Bitbucket shorthand', () => {
      expect(expandRepositoryUrl('bitbucket:user/repo')).toBe('https://bitbucket.org/user/repo.git');
      expect(expandRepositoryUrl('bb:user/repo')).toBe('https://bitbucket.org/user/repo.git');
    });

    it('should return full URLs unchanged', () => {
      expect(expandRepositoryUrl('https://github.com/user/repo.git')).toBe('https://github.com/user/repo.git');
      expect(expandRepositoryUrl('git@github.com:user/repo.git')).toBe('git@github.com:user/repo.git');
    });

    it('should handle URLs without .git extension', () => {
      expect(expandRepositoryUrl('github:user/repo.git')).toBe('https://github.com/user/repo.git');
    });
  });

  describe('isValidRepositoryUrl', () => {
    it('should validate shorthand URLs', () => {
      expect(isValidRepositoryUrl('github:user/repo')).toBe(true);
      expect(isValidRepositoryUrl('gitlab:user/repo')).toBe(true);
      expect(isValidRepositoryUrl('bitbucket:user/repo')).toBe(true);
    });

    it('should validate full URLs', () => {
      expect(isValidRepositoryUrl('https://github.com/user/repo.git')).toBe(true);
      expect(isValidRepositoryUrl('https://github.com/user/repo')).toBe(true);
      expect(isValidRepositoryUrl('git@github.com:user/repo.git')).toBe(true);
    });

    it('should reject invalid URLs', () => {
      expect(isValidRepositoryUrl('not-a-url')).toBe(false);
      expect(isValidRepositoryUrl('')).toBe(false);
    });
  });

  describe('parseRepositoryUrl', () => {
    it('should parse GitHub URLs', () => {
      expect(parseRepositoryUrl('github:user/repo')).toEqual({ user: 'user', repo: 'repo' });
      expect(parseRepositoryUrl('https://github.com/user/repo.git')).toEqual({ user: 'user', repo: 'repo' });
      expect(parseRepositoryUrl('git@github.com:user/repo.git')).toEqual({ user: 'user', repo: 'repo' });
    });

    it('should parse GitLab URLs', () => {
      expect(parseRepositoryUrl('gitlab:user/repo')).toEqual({ user: 'user', repo: 'repo' });
      expect(parseRepositoryUrl('https://gitlab.com/user/repo.git')).toEqual({ user: 'user', repo: 'repo' });
    });

    it('should parse Bitbucket URLs', () => {
      expect(parseRepositoryUrl('bitbucket:user/repo')).toEqual({ user: 'user', repo: 'repo' });
      expect(parseRepositoryUrl('https://bitbucket.org/user/repo.git')).toEqual({ user: 'user', repo: 'repo' });
    });

    it('should return null for invalid URLs', () => {
      expect(parseRepositoryUrl('not-a-url')).toBeNull();
      expect(parseRepositoryUrl('')).toBeNull();
    });
  });
});