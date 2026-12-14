import { Interface, getAddress } from 'ethers';
import { QMS_CHAIN_ID } from './rpc.mjs';

export const events = new Interface([
  'event OrderRecorded(address indexed merchant,bytes32 indexed orderId,uint96 amount)',
]);
export const orderTopic = events.getEvent('OrderRecorded').topicHash;

const hashPattern = /^0x[0-9a-f]{64}$/i;
const quantityPattern = /^0x(?:0|[1-9a-f][0-9a-f]*)$/i;
const equal = (a, b) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
const hash = value => typeof value === 'string' && hashPattern.test(value);
const quantity = value => typeof value === 'string' && quantityPattern.test(value);
const pending = reason => ({ status: 'PENDING', reason });
const rejected = reason => ({ status: 'REJECTED', reason });

function parseExpected(input) {
  const { txHash, orderId } = input;
  if (!hash(txHash) || !hash(orderId) || /^0x0{64}$/i.test(orderId)) {
    throw new Error('Expected a transaction hash and a nonzero bytes32 order ID');
  }
  if (typeof input.amount !== 'string' || !/^[1-9][0-9]{0,28}$/.test(input.amount) ||
      BigInt(input.amount) >= 1n << 96n) throw new Error('Amount must be a positive uint96 decimal string');
  return { txHash, orderId, contract: getAddress(input.contract), merchant: getAddress(input.merchant),
    amount: input.amount };
}

/** Verifies one direct contract call against a trusted QMS node. Does not fulfill orders. */
export async function verifyOrder(rpc, request) {
  const expected = parseExpected(request);
  const { txHash, orderId, contract, merchant, amount } = expected;
  try {
    const chainId = await rpc('eth_chainId');
    if (!quantity(chainId)) return pending('invalid-chain-response');
    if (BigInt(chainId) !== QMS_CHAIN_ID) return rejected('wrong-chain');

    const receipt = await rpc('eth_getTransactionReceipt', [txHash]);
    if (!receipt) return pending('not-included');
    if (!equal(receipt.transactionHash, txHash) || !quantity(receipt.blockNumber) ||
        !hash(receipt.blockHash) || !quantity(receipt.status)) return pending('invalid-receipt');
    if (receipt.status === '0x0') return rejected('transaction-reverted');
    if (receipt.status !== '0x1' || !Array.isArray(receipt.logs)) return pending('invalid-receipt');
    if (!equal(receipt.to, contract) || !equal(receipt.from, merchant)) {
      return rejected('unexpected-transaction-parties');
    }

    const matches = receipt.logs.filter(log => log && equal(log.address, contract) &&
      equal(log.topics?.[0], orderTopic));
    if (matches.length !== 1) return rejected('expected-one-order-event');
    const [log] = matches;
    if (log.removed !== false || !equal(log.transactionHash, txHash) ||
        !equal(log.blockHash, receipt.blockHash) || log.blockNumber !== receipt.blockNumber ||
        !quantity(log.logIndex)) return pending('inconsistent-order-event');

    let decoded;
    try {
      decoded = events.decodeEventLog('OrderRecorded', log.data, log.topics);
    } catch {
      return rejected('invalid-order-event');
    }
    if (!equal(decoded.merchant, merchant) || !equal(decoded.orderId, orderId) ||
        decoded.amount !== BigInt(amount)) return rejected('order-details-mismatch');

    const finalized = await rpc('eth_getBlockByNumber', ['finalized', false]);
    if (!quantity(finalized?.number) || !hash(finalized?.hash)) return pending('finality-unavailable');
    if (BigInt(finalized.number) < BigInt(receipt.blockNumber)) return pending('awaiting-finality');

    const canonical = await rpc('eth_getBlockByNumber', [receipt.blockNumber, false]);
    if (canonical?.number !== receipt.blockNumber || !equal(canonical?.hash, receipt.blockHash) ||
        (canonical.number === finalized.number && !equal(canonical.hash, finalized.hash)) ||
        !Array.isArray(canonical?.transactions) ||
        !canonical.transactions.some(entry => equal(entry, txHash))) {
      return pending('canonical-block-mismatch');
    }

    return {
      status: 'FINAL',
      chainId: Number(QMS_CHAIN_ID),
      ...expected,
      blockNumber: BigInt(receipt.blockNumber).toString(),
      blockHash: receipt.blockHash,
      finalizedBlock: BigInt(finalized.number).toString(),
      finalizedHash: finalized.hash,
      logIndex: BigInt(log.logIndex).toString(),
    };
  } catch {
    return pending('rpc-unavailable');
  }
}
