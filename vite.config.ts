import { defineConfig, loadEnv, type PreviewServer, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import { publishedProjectHandler } from './api/published-project';

// Use the production projection in local Vite as well. A static SPA fallback
// cannot serve a published detail request, and the client must never bypass it.
function servePublishedProject(server: ViteDevServer | PreviewServer) {
  const env = loadEnv(server.config.mode, server.config.envDir, 'VITE_SUPABASE_');
  const handle = publishedProjectHandler(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY);
  server.middlewares.use('/api/published-project', async (req, res) => {
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 4096) { res.statusCode = 413; res.end(); return; }
    }
    let body: unknown;
    try { body = JSON.parse(raw); } catch { body = null; }
    await handle({ method: req.method, body }, {
      setHeader: (key, value) => res.setHeader(key, value),
      status(code) { res.statusCode = code; return this; },
      json(value) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); }
    });
  });
}

export default defineConfig({
  plugins: [react(), {
    name: 'published-project',
    configureServer: servePublishedProject,
    configurePreviewServer: servePublishedProject
  }],
  resolve: {
    alias: {
      tslib: new URL('./src/lib/tslibRuntime.ts', import.meta.url).pathname
    }
  }
});
