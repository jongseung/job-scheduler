import type { JobPlugin, PluginMetadata, PluginConfig } from '@job-scheduler/core';
import type { PluginRuntime, PythonPluginManifest } from '@job-scheduler/core';

export interface RegisteredPlugin {
  runtime: PluginRuntime;
  metadata: PluginMetadata;
  /** For Node.js plugins — the actual plugin instance */
  instance?: JobPlugin;
  /** For Python plugins — path to entrypoint script */
  entrypoint?: string;
  /** For Python plugins — directory containing the plugin */
  pluginDir?: string;
}

/**
 * Plugin registry — stores loaded and initialized plugins by name.
 * Supports both TypeScript (Node.js) and Python plugins.
 */
export class PluginRegistry {
  private plugins = new Map<string, RegisteredPlugin>();

  async registerNode(plugin: JobPlugin, config: PluginConfig): Promise<void> {
    const meta = plugin.metadata();

    if (this.plugins.has(meta.name)) {
      throw new Error(`Plugin "${meta.name}" is already registered`);
    }

    if (plugin.initialize) {
      await plugin.initialize(config);
    }

    this.plugins.set(meta.name, {
      runtime: 'node',
      metadata: meta,
      instance: plugin,
    });
  }

  registerPython(manifest: PythonPluginManifest, entrypoint: string, pluginDir: string): void {
    if (this.plugins.has(manifest.name)) {
      throw new Error(`Plugin "${manifest.name}" is already registered`);
    }

    this.plugins.set(manifest.name, {
      runtime: 'python',
      metadata: {
        name: manifest.name,
        version: manifest.version,
        description: manifest.description,
        parameterSchema: manifest.parameterSchema as unknown as PluginMetadata['parameterSchema'],
      },
      entrypoint,
      pluginDir,
    });
  }

  get(name: string): RegisteredPlugin | undefined {
    return this.plugins.get(name);
  }

  has(name: string): boolean {
    return this.plugins.has(name);
  }

  getAll(): Map<string, RegisteredPlugin> {
    return new Map(this.plugins);
  }

  getAllMetadata(): (PluginMetadata & { runtime: PluginRuntime })[] {
    return Array.from(this.plugins.values()).map((p) => ({
      ...p.metadata,
      runtime: p.runtime,
    }));
  }

  async cleanup(): Promise<void> {
    for (const [name, plugin] of this.plugins) {
      if (plugin.runtime === 'node' && plugin.instance?.cleanup) {
        try {
          await plugin.instance.cleanup();
        } catch (err) {
          console.error(`Plugin "${name}" cleanup failed:`, err);
        }
      }
    }
    this.plugins.clear();
  }
}
