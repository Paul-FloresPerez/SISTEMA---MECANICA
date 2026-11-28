import { requireRoute } from '@/src/auth/route-authorization';
import { AccountPage } from '@/src/screens/AccountPage';

export default async function Page() {
  const session = await requireRoute('/mi-cuenta');
  return <AccountPage name={session.name} role={session.role} />;
}
