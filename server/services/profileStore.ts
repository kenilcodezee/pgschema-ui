import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ConnectionProfileSchema, type ConnectionProfile } from '../types.js';

const PROFILE_DIR = path.join(os.homedir(), '.pgschema-ui');
const PROFILE_FILE = path.join(PROFILE_DIR, 'profiles.json');

export async function listProfiles(): Promise<ConnectionProfile[]> {
  try {
    const raw = await fs.readFile(PROFILE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => ConnectionProfileSchema.safeParse(item))
      .filter((r): r is { success: true; data: ConnectionProfile } => r.success)
      .map((r) => r.data);
  } catch {
    return [];
  }
}

export async function saveProfile(profile: ConnectionProfile): Promise<ConnectionProfile[]> {
  const valid = ConnectionProfileSchema.parse(profile);
  const existing = await listProfiles();
  const next = existing.filter((p) => p.id !== valid.id);
  next.push(valid);
  next.sort((a, b) => a.name.localeCompare(b.name));

  await fs.mkdir(PROFILE_DIR, { recursive: true });
  await fs.writeFile(PROFILE_FILE, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return next;
}

export async function deleteProfile(id: string): Promise<ConnectionProfile[]> {
  const existing = await listProfiles();
  const next = existing.filter((p) => p.id !== id);
  await fs.mkdir(PROFILE_DIR, { recursive: true });
  await fs.writeFile(PROFILE_FILE, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return next;
}
