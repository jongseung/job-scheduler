import path from 'path';
import fs from 'fs';
import type { FastifyInstance } from 'fastify';
import type { PluginRegistry } from '../../plugins/registry';
import type { PluginLoader } from '../../plugins/loader';
import type { PythonPluginManifest } from '@job-scheduler/core';

interface Deps {
  pluginRegistry: PluginRegistry;
  pluginLoader: PluginLoader;
  userPluginsDir: string;
}

interface PluginUploadBody {
  pluginJson: string;
  mainPy: string;
  requirements?: string;
}

const pluginUploadSchema = {
  body: {
    type: 'object',
    required: ['pluginJson', 'mainPy'],
    properties: {
      pluginJson: { type: 'string', minLength: 1 },
      mainPy: { type: 'string', minLength: 1 },
      requirements: { type: 'string' },
    },
  },
};

export function registerPluginRoutes(app: FastifyInstance, deps: Deps): void {
  const { pluginRegistry, pluginLoader, userPluginsDir } = deps;

  // List available plugins with their parameter schemas
  app.get('/api/plugins', async () => {
    return pluginRegistry.getAllMetadata();
  });

  // Get single plugin detail (full metadata including parameterSchema)
  app.get<{ Params: { name: string } }>('/api/plugins/:name', async (req, reply) => {
    const plugin = pluginRegistry.get(req.params.name);
    if (!plugin) return reply.status(404).send({ error: `Plugin "${req.params.name}" not found` });
    return { ...plugin.metadata, runtime: plugin.runtime };
  });

  // Get plugin source code (for editing Python plugins)
  app.get<{ Params: { name: string } }>('/api/plugins/:name/source', async (req, reply) => {
    const plugin = pluginRegistry.get(req.params.name);
    if (!plugin) return reply.status(404).send({ error: `Plugin "${req.params.name}" not found` });
    if (plugin.runtime !== 'python' || !plugin.pluginDir) {
      return reply.status(400).send({ error: 'Source code is only available for Python plugins' });
    }

    const pluginJsonPath = path.join(plugin.pluginDir, 'plugin.json');
    const entrypoint = plugin.entrypoint ? path.basename(plugin.entrypoint) : 'main.py';
    const mainPyPath = path.join(plugin.pluginDir, entrypoint);
    const reqPath = path.join(plugin.pluginDir, 'requirements.txt');

    const result: Record<string, string> = {};
    try { result.pluginJson = fs.readFileSync(pluginJsonPath, 'utf-8'); } catch { result.pluginJson = '{}'; }
    try { result.mainPy = fs.readFileSync(mainPyPath, 'utf-8'); } catch { result.mainPy = ''; }
    try { result.requirements = fs.readFileSync(reqPath, 'utf-8'); } catch { result.requirements = ''; }

    return result;
  });

  // Upload a new Python plugin (JSON body with file contents as strings)
  app.post<{ Body: PluginUploadBody }>(
    '/api/plugins/upload',
    { schema: pluginUploadSchema },
    async (req, reply) => {
      const { pluginJson, mainPy, requirements } = req.body;

      // 1. Parse and validate plugin.json
      let manifest: PythonPluginManifest;
      try {
        manifest = JSON.parse(pluginJson) as PythonPluginManifest;
      } catch {
        return reply.status(400).send({ error: 'Invalid plugin.json: must be valid JSON' });
      }

      if (!manifest.name || typeof manifest.name !== 'string') {
        return reply.status(400).send({ error: 'plugin.json must include a "name" field' });
      }
      if (!manifest.version || typeof manifest.version !== 'string') {
        return reply.status(400).send({ error: 'plugin.json must include a "version" field' });
      }
      if (manifest.runtime !== 'python') {
        return reply.status(400).send({ error: 'plugin.json must have runtime: "python"' });
      }
      if (!manifest.entrypoint || typeof manifest.entrypoint !== 'string') {
        return reply.status(400).send({ error: 'plugin.json must include an "entrypoint" field' });
      }

      // 2. Sanitize name — alphanumeric + hyphens only, no path traversal
      if (!/^[a-z0-9][a-z0-9-]*$/.test(manifest.name)) {
        return reply
          .status(400)
          .send({ error: 'Plugin name must match pattern: lowercase alphanumeric and hyphens, starting with a letter or digit' });
      }

      // 3. Check name uniqueness
      if (pluginRegistry.has(manifest.name)) {
        return reply.status(409).send({ error: `Plugin "${manifest.name}" is already registered` });
      }

      // 4. Create plugin directory
      const pluginDir = path.join(userPluginsDir, manifest.name);
      try {
        fs.mkdirSync(pluginDir, { recursive: true });
      } catch (err) {
        return reply.status(500).send({ error: `Failed to create plugin directory: ${err instanceof Error ? err.message : String(err)}` });
      }

      // 5. Write files
      try {
        fs.writeFileSync(path.join(pluginDir, 'plugin.json'), pluginJson, 'utf-8');
        fs.writeFileSync(path.join(pluginDir, manifest.entrypoint), mainPy, 'utf-8');
        if (requirements !== undefined && requirements !== '') {
          fs.writeFileSync(path.join(pluginDir, 'requirements.txt'), requirements, 'utf-8');
        }
      } catch (err) {
        // Clean up on write failure
        try { fs.rmSync(pluginDir, { recursive: true, force: true }); } catch { /* ignore */ }
        return reply.status(500).send({ error: `Failed to write plugin files: ${err instanceof Error ? err.message : String(err)}` });
      }

      // 6. Load plugin via PluginLoader (which calls registry.registerPython internally)
      try {
        await pluginLoader.loadFromDirectory(userPluginsDir);
      } catch (err) {
        // Clean up on load failure
        try { fs.rmSync(pluginDir, { recursive: true, force: true }); } catch { /* ignore */ }
        return reply.status(500).send({ error: `Failed to load plugin: ${err instanceof Error ? err.message : String(err)}` });
      }

      // 7. Return new plugin metadata
      const registered = pluginRegistry.get(manifest.name);
      if (!registered) {
        return reply.status(500).send({ error: 'Plugin was written but could not be retrieved from registry' });
      }
      return reply.status(201).send({ ...registered.metadata, runtime: registered.runtime });
    },
  );

  // Delete a user plugin
  app.delete<{ Params: { name: string } }>('/api/plugins/:name', async (req, reply) => {
    const { name } = req.params;

    // 1. Check plugin exists
    const plugin = pluginRegistry.get(name);
    if (!plugin) {
      return reply.status(404).send({ error: `Plugin "${name}" not found` });
    }

    // 2. Verify it's in the user plugins directory (not a built-in)
    const expectedDir = path.join(userPluginsDir, name);
    const actualDir = plugin.pluginDir;
    if (!actualDir || path.resolve(actualDir) !== path.resolve(expectedDir)) {
      return reply.status(403).send({ error: `Plugin "${name}" is a built-in plugin and cannot be deleted` });
    }

    // 3. Cleanup node plugin if it has cleanup
    if (plugin.runtime === 'node' && plugin.instance?.cleanup) {
      try {
        await plugin.instance.cleanup();
      } catch (err) {
        console.error(`Cleanup failed for plugin "${name}":`, err);
      }
    }

    // 4. Remove from registry (no public remove method — access internal map via cast)
    (pluginRegistry as unknown as { plugins: Map<string, unknown> }).plugins.delete(name);

    // 5. Delete directory from disk
    try {
      fs.rmSync(expectedDir, { recursive: true, force: true });
    } catch (err) {
      return reply.status(500).send({ error: `Failed to delete plugin directory: ${err instanceof Error ? err.message : String(err)}` });
    }

    return reply.status(200).send({ success: true, deleted: name });
  });

  // Reload all plugins
  app.post('/api/plugins/reload', async (_req, reply) => {
    // 1. Cleanup all plugins (node cleanup callbacks + clears registry)
    await pluginRegistry.cleanup();

    // 2. Re-scan and load from user plugins directory
    const loaded: string[] = [];
    try {
      if (fs.existsSync(userPluginsDir)) {
        loaded.push(...(await pluginLoader.loadFromDirectory(userPluginsDir)));
      }
    } catch (err) {
      return reply.status(500).send({ error: `Failed to reload plugins: ${err instanceof Error ? err.message : String(err)}` });
    }

    // 3. Return list of loaded plugins
    return reply.status(200).send({
      loaded,
      plugins: pluginRegistry.getAllMetadata(),
    });
  });
}
