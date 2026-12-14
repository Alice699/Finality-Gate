import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyOrder, events } from '../lib/verify.mjs';
import { recordFinalOrder } from '../lib/ledger.mjs';
import { createRpc } from '../lib/rpc.mjs';

const repeated = (character, count) => '0x' + character.repeat(count);
const expected = {
  txHash: repeated('1', 64), orderId: repeated('2', 64),
  contract: repeated('3', 40), merchant: repeated('4', 40), amount: '1699',
};
const blockHash = repeated('5', 64);
const finalizedHash = repeated('6', 64);

function fixture({ height = '0x21', chain = '0x4c18' } = {}) {
  const encode = events.encodeEventLog('OrderRecorded', [expected.merchant, expected.orderId, expected.amount]);
  const receipt = {
    transactionHash: expected.txHash, status: '0x1', blockHash, blockNumber: '0x20',
    to: expected.contract, from: expected.merchant,
    logs: [{ address: expected.contract, ...encode, removed: false, transactionHash: expected.txHash,
      blockHash, blockNumber: '0x20', logIndex: '0x0' }],
  };
  const blocks = {
    finalized: { number: height, hash: height === '0x20' ? blockHash : finalizedHash },
    '0x20': { number: '0x20', hash: blockHash, transactions: [expected.txHash] },
  };
  const rpc = async (method, params) => {
    if (method === 'eth_chainId') return chain;
    if (method === 'eth_getTransactionReceipt') return receipt;
    if (method === 'eth_getBlockByNumber') return blocks[params[0]];
    throw new Error('Unexpected RPC call');
  };
  return { rpc, receipt, blocks };
}

test('an included order is pending while the finalized head is behind it', async () => {
  const { rpc } = fixture({ height: '0x1f' });
  assert.deepEqual(await verifyOrder(rpc, expected), { status: 'PENDING', reason: 'awaiting-finality' });
});

test('a canonical finalized order emits a verifiable receipt', async () => {
  for (const height of ['0x20', '0x21']) {
    const { rpc } = fixture({ height });
    const actual = await verifyOrder(rpc, expected);
    assert.equal(actual.status, 'FINAL');
    assert.equal(actual.blockHash, blockHash);
    assert.equal(actual.blockNumber, '32');
    assert.equal(actual.finalizedBlock, BigInt(height).toString());
    assert.equal(actual.chainId, 19480);
  }
});

test('RPC failure and missing finalized data cannot authorize an order', async () => {
  const { rpc, blocks } = fixture();
  delete blocks.finalized;
  assert.equal((await verifyOrder(rpc, expected)).reason, 'finality-unavailable');
  const broken = async (method, params) => {
    if (params?.[0] === 'finalized') throw new Error('offline');
    return rpc(method, params);
  };
  assert.deepEqual(await verifyOrder(broken, expected), { status: 'PENDING', reason: 'rpc-unavailable' });
});

test('a missing receipt remains pending, while reverted and wrong-chain receipts are rejected', async () => {
  const { rpc, receipt } = fixture();
  assert.equal((await verifyOrder(async (method, params) =>
    method === 'eth_getTransactionReceipt' ? null : rpc(method, params), expected)).reason, 'not-included');
  receipt.status = '0x0';
  assert.deepEqual(await verifyOrder(rpc, expected), { status: 'REJECTED', reason: 'transaction-reverted' });
  assert.equal((await verifyOrder(fixture({ chain: '0x1' }).rpc, expected)).reason, 'wrong-chain');
});

test('matching events must come from the expected contract and identify the exact order', async () => {
  const { rpc, receipt } = fixture();
  for (const mismatch of [{ amount: '1' }, { orderId: repeated('7', 64) }]) {
    assert.equal((await verifyOrder(rpc, { ...expected, ...mismatch })).reason, 'order-details-mismatch');
  }
  receipt.logs[0].address = repeated('a', 40);
  assert.equal((await verifyOrder(rpc, expected)).reason, 'expected-one-order-event');
});

test('removed or ambiguous events are not accepted', async () => {
  const { rpc, receipt } = fixture();
  receipt.logs[0].removed = true;
  assert.equal((await verifyOrder(rpc, expected)).reason, 'inconsistent-order-event');
  receipt.logs.push(receipt.logs[0]);
  assert.equal((await verifyOrder(rpc, expected)).reason, 'expected-one-order-event');
});

test('a reorg or a provider serving inconsistent block views does not authorize the stale receipt', async () => {
  const { rpc, blocks } = fixture();
  blocks['0x20'].hash = repeated('f', 64);
  assert.deepEqual(await verifyOrder(rpc, expected), { status: 'PENDING', reason: 'canonical-block-mismatch' });
  blocks['0x20'].hash = blockHash;
  blocks['0x20'].transactions = [];
  assert.equal((await verifyOrder(rpc, expected)).reason, 'canonical-block-mismatch');
});

test('the local idempotency ledger records just one result under concurrent calls', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'finality-gate-'));
  try {
    const result = await verifyOrder(fixture().rpc, expected);
    await assert.rejects(recordFinalOrder(dir, { status: 'PENDING' }));
    assert.deepEqual((await Promise.all([
      recordFinalOrder(dir, result), recordFinalOrder(dir, result),
    ])).sort(), [false, true]);
    assert.equal((await readdir(dir)).length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('invalid manifests and HTTP or JSON-RPC failures never return FINAL', async () => {
  await assert.rejects(verifyOrder(fixture().rpc, { ...expected, amount: 1 }), /uint96/);
  const wrongId = createRpc('https://invalid.example', {
    transport: async () => new Response('{"jsonrpc":"2.0","id":999,"result":"0x4c18"}'),
  });
  assert.equal((await verifyOrder(wrongId, expected)).reason, 'rpc-unavailable');
  const rateLimited = createRpc('https://invalid.example', {
    transport: async () => new Response(null, { status: 429 }),
  });
  assert.equal((await verifyOrder(rateLimited, expected)).reason, 'rpc-unavailable');
});
