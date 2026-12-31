import fs from 'node:fs';
import path from 'node:path';

// The editor's endpoints, on the dev server only: list the compositions, save one into public/compositions, set the
// site's gallery, and find the subject of a picture.
const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;
const FILES = new Set(['density.png', 'fallback.png', 'source.jpg', 'base.png', 'mask.png']);
/** Made by an earlier save and dropped by a later one; the picture, source.jpg, is never removed. */
const STALE = ['base.png', 'mask.png', 'source.png'];

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

export function editorServer() {
  let root;

  const writeGallery = (gallery) => {
    if (!Array.isArray(gallery) || !gallery.every((n) => NAME.test(n) && fs.existsSync(path.join(root, n, 'composition.json')))) {
      throw new Error('the gallery must list existing compositions');
    }
    fs.writeFileSync(path.join(root, 'index.json'), JSON.stringify({ gallery }, null, 2) + '\n');
  };

  return {
    name: 'editor-server',
    apply: 'serve',
    // A save writes into public/compositions, which would otherwise reload the editor and lose its undo and panel. The
    // files stay watched, since that's how the dev server learns to serve new ones.
    hotUpdate({ file }) {
      if (path.normalize(file).startsWith(root + path.sep)) return [];
    },
    configResolved(config) {
      root = path.join(config.publicDir, 'compositions');
    },
    configureServer(server) {
      server.middlewares.use('/__editor/compositions', (_req, res) => {
        const names = fs.readdirSync(root).filter((n) => fs.existsSync(path.join(root, n, 'composition.json'))).sort();
        send(res, 200, { names });
      });

      server.middlewares.use('/__editor/gallery', async (req, res) => {
        if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
        try {
          writeGallery(JSON.parse(await readBody(req)).gallery);
          send(res, 200, { ok: true });
        } catch (err) {
          send(res, 400, { error: String(err) });
        }
      });

      server.middlewares.use('/__editor/segment', async (req, res) => {
        if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
        try {
          const { image } = JSON.parse(await readBody(req));
          const { subjectMatte } = await import('./segment.js');
          const matte = await subjectMatte(Buffer.from(image.split(',')[1], 'base64'));
          send(res, 200, { matte: `data:image/png;base64,${matte.toString('base64')}` });
        } catch (err) {
          send(res, 500, { error: String(err) });
        }
      });

      server.middlewares.use('/__editor/save', async (req, res) => {
        if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });

        try {
          const { name, composition, files, gallery } = JSON.parse(await readBody(req));
          if (!NAME.test(name)) return send(res, 400, { error: `bad name: ${name}` });

          const dir = path.join(root, name);
          fs.mkdirSync(dir, { recursive: true });

          for (const [file, dataUrl] of Object.entries(files)) {
            if (!FILES.has(file)) return send(res, 400, { error: `unexpected file: ${file}` });
            fs.writeFileSync(path.join(dir, file), Buffer.from(dataUrl.split(',')[1], 'base64'));
          }
          for (const stale of STALE) {
            if (!(stale in files) && fs.existsSync(path.join(dir, stale))) fs.rmSync(path.join(dir, stale));
          }
          fs.writeFileSync(path.join(dir, 'composition.json'), JSON.stringify(composition, null, 2) + '\n');

          if (gallery) writeGallery(gallery);

          send(res, 200, { ok: true });
        } catch (err) {
          send(res, 500, { error: String(err) });
        }
      });
    },
  };
}
