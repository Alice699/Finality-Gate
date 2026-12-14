import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { events } from '../lib/verify.mjs';
import { validateWitness, verifyOrderQuorum, QMS_TESTNET_2_GENESIS } from '../lib/quorum.mjs';
import { decideFulfillment } from '../lib/merchant.mjs';

const repeat = (n, count = 64) => '0x' + n.repeat(count);
const expected = { txHash: repeat('1'), orderId: repeat('2'), contract: repeat('3', 40),
  merchant: repeat('4', 40), amount: '19' };

function source({ height = '0x21', orderHash = repeat('5'), headHash = repeat('6'),
  status = '0x1', genesis = QMS_TESTNET_2_GENESIS, down = false } = {}) {
  const log = events.encodeEventLog('OrderRecorded', [expected.merchant, expected.orderId, expected.amount]);
  return async (method, params) => {
    if (down) throw new Error('offline');
    if (method === 'eth_chainId') return '0x4c18';
    if (method === 'eth_getTransactionReceipt') {
      return { status, to: expected.contract, from: expected.merchant, transactionHash: expected.txHash,
        blockNumber: '0x20', blockHash: orderHash, logs: [{ ...log, address: expected.contract,
          removed: false, transactionHash: expected.txHash, blockNumber: '0x20', blockHash: orderHash,
          logIndex: '0x0' }] };
    }
    if (method === 'eth_getBlockByNumber' && params[0] === '0x0') return { number: '0x0', hash: genesis };
    if (method === 'eth_getBlockByNumber' && params[0] === 'finalized') return { number: height, hash: headHash };
    if (method === 'eth_getBlockByNumber' && params[0] === '0x20') {
      return { number: '0x20', hash: orderHash, transactions: [expected.txHash] };
    }
    throw new Error('unexpected call');
  };
}

test('both chains must finalize the same canonical order block; their heads can be at different heights', async () => {
  const result = await verifyOrderQuorum(source(), source({ height: '0x22', headHash: repeat('7') }), expected);
  assert.equal(result.status, 'FINAL');
  assert.equal(result.verification, 'two-configured-sources');
  assert.equal(result.sources.witness.finalizedBlock, '34');
});

test('witness offline or behind holds a valid order', async () => {
  for (const witness of [source({ down: true }), source({ height: '0x1f' })]) {
    const result = await verifyOrderQuorum(source(), witness, expected);
    assert.equal(result.status, 'PENDING');
    assert.equal(result.sources.primary.status, 'FINAL');
  }
});

test('a matching chain ID after a testnet reset is not enough', async () => {
  const wrong = source({ genesis: repeat('a') });
  const result = await verifyOrderQuorum(wrong, wrong, expected);
  assert.equal(result.status, 'PENDING');
  assert.equal(result.sources.witness.reason, 'unexpected-genesis');
});

test('mismatched canonical hashes or conflicting finalized heads at the same height hold the order', async () => {
  for (const witness of [source({ orderHash: repeat('a') }), source({ headHash: repeat('b') })]) {
    const result = await verifyOrderQuorum(source(), witness, expected);
    assert.equal(result.status, 'PENDING');
    assert.equal(result.reason, 'source-disagreement');
  }
});

test('one rejection and one final observation hold, while matching reverts reject', async () => {
  const rejected = source({ status: '0x0' });
  assert.equal((await verifyOrderQuorum(source(), rejected, expected)).status, 'PENDING');
  assert.equal((await verifyOrderQuorum(rejected, rejected, expected)).status, 'REJECTED');
});

test('URLs on the same host cannot masquerade as an independent witness', () => {
  assert.throws(() => validateWitness('https://example.test', 'https://example.test./another'), /different RPC hosts/);
  assert.doesNotThrow(() => validateWitness('https://example.test', 'http://127.0.0.1:8545'));
  assert.throws(() => validateWitness('https://example.test', 'ftp://example.net'), /HTTP/);
});

test('merchant decision does not write on one source, and records a consensus order exactly once locally', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'merchant-gate-'));
  try {
    const verified = await verifyOrderQuorum(source(), source(), expected);
    const single = { ...verified, verification: 'single-source' };
    assert.equal((await decideFulfillment(dir, single)).decision, 'HOLD');
    assert.deepEqual(await readdir(dir), []);
    assert.equal((await decideFulfillment(dir, verified)).decision, 'READY_TO_FULFILL');
    assert.equal((await decideFulfillment(dir, verified)).decision, 'ALREADY_RECORDED');
    assert.equal((await readdir(dir)).length, 1);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});
