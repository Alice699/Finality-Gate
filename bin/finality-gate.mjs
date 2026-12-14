import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createRpc, QMS_RPC } from '../lib/rpc.mjs';
import { verifyOrder } from '../lib/verify.mjs';
import { verifyOrderQuorum, validateWitness } from '../lib/quorum.mjs';
import { decideFulfillment } from '../lib/merchant.mjs';

try {
  const { values, positionals } = parseArgs({
    options: {
      rpc: { type: 'string' }, 'witness-rpc': { type: 'string' },
      'record-dir': { type: 'string' }, help: { type: 'boolean' },
    },
    allowPositionals: true,
  });
  if (values.help) {
    console.log('Usage: npm run verify -- [order.json] [--rpc URL] [--witness-rpc URL] [--record-dir DIR]');
  } else {
    if (positionals.length > 1) throw new Error('Supply at most one order manifest');
    const path = positionals[0] ?? new URL('../evidence/qms-testnet.json', import.meta.url);
    const manifest = JSON.parse(await readFile(path, 'utf8'));
    const primary = values.rpc ?? process.env.QMS_RPC ?? QMS_RPC;
    const witness = values['witness-rpc'] ?? process.env.QMS_WITNESS_RPC;
    let result;
    if (witness) {
      validateWitness(primary, witness);
      result = await verifyOrderQuorum(createRpc(primary), createRpc(witness), manifest);
    } else {
      result = await verifyOrder(createRpc(primary), manifest);
      if (result.status === 'FINAL') {
        result = { ...result, status: 'OBSERVED_FINAL', verification: 'single-source',
          reason: 'no-independent-witness-configured' };
      }
    }
    if (values['record-dir']) result = await decideFulfillment(values['record-dir'], result);
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.status === 'REJECTED' ? 1 :
      result.status === 'PENDING' || result.decision === 'HOLD' ? 2 : 0;
  }
} catch (error) {
  console.error('Finality Gate: ' + error.message);
  process.exitCode = 1;
}
