// A deterministic demo using a published order and simulated RPC responses.
// Run the verify command with your own witness RPC for live dual-source decisions.
import { readFile } from 'node:fs/promises';
import { Interface } from 'ethers';
import { QMS_TESTNET_2_GENESIS, verifyOrderQuorum } from '../lib/quorum.mjs';
import { decideFulfillment } from '../lib/merchant.mjs';

const { txHash, orderId, amount, merchant, contract, blockHash, blockNumber } =
  JSON.parse(await readFile(new URL('../evidence/qms-testnet.json', import.meta.url), 'utf8'));
const iface = new Interface(['event OrderRecorded(address indexed merchant,bytes32 indexed orderId,uint96 amount)']);
const input = { txHash, orderId, amount, merchant, contract };
const encoded = iface.encodeEventLog('OrderRecorded', [merchant, orderId, amount]);
const orderBlock = '0x' + BigInt(blockNumber).toString(16);
const previousBlock = '0x' + (BigInt(blockNumber) - 1n).toString(16);
const simulated = (finalized, unavailable = false) => async (method, params) => {
  if (unavailable) throw new Error('Test witness is offline');
  if (method === 'eth_chainId') return '0x4c18';
  if (method === 'eth_getTransactionReceipt') {
    return { transactionHash: txHash, to: contract, from: merchant, status: '0x1',
      blockHash, blockNumber: orderBlock, logs: [{ ...encoded, address: contract, removed: false,
        transactionHash: txHash, blockHash, blockNumber: orderBlock, logIndex: '0x0' }] };
  }
  if (method === 'eth_getBlockByNumber' && params[0] === '0x0') return { number: '0x0', hash: QMS_TESTNET_2_GENESIS };
  if (method === 'eth_getBlockByNumber' && params[0] === 'finalized') {
    return finalized ? { number: orderBlock, hash: blockHash } :
      { number: previousBlock, hash: '0x' + '1'.repeat(64) };
  }
  if (method === 'eth_getBlockByNumber' && params[0] === orderBlock) {
    return { number: orderBlock, hash: blockHash, transactions: [txHash] };
  }
  throw new Error('Unexpected method');
};

const directory = process.argv[2];
if (!directory) throw new Error('Supply a new local directory for the simulated fulfillment log');
console.log('SIMULATED RPC REPLAY. No QMS request or real fulfillment.');
for (const [name, witness] of [
  ['witness behind', simulated(false)],
  ['witness offline', simulated(false, true)],
  ['both agree', simulated(true)],
  ['same order again', simulated(true)],
]) {
  const verified = await verifyOrderQuorum(simulated(true), witness, input);
  const result = await decideFulfillment(directory, verified);
  console.log(JSON.stringify({ case: name, status: result.status, decision: result.decision, reason: result.reason }));
}
