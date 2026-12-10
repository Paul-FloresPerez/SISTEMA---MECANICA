import { sleep } from 'k6';
import { Counter } from 'k6/metrics';
const sent = new Counter('zr_signal_smoke');
export const options={ vus:1, duration:'30s' };
export default function(){ sent.add(1); sleep(1); }
