import 'server-only';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { dbTx } from '../db/client';
import { organizations, workshops, sessions, users, userCredentials, memberships } from '../db/schema';
import { hasPermission, type Permission } from './permissions';
import type { getSession } from './session';
type Actor = NonNullable<Awaited<ReturnType<typeof getSession>>>;
type Tx = Parameters<Parameters<typeof dbTx.transaction>[0]>[0];
export async function lockActor(tx: Tx, actor: Actor, permission: Permission, requireAdmin = false) {
  await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, actor.organizationId)).for('update');
  const [current] = await tx.select({ role: memberships.role }).from(sessions)
    .innerJoin(users, and(eq(users.id, sessions.userId), eq(users.isActive, true)))
    .innerJoin(userCredentials, and(eq(userCredentials.userId, users.id), eq(userCredentials.mustChangePassword, false)))
    .innerJoin(memberships, and(eq(memberships.userId, sessions.userId), eq(memberships.organizationId, sessions.organizationId), eq(memberships.workshopId, sessions.workshopId), eq(memberships.isActive, true)))
    .innerJoin(workshops, and(eq(workshops.id, sessions.workshopId), eq(workshops.organizationId, sessions.organizationId), eq(workshops.isActive, true)))
    .where(and(eq(sessions.id, actor.sessionId), eq(sessions.userId, actor.userId), eq(sessions.organizationId, actor.organizationId), eq(sessions.workshopId, actor.workshopId), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
    .for('update', { of: sessions });
  if (!current || !hasPermission(current.role, permission) || (requireAdmin && current.role !== 'admin')) throw new Error('Sin autorización.');
  await tx.select({ id: workshops.id }).from(workshops).where(and(eq(workshops.id, actor.workshopId), eq(workshops.organizationId, actor.organizationId))).for('update');
}
