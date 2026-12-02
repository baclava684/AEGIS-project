/**
 * Faux serveur « Obsidian Local REST API » pour tester le Mode 2 du vault sans plugin réel.
 * Implémente le sous-ensemble utilisé par `RestVaultStorage` :
 *   GET    /vault/            -> { files: ["note.md", "dossier/"] }
 *   GET    /vault/{dossier}/  -> { files: [...] }
 *   GET    /vault/{chemin}    -> contenu Markdown (404 si absent)
 *   PUT    /vault/{chemin}    -> création / remplacement
 *   DELETE /vault/{chemin}    -> suppression
 * Authentification : `Authorization: Bearer <key>` obligatoire (401 sinon).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

export async function startFakeObsidianRest(rootDir, { apiKey = 'test-rest-key', port = 0 } = {}) {
  fs.mkdirSync(rootDir, { recursive: true });
  const stats = { requests: 0, unauthorized: 0, puts: 0, gets: 0 };

  const resolveSafe = (urlPath) => {
    const rel = urlPath.split('/').filter(Boolean).map((s) => decodeURIComponent(s)).join('/');
    const abs = path.resolve(rootDir, rel);
    if (abs !== rootDir && !abs.startsWith(rootDir + path.sep)) return null;
    return { rel, abs };
  };

  const server = http.createServer((req, res) => {
    stats.requests += 1;
    if (req.headers.authorization !== `Bearer ${apiKey}`) {
      stats.unauthorized += 1;
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    const url = new URL(req.url, 'http://obsidian.local');
    if (!url.pathname.startsWith('/vault')) {
      res.writeHead(404);
      res.end();
      return;
    }
    const rest = url.pathname.slice('/vault'.length); // "" | "/" | "/a/b.md" | "/a/"
    const isDirListing = rest === '' || rest === '/' || rest.endsWith('/');
    const target = resolveSafe(rest);
    if (!target) {
      res.writeHead(400);
      res.end();
      return;
    }

    if (req.method === 'GET' && isDirListing) {
      stats.gets += 1;
      if (!fs.existsSync(target.abs) || !fs.statSync(target.abs).isDirectory()) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not found' }));
        return;
      }
      const files = fs.readdirSync(target.abs, { withFileTypes: true })
        .map((ent) => (ent.isDirectory() ? `${ent.name}/` : ent.name))
        .sort();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ files }));
      return;
    }

    if (req.method === 'GET') {
      stats.gets += 1;
      if (!fs.existsSync(target.abs) || fs.statSync(target.abs).isDirectory()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
      res.end(fs.readFileSync(target.abs, 'utf8'));
      return;
    }

    if (req.method === 'PUT') {
      stats.puts += 1;
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        fs.mkdirSync(path.dirname(target.abs), { recursive: true });
        fs.writeFileSync(target.abs, Buffer.concat(chunks));
        res.writeHead(204);
        res.end();
      });
      return;
    }

    if (req.method === 'DELETE') {
      if (!fs.existsSync(target.abs)) {
        res.writeHead(404);
        res.end();
        return;
      }
      fs.unlinkSync(target.abs);
      res.writeHead(204);
      res.end();
      return;
    }

    res.writeHead(405);
    res.end();
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const boundPort = server.address().port;
  return {
    port: boundPort,
    baseUrl: `http://127.0.0.1:${boundPort}`,
    apiKey,
    rootDir,
    stats,
    async stop() {
      // Les sockets keep-alive de l'agent HTTP empêcheraient `close()` de se terminer.
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
