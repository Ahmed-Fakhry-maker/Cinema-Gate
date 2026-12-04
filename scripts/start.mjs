import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';

process.env.NODE_ENV = 'production';
if (!fs.existsSync(path.resolve('dist/index.html'))) {
  throw new Error('Production build missing. Run npm run build first.');
}
if (!process.env.TMDB_API_KEY || /^(YOUR_|MY_)/.test(process.env.TMDB_API_KEY)) {
  throw new Error('Set a valid TMDB_API_KEY before starting production.');
}
await import('../server.ts');
