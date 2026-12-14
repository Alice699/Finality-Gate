import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Interface, Wallet, getAddress, keccak256, parseEther } from 'ethers';
import { createRpc, QMS_CHAIN_ID } from '../lib/rpc.mjs';
import { verifyOrder } from '../lib/verify.mjs';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const { values } = parseArgs({ options: {
  'key-file': { type: 'string' }, 'out-dir': { type: 'string' },
} });

async function main() {
  if (process.env.QMS_TESTNET_CONFIRM !== '1' || !values['key-file'] || !values['out-dir']) {
    throw new Error('Set QMS_TESTNET_CONFIRM=1 and provide --key-file and --out-dir.');
  }
  const live = JSON.parse(await readFile(new URL('../evidence/qms-testnet.json', import.meta.url), 'utf8'));
  const wallet = new Wallet((await readFile(values['key-file'], 'utf8')).trim());
  const rpc = createRpc();
  if (BigInt(await rpc('eth_chainId')) !== QMS_CHAIN_ID) throw new Error('Unexpected network');
  const contract = getAddress(live.contract);
  const code = await rpc('eth_getCode', [contract, 'finalized']);
  if (keccak256(code) !== live.runtimeBytecodeHash) throw new Error('Unexpected testnet contract bytecode');
  const out = values['out-dir'];
  await mkdir(out, { mode: 0o700 });
  const save = (name, data) => writeFile(join(out, name), JSON.stringify(data, null, 2) + '\n', {
    flag: 'wx', mode: 0o600,
  });
  const abi = new Interface(['function record(bytes32 orderId,uint96 amount)']);
  const results = [];
  for (const amount of ['1250', '2750', '4999']) {
    const orderId = '0x' + randomBytes(32).toString('hex');
    const data = abi.encodeFunctionData('record', [orderId, amount]);
    const nonce = BigInt(await rpc('eth_getTransactionCount', [wallet.address, 'pending']));
    const gasPrice = BigInt(await rpc('eth_gasPrice'));
    const estimate = BigInt(await rpc('eth_estimateGas', [{ from: wallet.address, to: contract, data }]));
    const gasLimit = (estimate * 12n + 9n) / 10n;
    if (gasPrice * gasLimit > parseEther('0.05')) throw new Error('Fee exceeds testnet budget');
    const signed = await wallet.signTransaction({
      chainId: QMS_CHAIN_ID, type: 0, gasPrice, nonce, gasLimit, to: contract, value: 0n, data,
    });
    const txHash = keccak256(signed);
    const order = { contract, merchant: wallet.address, orderId, amount, txHash };
    await save(amount + '-order.json', order);
    if (await rpc('eth_sendRawTransaction', [signed]) !== txHash) throw new Error('Unexpected send result');
    console.error(amount + ' submitted ' + txHash);

    const observed = new Set();
    let result;
    for (let attempt = 0; attempt < 30; attempt++) {
      result = await verifyOrder(rpc, order);
      const label = result.reason ?? result.status;
      if (!observed.has(label)) console.error(amount + ' ' + label);
      observed.add(label);
      if (result.status === 'FINAL') break;
      if (result.status === 'REJECTED') throw new Error('Order rejected: ' + result.reason);
      await delay(2700);
    }
    if (result?.status !== 'FINAL') throw new Error('Order not independently re-submitted; inspect the saved transaction hash.');
    const sample = { ...order, observed: [...observed], blockNumber: result.blockNumber,
      blockHash: result.blockHash, finalizedBlock: result.finalizedBlock, finalizedHash: result.finalizedHash };
    await save(amount + '-final.json', sample);
    results.push(sample);
  }
  console.log(JSON.stringify({ chainId: Number(QMS_CHAIN_ID), sourcesUsed: 1, orders: results }, null, 2));
}
main().catch(error => {
  console.error('Sample orders: ' + error.message);
  process.exitCode = 1;
});
