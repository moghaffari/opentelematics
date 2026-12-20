import type { ServerDeps } from './types.js';

export const DEMO_USER_ID = 'demo-owner';

/** Demo sessions, tickets and tokens must stop working once Demo Mode is switched off. */
export function isDisabledDemoUser(demoMode: boolean | undefined, userId: string): boolean {
  return !demoMode && userId === DEMO_USER_ID;
}

/**
 * Whether a real owner exists. Outside Demo Mode a leftover demo owner does not count;
 * otherwise trying the demo first would block creating the real account.
 */
export async function hasRealOwner(
  deps: Pick<ServerDeps, 'storage' | 'demoMode'>,
): Promise<boolean> {
  const users = await deps.storage.listUsers();
  return users.some((u) => u.role === 'owner' && !isDisabledDemoUser(deps.demoMode, u.id));
}

/** Frees the single owner slot held by a leftover demo user before a real owner is created. */
export async function releaseDemoOwnerSlot(
  deps: Pick<ServerDeps, 'storage' | 'demoMode'>,
  now: number,
): Promise<void> {
  if (deps.demoMode) return;
  const demoUser = await deps.storage.getUserById(DEMO_USER_ID);
  if (demoUser?.role === 'owner') {
    await deps.storage.upsertUser({ ...demoUser, role: 'viewer', updatedAt: now });
  }
}
