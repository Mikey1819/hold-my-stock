import { CURRENT_SCHEMA_VERSION } from '../utils/backup';

export const DB_NAME = 'holdmystock.db';

export function isWebFallback(): boolean {
  return true;
}

export async function getDb(): Promise<never> {
  throw new Error('SQLite is only used on native iOS/Android builds.');
}

export async function getSchemaVersion(): Promise<number> {
  return CURRENT_SCHEMA_VERSION;
}
