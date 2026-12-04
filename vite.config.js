import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Adapter to run Vercel serverless function handlers in Connect/Vite dev middleware
function adaptVercelHandler(handler) {
  return async (req, res) => {
    if (!res.status) {
      res.status = function (code) {
        this.statusCode = code
        return this
      }
    }
    if (!res.json) {
      res.json = function (data) {
        if (!this.getHeader('Content-Type')) {
          this.setHeader('Content-Type', 'application/json')
        }
        this.end(JSON.stringify(data))
        return this
      }
    }
    if (['POST', 'PUT', 'PATCH'].includes(req.method) && req.body === undefined) {
      let body = ''
      for await (const chunk of req) {
        body += chunk
      }
      try {
        req.body = JSON.parse(body || '{}')
      } catch (e) {
        req.body = {}
      }
    }
    return handler(req, res)
  }
}

// Mount real serverless API handlers in Vite dev server so dev and prod share one codepath
function localApiPlugin() {
  return {
    name: 'local-api-plugin',
    async configureServer(server) {
      if (server.config.mode === 'test') return

      const [
        { default: loginHandler },
        { default: registerHandler },
        { default: logoutHandler },
        { default: meHandler },
        { default: syncHandler },
        { default: syncStatusHandler },
        { default: parseContractNoteHandler },
      ] = await Promise.all([
        import('./api/auth/login.js'),
        import('./api/auth/register.js'),
        import('./api/auth/logout.js'),
        import('./api/auth/me.js'),
        import('./api/sync/index.js'),
        import('./api/sync/status.js'),
        import('./api/ai/parse-contract-note.js'),
      ])

      const routes = {
        '/api/auth/login': loginHandler,
        '/api/auth/register': registerHandler,
        '/api/auth/logout': logoutHandler,
        '/api/auth/me': meHandler,
        '/api/sync/status': syncStatusHandler,
        '/api/sync': syncHandler,
        '/api/ai/parse-contract-note': parseContractNoteHandler,
      }

      server.middlewares.use(async (req, res, next) => {
        const url = req.url ? req.url.split('?')[0] : ''
        const handler = routes[url]
        if (handler) {
          return adaptVercelHandler(handler)(req, res)
        }
        next()
      })
    },
  }
}

// High-performance manual chunk splitting for buttery smooth page loads
export default defineConfig({
  plugins: [react(), localApiPlugin()],
  server: {
    host: true,
    port: 5173,
  },
  build: {
    target: 'esnext',
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('recharts')) return 'vendor-charts';
            if (id.includes('lucide-react')) return 'vendor-icons';
            if (id.includes('react') || id.includes('react-dom')) return 'vendor-react';
          }
        },
      },
    },
  },
})
