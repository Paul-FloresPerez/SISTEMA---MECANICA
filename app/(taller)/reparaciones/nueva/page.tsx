import { requireRoute } from '@/src/auth/route-authorization';
import { PendingModule } from '@/src/components/common/PendingModule';

export default async function Page() {
  await requireRoute('/reparaciones/nueva');
  return <PendingModule />;
}
