import { ConfigManager } from './core/config';
import { UsageTracker } from './core/tracker';
import { MetadataType } from './models/metadata';

describe('ccproject', () => {
  describe('ConfigManager', () => {
    it('should create a config manager instance', () => {
      const config = new ConfigManager();
      expect(config).toBeDefined();
    });
  });

  describe('UsageTracker', () => {
    it('should create a usage tracker instance', () => {
      const tracker = new UsageTracker();
      expect(tracker).toBeDefined();
    });
  });

  describe('MetadataType', () => {
    it('should have correct metadata types', () => {
      expect(MetadataType.Command).toBe('command');
      expect(MetadataType.Agent).toBe('agent');
    });
  });
});