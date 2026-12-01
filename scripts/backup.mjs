import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';

const source = path.resolve(process.env.DB_PATH || 'data/cinema.db');
if (!fs.existsSync(source)) throw new Error(`Database does not exist: ${source}`);
const directory = path.resolve(process.env.BACKUP_DIR || path.join(path.dirname(source), 'backups'));
fs.mkdirSync(directory, { recursive: true });
const destination = path.join(directory, `cinema-${new Date().toISOString().replaceAll(':', '-')}.db`);
const db = new DatabaseSync(source, { readOnly: true });
try {
  await backup(db, destination);
  console.log(`Backup saved to ${destination}`);
} finally {
  db.close();
}
