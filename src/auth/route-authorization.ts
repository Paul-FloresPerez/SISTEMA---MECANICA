import 'server-only';
import { redirect } from 'next/navigation';
import { getSession } from './session';
import { canAccessRoute } from './route-policy';

export async function requireRoute(pathname: string) {
  const session = await getSession();
  if (!session) redirect('/login');
  if (session.mustChangePassword) redirect('/cambiar-contrasena');
  if (!canAccessRoute(session.role, pathname)) redirect('/mi-cuenta');
  return session;
}
