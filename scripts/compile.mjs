import { readFile, mkdir, writeFile } from 'node:fs/promises';
import solc from 'solc';

const path = 'src/FinalityGate.sol';
export async function compile() {
  const input = {
    language: 'Solidity',
    sources: { [path]: { content: await readFile(new URL('../' + path, import.meta.url), 'utf8') } },
    settings: {
      evmVersion: 'shanghai',
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } },
    },
  };
  const result = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (result.errors ?? []).filter(diagnostic => diagnostic.severity === 'error');
  if (errors.length) throw new Error(errors.map(error => error.formattedMessage).join('\n'));
  const contract = result.contracts[path].FinalityGate;
  return {
    compiler: solc.version(),
    abi: contract.abi,
    bytecode: '0x' + contract.evm.bytecode.object,
    runtimeBytecode: '0x' + contract.evm.deployedBytecode.object,
  };
}

const out = new URL('../artifacts/', import.meta.url);
await mkdir(out, { recursive: true });
await writeFile(new URL('FinalityGate.json', out), JSON.stringify(await compile(), null, 2) + '\n');
