import path from 'path';
import fs from 'fs';
import type { JobPlugin, PluginConfig, PythonPluginManifest } from '@job-scheduler/core';
import { PluginRegistry } from './registry';

/**
 * Loads plugins from a directory and registers them.
 *
 * Supports two plugin formats:
 * - TypeScript/JS: directory with index.js exporting a JobPlugin
 * - Python: directory with plugin.json (runtime: "python") + entrypoint script
 */
export class PluginLoader {
  constructor(
    private registry: PluginRegistry,
    private config: PluginConfig,
  ) {}

  async loadFromDirectory(pluginsDir: string): Promise<string[]> {
    if (!fs.existsSync(pluginsDir)) {
      console.warn(`Plugins directory not found: ${pluginsDir}`);
      return [];
    }

    const loaded: string[] = [];
    const entries = fs.readdirSync(pluginsDir, { withFileTypes: true });

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;

      const fullPath = path.join(pluginsDir, entry.name);

      try {
        const manifestPath = path.join(fullPath, 'plugin.json');

        if (fs.existsSync(manifestPath)) {
          // Check if it's a Python plugin
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));

          if (manifest.runtime === 'python') {
            const name = await this.loadPythonPlugin(fullPath, manifest);
            loaded.push(name);
            continue;
          }
        }

        // Otherwise try to load as Node.js plugin
        const indexPath = path.join(fullPath, 'index.js');
        if (fs.existsSync(indexPath)) {
          const name = await this.loadNodePlugin(fullPath);
          loaded.push(name);
        } else {
          console.warn(`Plugin directory "${entry.name}" has no index.js or plugin.json, skipping`);
        }
      } catch (err) {
        console.error(`Failed to load plugin "${entry.name}":`, err);
      }
    }

    return loaded;
  }

  private async loadNodePlugin(pluginPath: string): Promise<string> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require(pluginPath);
    const plugin: JobPlugin = mod.default || mod.createPlugin?.() || mod;

    this.validateNodePlugin(plugin, path.basename(pluginPath));
    await this.registry.registerNode(plugin, this.config);
    return plugin.metadata().name;
  }

  private async loadPythonPlugin(pluginDir: string, manifest: PythonPluginManifest): Promise<string> {
    this.validatePythonManifest(manifest, path.basename(pluginDir));

    const entrypoint = path.join(pluginDir, manifest.entrypoint);
    if (!fs.existsSync(entrypoint)) {
      throw new Error(`Python plugin "${manifest.name}" entrypoint not found: ${manifest.entrypoint}`);
    }

    this.registry.registerPython(manifest, entrypoint, pluginDir);
    return manifest.name;
  }

  private validateNodePlugin(plugin: JobPlugin, dirName: string): void {
    if (typeof plugin.metadata !== 'function') {
      throw new Error(`Plugin "${dirName}" must implement metadata()`);
    }
    if (typeof plugin.execute !== 'function') {
      throw new Error(`Plugin "${dirName}" must implement execute()`);
    }
    const meta = plugin.metadata();
    if (!meta.name || !meta.version) {
      throw new Error(`Plugin "${dirName}" metadata must include name and version`);
    }
    if (!meta.parameterSchema || meta.parameterSchema.type !== 'object') {
      throw new Error(`Plugin "${dirName}" must define a parameterSchema with type "object"`);
    }
  }

  private validatePythonManifest(manifest: PythonPluginManifest, dirName: string): void {
    if (!manifest.name || !manifest.version) {
      throw new Error(`Python plugin "${dirName}" manifest must include name and version`);
    }
    if (!manifest.entrypoint) {
      throw new Error(`Python plugin "${dirName}" manifest must include entrypoint`);
    }
    if (!manifest.parameterSchema) {
      throw new Error(`Python plugin "${dirName}" manifest must include parameterSchema`);
    }
  }
}
