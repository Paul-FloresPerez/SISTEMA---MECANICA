export const repairStatuses = ['received', 'diagnosis', 'in_progress', 'waiting_parts', 'ready'] as const;
export type OperationalStatus = typeof repairStatuses[number];
export const statusLabels: Record<string, string> = { received: 'Recibida', diagnosis: 'Diagnóstico', in_progress: 'En proceso', waiting_parts: 'Esperando repuesto', ready: 'Lista para entrega', delivered: 'Entregada', cancelled: 'Cancelada' };
const transitions: Record<OperationalStatus, readonly OperationalStatus[]> = {
  received: ['diagnosis', 'in_progress'],
  diagnosis: ['in_progress', 'waiting_parts'],
  in_progress: ['diagnosis', 'waiting_parts', 'ready'],
  waiting_parts: ['diagnosis', 'in_progress'],
  ready: ['in_progress'],
};
export function allowedTransitions(status: string): readonly OperationalStatus[] {
  return transitions[status as OperationalStatus] ?? [];
}
