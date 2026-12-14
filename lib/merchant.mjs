import { recordFinalOrder } from './ledger.mjs';

/** Record a synthetic fulfillment decision, never dispatch goods or charge a payment. */
export async function decideFulfillment(dir, receipt) {
  if (receipt.status !== 'FINAL' || receipt.verification !== 'two-configured-sources') {
    return { ...receipt, decision: 'HOLD' };
  }
  const recorded = await recordFinalOrder(dir, receipt);
  return { ...receipt, recorded, decision: recorded ? 'READY_TO_FULFILL' : 'ALREADY_RECORDED' };
}
