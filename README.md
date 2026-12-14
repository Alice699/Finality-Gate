# Finality Gate

A QMS Testnet demo for applications that must wait for transaction finality before fulfilling an order. It contains a small Solidity registry and a wallet-free verification CLI. No frontend or custodial funds.

## 60-second demo

**A transaction can succeed before it is safe to fulfill the order.** Try both halves of the demo from the repository root. No wallet is required.

```sh
npm ci --ignore-scripts
npm run verify
node scripts/merchant-demo.mjs "$(mktemp -d)"
```

1. **Live QMS Testnet.** Open the [order transaction](https://testnet.qmsscan.io/tx/0xd2a6b4a041f93719f8dbad286308c6c6e88b649ad3082b287c30a627978bda81). The order was observed after inclusion but before finality, then finalized. `npm run verify` reads it today and returns `OBSERVED_FINAL` from one public RPC. That status alone cannot authorize fulfillment.
2. **Local merchant replay, simulated RPCs.** The same order is used to test the decision without sending transactions or shipping anything:

   | Witness behavior | Merchant decision |
   | --- | --- |
   | Behind or offline | `HOLD` |
   | Both sources agree on the finalized order | `READY_TO_FULFILL` |
   | Same order checked again | `ALREADY_RECORDED` |

The live check uses one public RPC. The replay tests the two-source policy locally; it is not a live quorum result.

## The flow

1. A merchant records a synthetic order ID and amount on-chain. The merchant address namespaces the order ID; the same merchant cannot record it twice.
2. The CLI checks the transaction, contract, merchant and exact order event. An included order stays **PENDING** until the QMS RPC's finalized head covers its block.
3. Each configured RPC must report the same canonical order block and a finalized head that covers it. The merchant path returns **FINAL** only when both agree. It then records one local eligibility decision per chain, contract, merchant and order.

QMS Testnet 2 reports its hybrid finality through the standard [EVM finalized tag](https://docs.qms.finance/for-developers/evm-compatibility/). The merchant path requires two configured sources and pins both to the Testnet 2 genesis. Different hostnames alone do not prove independence; run a local QMS node or use an RPC with demonstrably separate operation for the witness. The CLI does not verify validator signatures or prove quantum resistance by itself.

## Live evidence

- [Contract](https://testnet.qmsscan.io/address/0x4b085d888e3ef64a8e9b2dcfd0032d6ebb69c30f) · [deployment](https://testnet.qmsscan.io/tx/0x6bab347654c596579d0cae64ed9be9fbc239bbdfa8a2b1e92a6f0aa4a39bd090)
- [Order transaction](https://testnet.qmsscan.io/tx/0xd2a6b4a041f93719f8dbad286308c6c6e88b649ad3082b287c30a627978bda81) · [machine-readable fixture](evidence/qms-testnet.json)

The demo observed the order before inclusion, while awaiting finality, and after finalization at block 124532. The on-chain runtime matched the local build, and a read-only duplicate order call reverted.

Three more zero-value orders went from included but pending to finalized on that same contract. [Sample receipts](evidence/qms-testnet-samples.json) record all three transactions. These live results were observed through one public RPC. Dual-source behavior and local duplicate handling were exercised in tests and the simulated merchant replay, not against two independent live operators.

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

## Verify an order and simulate fulfillment

An order manifest contains `contract`, `merchant`, `orderId`, `amount` (a decimal string) and `txHash`. The verifier does not send transactions.

```sh
npm run verify -- path/to/order.json
npm run verify -- path/to/order.json --witness-rpc http://127.0.0.1:8545 --record-dir .finality-gate
```

The example witness assumes a synced [QMS node you operate](https://docs.qms.finance/for-developers/run-a-node/). A second dRPC alias is not a second operator. Without a witness, or if either source is unavailable, behind or disagrees, the merchant decision is `HOLD` and the command writes no fulfillment marker. A confirmed first run can return `READY_TO_FULFILL`; repeating it returns `ALREADY_RECORDED`. Exit codes: 0 on successful observation or verification, 1 for invalid input or rejected order, 2 for a hold or an unavailable result.

The [local merchant replay](#60-second-demo) exercises these decisions with simulated RPCs. The local ledger is a single-filesystem idempotency marker, not a guarantee of exactly-once shipping or delivery to an external system.

## Create a new testnet demo

Use a dedicated EVM test key stored outside the repository. Do not use a wallet that holds funds on any network. Fund the address with the [official QMS Testnet faucet](https://faucet.testnet.qms.finance). Never put customer IDs or personal data into order IDs.

```sh
npm run build
QMS_TESTNET_CONFIRM=1 node scripts/demo.mjs --key-file /private/path/testnet.key --out-dir ./demo-run
```

To repeat three synthetic orders against the published deployment instead, use `scripts/sample-orders.mjs` with the same arguments. Neither command accepts real funds.

The output directory must not already exist. The runner checks chain ID 19480, broadcasts a contract deployment and one zero-value order transaction, and saves transaction hashes before broadcasting. It does not automatically retry uncertain submissions.

## Scope

The contract accepts no payment and has no privileged owner. Amounts are test values with no currency or settlement semantics. The demo is unaudited and is not intended for production fulfillment or payments.
