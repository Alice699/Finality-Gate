# Finality Gate

A QMS Testnet demo for applications that must wait for transaction finality before fulfilling an order. It contains a small Solidity registry and a wallet-free verification CLI. No frontend or custodial funds.

## The flow

1. A merchant records a synthetic order ID and amount on-chain. The merchant address namespaces the order ID; the same merchant cannot record it twice.
2. The CLI checks the transaction, contract, merchant and exact order event. An included order stays **PENDING** until the QMS RPC's finalized head covers its block.
3. The CLI checks that the transaction still belongs to the canonical block at that height. Only then does it return **FINAL**. An optional local ledger can record that decision once per chain, contract, merchant and order.

QMS Testnet 2 reports its hybrid finality through the standard [EVM finalized tag](https://docs.qms.finance/for-developers/evm-compatibility/). The CLI trusts its chosen QMS RPC to report a correct finalized head. It does not verify validator signatures or prove quantum resistance by itself.

## Live evidence

- [Contract](https://testnet.qmsscan.io/address/0x4b085d888e3ef64a8e9b2dcfd0032d6ebb69c30f) · [deployment](https://testnet.qmsscan.io/tx/0x6bab347654c596579d0cae64ed9be9fbc239bbdfa8a2b1e92a6f0aa4a39bd090)
- [Order transaction](https://testnet.qmsscan.io/tx/0xd2a6b4a041f93719f8dbad286308c6c6e88b649ad3082b287c30a627978bda81) · [machine-readable fixture](evidence/qms-testnet.json)

The demo observed the order before inclusion, while awaiting finality, and after finalization at block 124532. The on-chain runtime matched the local build, and a read-only duplicate order call reverted.

After installing dependencies, run `npm run verify` to check the published order. This neither requires a wallet nor sends a transaction.

## Run locally

Requires Node.js 22+ and npm.

```sh
npm ci --ignore-scripts
npm run build
npm test
```

The default suite tests the CLI's decision logic, including missing finality, RPC errors, wrong order details, stale blocks and duplicate local records. Install [Anvil](https://getfoundry.sh/anvil/overview/) to also test the compiled contract on a local EVM:

```sh
ANVIL_BIN="$(command -v anvil)" npm test
```

## Verify a testnet order

Run the verifier with an order manifest containing `contract`, `merchant`, `orderId`, `amount` (a decimal string) and `txHash`. It does not sign or send transactions.

```sh
npm run verify -- path/to/order.json
npm run verify -- path/to/order.json --record-dir .finality-gate
```

Exit codes: 0 for final, 1 for invalid or rejected, 2 for pending or unavailable data. On a repeat, the local ledger returns `recorded: false`. The ledger is a single-filesystem idempotency marker, not a guarantee of exactly-once delivery to an external fulfillment system.

## Create a new testnet demo

Use a dedicated EVM test key stored outside the repository. Do not use a wallet that holds funds on any network. Fund the address with the [official QMS Testnet faucet](https://faucet.testnet.qms.finance). Never put customer IDs or personal data into order IDs.

```sh
npm run build
QMS_TESTNET_CONFIRM=1 node scripts/demo.mjs --key-file /private/path/testnet.key --out-dir ./demo-run
```

The output directory must not already exist. The runner checks chain ID 19480, broadcasts a contract deployment and one zero-value order transaction, and saves transaction hashes before broadcasting. It does not automatically retry uncertain submissions.

## Scope

The contract accepts no payment and has no privileged owner. Amounts are test values with no currency or settlement semantics. The demo is unaudited and is not intended for production fulfillment or payments.
