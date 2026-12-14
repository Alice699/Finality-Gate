import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, open, unlink } from 'node:fs/promises';
import { join } from 'node:path';

// A local idempotency marker, not an exactly-once guarantee for third-party fulfillment.
export async function recordFinalOrder(dir, receipt) {
  if (receipt.status !== 'FINAL') throw new Error('Only final orders can be recorded');
  const key = [receipt.chainId, receipt.contract, receipt.merchant, receipt.orderId]
    .map(value => String(value).toLowerCase()).join(':');
  const file = createHash('sha256').update(key).digest('hex') + '.json';
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const tmp = join(dir, '.' + randomUUID() + '.tmp');
  try {
    const handle = await open(tmp, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(receipt, null, 2) + '\n');
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await link(tmp, join(dir, file));
    } catch (error) {
      if (error.code === 'EEXIST') return false;
      throw error;
    }
    return true;
  } finally {
    await unlink(tmp).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}
