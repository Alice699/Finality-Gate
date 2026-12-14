import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createRpc } from '../lib/rpc.mjs';
import { verifyOrder } from '../lib/verify.mjs';
import { recordFinalOrder } from '../lib/ledger.mjs';

try {
  const { values, positionals } = parseArgs({
    options: { rpc: { type: 'string' }, 'record-dir': { type: 'string' }, help: { type: 'boolean' } },
    allowPositionals: true,
  });
  if (values.help) {
    console.log('Usage: npm run verify -- [order.json] [--rpc URL] [--record-dir DIR]');
  } else {
    if (positionals.length > 1) throw new Error('Supply at most one order manifest');
    const path = positionals[0] ?? new URL('../evidence/qms-testnet.json', import.meta.url);
    const manifest = JSON.parse(await readFile(path, 'utf8'));
    const result = await verifyOrder(createRpc(values.rpc ?? process.env.QMS_RPC), manifest);
    if (values['record-dir'] && result.status === 'FINAL') {
      result.recorded = await recordFinalOrder(values['record-dir'], result);
    }
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.status === 'FINAL' ? 0 : result.status === 'PENDING' ? 2 : 1;
  }
} catch (error) {
  console.error('Finality Gate: ' + error.message);
  process.exitCode = 1;
}
