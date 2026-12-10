export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  const left = Math.floor(index), weight = index - left;
  return sorted[left] + (sorted[Math.ceil(index)] - sorted[left]) * weight;
}
export function phaseStats(items) {
  const latencies = items.map(item => item.ms);
  const statuses = {};
  for (const item of items) statuses[item.status] = (statuses[item.status] || 0) + 1;
  const functional = items.filter(item => item.route !== '/api/health');
  return {
    requests: items.length, statuses, failed: items.filter(item => item.status !== 200).length,
    avg_ms: latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : null,
    p95_ms: percentile(latencies, 0.95), functional_requests: functional.length,
    functional_ok: functional.filter(item => item.status === 200).length,
  };
}
export function partitionEvents(events, markers) {
  const stop = markers.stopped_at ?? Infinity, restart = markers.restart_requested_at ?? Infinity, healthy = markers.healthy_observed_at ?? Infinity;
  return {
    antes: phaseStats(events.filter(e => e.t < stop)),
    durante: phaseStats(events.filter(e => e.t >= stop && e.t < restart)),
    recuperacion: phaseStats(events.filter(e => e.t >= restart && e.t < healthy)),
    despues: phaseStats(events.filter(e => e.t >= healthy)),
  };
}
export function findRejoined(events, markers) {
  if (!markers.backend_after || !markers.healthy_observed_at) return undefined;
  return events.filter(e => e.t >= markers.healthy_observed_at && e.status === 200 && e.route !== '/api/health' && e.upstreams.some(u => u === `${markers.backend_after}:3000`)).reduce((first, e) => !first || e.t < first.t ? e : first, undefined);
}
