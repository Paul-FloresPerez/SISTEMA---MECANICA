import './lib/safe-errors.mjs';
import nextEnv from '@next/env';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

nextEnv.loadEnvConfig(process.cwd());
const { dbTx, dbQuery } = await import('../src/db/client');
const { lockActor } = await import('../src/auth/transaction-authorization');
const { organizations, workshops, users, userCredentials, memberships, sessions } = await import('../src/db/schema');
const organizationId = randomUUID(), workshopId = randomUUID(), otherWorkshopId = randomUUID();
const roles = ['admin', 'workshop_manager', 'mechanic', 'cashier'] as const;
const actors = roles.map(role => ({ sessionId: randomUUID(), userId: randomUUID(), name: 'TEST TX AUTH', organizationId, workshopId, role, mustChangePassword: false }));
const rollback = new Error('ROLLBACK TEST FIXTURES');

try {
  await dbTx.transaction(async tx => {
    await tx.insert(organizations).values({ id: organizationId, name: 'TEST TX AUTH' });
    await tx.insert(workshops).values([{ id: workshopId, organizationId, name: 'Principal' }, { id: otherWorkshopId, organizationId, name: 'Otro' }]);
    for (const actor of actors) {
      await tx.insert(users).values({ id: actor.userId, fullName: actor.name, username: `test-${actor.userId}` });
      await tx.insert(userCredentials).values({ userId: actor.userId, passwordHash: 'test-only' });
      await tx.insert(memberships).values({ userId: actor.userId, organizationId, workshopId, role: actor.role });
      await tx.insert(sessions).values({ id: actor.sessionId, userId: actor.userId, organizationId, workshopId, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600000) });
    }
    const [admin, manager, mechanic, cashier] = actors;
    for (const actor of [admin, manager, mechanic]) await lockActor(tx, actor, 'repairs:write');
    await assert.rejects(lockActor(tx, cashier, 'repairs:write'), /Sin autorización/);
    for (const actor of actors) await lockActor(tx, actor, 'repairs:read');
    for (const actor of [admin, manager]) await lockActor(tx, actor, 'purchases:write');
    for (const actor of [mechanic, cashier]) await assert.rejects(lockActor(tx, actor, 'purchases:write'), /Sin autorización/);
    await lockActor(tx, admin, 'purchases:write', true);
    await assert.rejects(lockActor(tx, manager, 'purchases:write', true), /Sin autorización/);
    await assert.rejects(lockActor(tx, { ...cashier, role: 'admin' }, 'repairs:write'), /Sin autorización/);
    await assert.rejects(lockActor(tx, { ...admin, workshopId: otherWorkshopId }, 'repairs:write'), /Sin autorización/);
    await tx.update(memberships).set({ role: 'cashier' }).where(eq(memberships.userId, mechanic.userId));
    await assert.rejects(lockActor(tx, mechanic, 'repairs:write'), /Sin autorización/);
    await tx.update(memberships).set({ role: 'mechanic', isActive: false }).where(eq(memberships.userId, mechanic.userId));
    await assert.rejects(lockActor(tx, mechanic, 'repairs:write'), /Sin autorización/);
    await tx.update(memberships).set({ isActive: true }).where(eq(memberships.userId, mechanic.userId));
    await tx.update(users).set({ isActive: false }).where(eq(users.id, mechanic.userId));
    await assert.rejects(lockActor(tx, mechanic, 'repairs:write'), /Sin autorización/);
    await tx.update(users).set({ isActive: true }).where(eq(users.id, mechanic.userId));
    await tx.update(userCredentials).set({ mustChangePassword: true }).where(eq(userCredentials.userId, mechanic.userId));
    await assert.rejects(lockActor(tx, mechanic, 'repairs:write'), /Sin autorización/);
    await tx.update(userCredentials).set({ mustChangePassword: false }).where(eq(userCredentials.userId, mechanic.userId));
    await tx.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, mechanic.sessionId));
    await assert.rejects(lockActor(tx, mechanic, 'repairs:write'), /Sin autorización/);
    await tx.update(sessions).set({ revokedAt: null, expiresAt: new Date(Date.now() - 60000) }).where(eq(sessions.id, mechanic.sessionId));
    await assert.rejects(lockActor(tx, mechanic, 'repairs:write'), /Sin autorización/);
    await tx.update(sessions).set({ expiresAt: new Date(Date.now() + 3600000) }).where(eq(sessions.id, mechanic.sessionId));
    await tx.update(workshops).set({ isActive: false }).where(eq(workshops.id, workshopId));
    await assert.rejects(lockActor(tx, admin, 'repairs:write'), /Sin autorización/);
    throw rollback;
  });
  throw new Error('La transacción de prueba no fue revertida.');
} catch (error) {
  if (error !== rollback) throw error;
}
assert.equal((await dbQuery.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, organizationId))).length, 0);
console.log('Autorización transaccional: cuatro roles, permisos, sesión, membresía y taller verificados; datos de prueba revertidos.');
