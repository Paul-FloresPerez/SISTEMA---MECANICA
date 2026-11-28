import { Wrench } from 'lucide-react';
import { EmptyState } from './EmptyState';

export function PendingModule() {
  return <EmptyState icon={Wrench} title="Funcionalidad pendiente" description="Este módulo estará disponible cuando se conecte a la base de datos. No se registran operaciones en esta pantalla." />;
}
