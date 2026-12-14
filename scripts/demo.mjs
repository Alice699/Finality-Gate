import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Interface, Wallet, keccak256, parseEther, toQuantity } from 'ethers';
import { createRpc, QMS_CHAIN_ID, QMS_RPC } from '../lib/rpc.mjs';
import { verifyOrder } from '../lib/verify.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const { values } = parseArgs({
  options: { 'key-file': { type: 'string' }, 'out-dir': { type: 'string' } },
});

async function poll(read, accept) {
  for (let i = 0; i < 30; i++) {
    const result = await read();
    if (accept(result)) return result;
    await sleep(2400);
  }
  throw new Error('Timed out waiting for QMS Testnet. Inspect the saved hashes before starting a new run.');
}

async function demo() {
  if (process.env.QMS_TESTNET_CONFIRM !== '1' || !values['key-file'] || !values['out-dir']) {
    throw new Error('Set QMS_TESTNET_CONFIRM=1 and provide --key-file and --out-dir. Use a dedicated testnet key.');
  }
  const rpc = createRpc(QMS_RPC);
  if (BigInt(await rpc('eth_chainId')) !== QMS_CHAIN_ID) throw new Error('Unexpected testnet chain ID');
  const wallet = new Wallet((await readFile(values['key-file'], 'utf8')).trim());
  const out = values['out-dir'];
  await mkdir(out, { mode: 0o700 });
  const save = (name, value) => writeFile(join(out, name), JSON.stringify(value, null, 2) + '\n', {
    flag: 'wx', mode: 0o600,
  });

  async function send(label, to, data) {
    const nonce = BigInt(await rpc('eth_getTransactionCount', [wallet.address, 'pending']));
    const gasPrice = BigInt(await rpc('eth_gasPrice'));
    const estimate = BigInt(await rpc('eth_estimateGas', [{ from: wallet.address, ...(to && { to }), data }]));
    const gasLimit = (estimate * 12n + 9n) / 10n;
    const balance = BigInt(await rpc('eth_getBalance', [wallet.address, 'pending']));
    if (gasLimit * gasPrice > parseEther('0.1')) throw new Error('Estimated fee exceeds testnet budget');
    if (balance < gasLimit * gasPrice) throw new Error('Insufficient QMS testnet gas balance');
    const signed = await wallet.signTransaction({
      chainId: QMS_CHAIN_ID, type: 0, nonce, to, data, value: 0n, gasPrice, gasLimit,
    });
    const hash = keccak256(signed);
    await save(label + '.json', { hash, nonce: nonce.toString() });
    const remote = await rpc('eth_sendRawTransaction', [signed]);
    if (remote !== hash) throw new Error('RPC returned an unexpected transaction hash');
    console.error(label + ' submitted: ' + hash);
    return hash;
  }

  const artifact = JSON.parse(await readFile(new URL('../artifacts/FinalityGate.json', import.meta.url), 'utf8'));
  const deployTxHash = await send('deploy', null, artifact.bytecode);
  const deploy = await poll(() => rpc('eth_getTransactionReceipt', [deployTxHash]), Boolean);
  if (deploy.status !== '0x1' || !deploy.contractAddress) throw new Error('Deployment reverted');
  const contract = deploy.contractAddress;
  await poll(() => rpc('eth_getBlockByNumber', ['finalized', false]),
    block => block && BigInt(block.number) >= BigInt(deploy.blockNumber));
  if ((await rpc('eth_getCode', [contract, 'finalized'])).toLowerCase() !== artifact.runtimeBytecode.toLowerCase()) {
    throw new Error('Finalized deployment bytecode differs from the local build');
  }

  const iface = new Interface(artifact.abi);
  const orderId = '0x' + randomBytes(32).toString('hex');
  const amount = '1699';
  const data = iface.encodeFunctionData('record', [orderId, amount]);
  const txHash = await send('order', contract, data);
  const order = { contract, merchant: wallet.address, orderId, amount, txHash };
  await save('order-manifest.json', order);
  const observed = [];
  const result = await poll(async () => {
    const record = await verifyOrder(rpc, order);
    if (record.status === 'REJECTED') throw new Error('Order rejected: ' + record.reason);
    const label = record.reason ?? record.status;
    if (!observed.includes(label)) { observed.push(label); console.error(label); }
    return record;
  }, record => record.status === 'FINAL');

  const value = await rpc('eth_call', [{
    to: contract, data: iface.encodeFunctionData('recordedAmount', [wallet.address, orderId]),
  }, 'finalized']);
  if (iface.decodeFunctionResult('recordedAmount', value)[0] !== BigInt(amount)) {
    throw new Error('Finalized order amount differs from the expected order');
  }

  let duplicateRejected = false;
  try {
    await rpc('eth_call', [{ from: wallet.address, to: contract, data }, toQuantity(result.blockNumber)]);
  } catch (error) {
    duplicateRejected = error.rpcData === iface.getError('DuplicateOrder').selector;
  }
  if (!duplicateRejected) throw new Error('Could not independently confirm the duplicate-order revert');

  const evidence = { ...order, chainId: Number(QMS_CHAIN_ID), deployTxHash, observed,
    blockNumber: result.blockNumber, blockHash: result.blockHash, finalizedBlock: result.finalizedBlock,
    duplicateOrder: 'rejected by eth_call', expectedResult: 'FINAL',
    runtimeBytecodeHash: keccak256(artifact.runtimeBytecode),
  };
  await save('evidence.json', evidence);
  console.log(JSON.stringify(evidence, null, 2));
}
demo().catch(error => {
  console.error('Finality Gate demo: ' + error.message);
  process.exitCode = 1;
});
