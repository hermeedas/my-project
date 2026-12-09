import { readFileSync } from 'node:fs';
export const activeMigrationCount = JSON.parse(readFileSync(new URL('../../drizzle/meta/_journal.json', import.meta.url), 'utf8')).entries.length;
