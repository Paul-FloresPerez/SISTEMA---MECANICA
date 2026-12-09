import { Counter, Trend } from 'k6/metrics';
const c = new Counter('zr_smoke_requests');
const t = new Trend('zr_smoke_ms', true);
export const options = { vus: 1, iterations: 2, systemTags: [] };
export default function () { c.add(1); t.add(12); }
