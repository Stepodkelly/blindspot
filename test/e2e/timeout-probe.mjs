import { fileURLToPath } from 'node:url';
import { runVariant } from '../../packages/envlab/dist/runner.js';

const root = fileURLToPath(new URL('./fixtures/', import.meta.url));
const repro = {
  id: 'descendant-hang',
  label: 'descendant-hang',
  dir: 'descendant-hang',
  expectedAxis: null,
  timeoutMs: 50,
};
const variant = { id: 'base', label: 'base' };
const axis = {
  id: 'probe',
  label: 'probe',
  description: 'timeout process-tree probe',
  fidelity: 'native',
  baseline: variant,
  variants: [],
  exercised: true,
};

const result = await runVariant(repro, axis, variant, true, {
  corpusDir: root,
});
process.stdout.write(`${JSON.stringify(result)}\n`);
