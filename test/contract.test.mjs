import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { readFile } from 'node:fs/promises';
import { ContractFactory, JsonRpcProvider, id } from 'ethers';

const anvil = process.env.ANVIL_BIN;

test('registry: nonzero inputs, merchant isolation, duplicate rejection, no payments', {
  skip: !anvil && 'Set ANVIL_BIN to run the local EVM contract test',
  timeout: 25000,
}, async () => {
  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));

  const proc = spawn(anvil, ['--silent', '--host', '127.0.0.1', '--port', String(port)], { stdio: 'ignore' });
  const exited = new Promise((resolve, reject) => {
    proc.once('error', reject);
    proc.once('exit', resolve);
  });
  // Enforce cleanup even if the server never starts.
  void exited.catch(() => {});
  const url = 'http://127.0.0.1:' + port;
  const provider = new JsonRpcProvider(url, 31337, { staticNetwork: true, cacheTimeout: -1 });
  try {
    for (let i = 0; ; i++) {
      try {
        const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}', signal: AbortSignal.timeout(500) });
        if ((await response.json()).result === '0x7a69') break;
      } catch { /* Local Anvil is starting. */ }
      if (i === 29) throw new Error('Anvil did not start');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const artifact = JSON.parse(await readFile(new URL('../artifacts/FinalityGate.json', import.meta.url), 'utf8'));
    const alice = await provider.getSigner(0);
    const bob = await provider.getSigner(1);
    const gate = await new ContractFactory(artifact.abi, artifact.bytecode, alice).deploy();
    await gate.waitForDeployment();
    const key = id('local-registry-test');
    const receipt = await (await gate.record(key, 1699n)).wait();
    const event = gate.interface.parseLog(receipt.logs[0]);
    assert.equal(event.name, 'OrderRecorded');
    assert.equal(event.args[0], alice.address);
    assert.equal(event.args[1], key);
    assert.equal(event.args[2], 1699n);
    assert.equal(await gate.recordedAmount(alice.address, key), 1699n);
    await assert.rejects(gate.record.staticCall(key, 1n), error => error.revert?.name === 'DuplicateOrder');
    await assert.rejects(gate.record.staticCall(id('zero-amount'), 0n), error => error.revert?.name === 'EmptyAmount');
    await assert.rejects(gate.record.staticCall('0x' + '0'.repeat(64), 1n),
      error => error.revert?.name === 'EmptyOrderId');
    await assert.rejects(gate.record.staticCall(id('nonpayable'), 1n, { value: 1n }));
    await (await gate.connect(bob).record(key, 7n)).wait();
    assert.equal(await gate.recordedAmount(bob.address, key), 7n);
    assert.equal(await provider.getBalance(await gate.getAddress()), 0n);
  } finally {
    provider.destroy();
    proc.kill('SIGTERM');
    await exited;
  }
});
