import { verifyOrder } from './verify.mjs';

export const QMS_TESTNET_2_GENESIS = '0xd6cc3645464c52b28689279443579352b41211474f0ed14b1fb9115b341cc8dc';

const fields = ['chainId', 'contract', 'merchant', 'orderId', 'amount', 'txHash',
  'blockNumber', 'blockHash', 'logIndex'];

function sameValue(a, b) {
  return typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

export function validateWitness(primary, witness) {
  const endpoints = [new URL(primary), new URL(witness)];
  for (const endpoint of endpoints) {
    if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username ||
        endpoint.password || endpoint.hash) throw new Error('Use HTTP(S) RPC endpoints without URL credentials or fragments');
  }
  if (endpoints[0].hostname.toLowerCase().replace(/\.$/, '') ===
      endpoints[1].hostname.toLowerCase().replace(/\.$/, '')) {
    throw new Error('Use different RPC hosts, operated independently');
  }
  // Hostnames are only a sanity check. The operator must establish independence.
}

function describe(receipt) {
  const { status, reason, blockHash, blockNumber, finalizedHash, finalizedBlock } = receipt;
  return { status, reason, blockHash, blockNumber, finalizedHash, finalizedBlock };
}

async function verifySource(rpc, expected) {
  let genesis;
  try {
    genesis = await rpc('eth_getBlockByNumber', ['0x0', false]);
  } catch {
    return { status: 'PENDING', reason: 'rpc-unavailable' };
  }
  if (genesis?.number !== '0x0' || !sameValue(genesis.hash, QMS_TESTNET_2_GENESIS)) {
    return { status: 'PENDING', reason: 'unexpected-genesis' };
  }
  return verifyOrder(rpc, expected);
}

/** Holds the order unless both configured sources independently report and agree on the finalized receipt. */
export async function verifyOrderQuorum(primary, witness, expected) {
  const [one, two] = await Promise.all([verifySource(primary, expected), verifySource(witness, expected)]);
  const sources = { primary: describe(one), witness: describe(two) };
  if (one.status === 'REJECTED' && two.status === 'REJECTED' && one.reason === two.reason) {
    return { status: 'REJECTED', reason: one.reason, sources };
  }
  if (one.status !== 'FINAL' || two.status !== 'FINAL') {
    return { status: 'PENDING', reason: 'awaiting-source-agreement', sources };
  }
  const mismatch = fields.some(field => !sameValue(one[field], two[field]));
  const sameFinalizedHeight = one.finalizedBlock === two.finalizedBlock;
  if (mismatch || (sameFinalizedHeight && !sameValue(one.finalizedHash, two.finalizedHash))) {
    return { status: 'PENDING', reason: 'source-disagreement', sources };
  }
  return { ...one, verification: 'two-configured-sources', sources };
}
