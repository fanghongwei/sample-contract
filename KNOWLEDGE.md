# sample-contract: Knowledge Notes

Notes collected while working on this project (Solidity, OpenZeppelin, Besu, diamond pattern, ethers scripts).

## 1. Solidity version and pragma

- `package.json` pins `solc` to `0.8.30`; `scripts/compile.js` refuses to run if the loaded compiler differs.
- `^` (caret) means "this version or newer, but not the next breaking version":
  - `^0.8.20` = `>=0.8.20 <0.9.0`
  - `0.8.30` (no caret) = exactly `0.8.30`
- Floating pragma (`^`): good for libraries meant to be reused by others.
- Locked pragma: good for contracts you deploy yourself, since the source always matches the tested compiler.
- Decision: all contracts stay on `pragma solidity ^0.8.20;` (we tried `0.8.30`, tests passed, then reverted by choice).
- Contracts using the pragma: `HWToken.sol`, `diamond/StoreDiamond.sol`, `StoreFacet.sol`, `IncrementFacet.sol`, `LibStore.sol`.

## 2. OpenZeppelin (`@openzeppelin/contracts`)

- Installed: `5.4.0`. `ERC20.sol` uses `pragma solidity ^0.8.20;`. Across the package the highest minimum is `^0.8.26`, so `solc 0.8.30` is compatible.
- Newer releases (as of Dec 2026):

| Version | Notes |
| --- | --- |
| `5.6.1` | Stable (Feb 2026). Drop-in upgrade; core contracts still `^0.8.20`. |
| `5.7.0` | Latest stable (Jul 2026). Core contracts need `^0.8.31`, so `solc` must be `>=0.8.31`. |
| `5.8.0-rc.0` | Pre-release (Dec 2026). |

- Check yourself: `npm view @openzeppelin/contracts dist-tags`.

## 3. EVM version (`evmVersion`)

- Where it is set: `scripts/compile.js` (`evmVersion: 'london'`), recorded in every `artifacts/*.json`, and `hardfork: 'london'` in the Ganache tests.
- If `evmVersion` is omitted, `solc` uses its default (roughly: shanghai for 0.8.20+, cancun for 0.8.25+, prague for 0.8.30+).
- Rule: compile for an EVM version **no newer than the chain's fork**. Newer bytecode on an older chain fails with `Invalid opcode`; older bytecode on a newer chain is fine.

### How the local Besu chain was checked (`npm run evm-version`)

Probing `http://localhost:8551` with `eth_call` showed: client `besu/v26.10.0`, chain ID `1337`, `BASEFEE` works, `PUSH0` / `TLOAD` / `MCOPY` / `CLZ` fail. The chain runs **London**.

You can also read the `londonBlock` / `shanghaiTime` / `cancunTime` keys in `besu-local/network/genesis.json`.

#### How the bytecode probes in `scripts/evm-version.js` work

When `eth_call` is sent with **`data` and no `to` address**, the node executes `data` as temporary contract-creation bytecode (read-only simulation; nothing is deployed). If the EVM recognizes the tested opcode it returns bytes; otherwise it fails with `Invalid opcode`.

Common helper opcodes: `60 XX` = `PUSH1 XX`, `52` = `MSTORE` (store 32 bytes to memory), `f3` = `RETURN`.

| Fork | Probe | Raw `data` / call | Breakdown |
| --- | --- | --- | --- |
| Istanbul | `CHAINID` (`0x46`) | `0x4660005260206000f3` | `CHAINID` → `MSTORE(0)` → `RETURN(0, 32)` |
| London | `BASEFEE` (`0x48`) | `0x4860005260206000f3` | `BASEFEE` → `MSTORE(0)` → `RETURN(0, 32)` |
| Shanghai | `PUSH0` (`0x5f`) | `0x5f5f5260205ff3` | `PUSH0`, `PUSH0` → `MSTORE(0, 0)` → `RETURN(0, 32)` |
| Cancun | `TLOAD` (`0x5c`) | `0x60005c60005260206000f3` | `TLOAD(0)` → `MSTORE(0)` → `RETURN(0, 32)` |
| Cancun | `MCOPY` (`0x5e`) | `0x6000600060005e60016000f3` | `MCOPY(dest=0, src=0, size=0)` → `RETURN(0, 1)` |
| Prague | `BLS12 G1ADD` (`0x0b`) | `to: 0x...000b`, 256 zero bytes | Precompile returns 128 zero bytes on Prague, `0x` before Prague |
| Osaka | `CLZ` (`0x1e`) | `0x60011e60005260206000f3` | `CLZ(1)` → `MSTORE(0)` → `RETURN(0, 32)` |

### Fork reference

| Fork | Mainnet date | Genesis key | Key additions |
| --- | --- | --- | --- |
| London | Aug 5, 2021 | `londonBlock` | `BASEFEE` (EIP-1559) |
| Shanghai | Apr 12, 2023 | `shanghaiTime` | `PUSH0` |
| Cancun | Mar 13, 2024 | `cancunTime` | `TLOAD`/`TSTORE`, `MCOPY` |
| Prague | May 7, 2025 | `pragueTime` | EIP-7702, BLS12-381 precompiles |
| Osaka | Dec 3, 2025 | `osakaTime` | `CLZ`, P-256 precompile |

- Besu `26.x` supports all of these. London forks use block numbers; later forks use Unix timestamps (`0` = active from genesis).
- Do not set a new fork to `0` on an already-running chain without resetting data. Use a future timestamp on all nodes instead.
- Ganache `7.9.2` only goes up to Shanghai, so Cancun or newer needs a different local test runner.

### Impact of EVM upgrades on existing contracts

Normally none. Edge cases:

| Upgrade | Possible impact |
| --- | --- |
| London → Shanghai | Effectively none. |
| Shanghai → Cancun | `SELFDESTRUCT` no longer deletes code/storage (EIP-6780). |
| Cancun → Prague | EOAs can have code (EIP-7702), which breaks `tx.origin` / `extcodesize == 0` checks. Calldata costs more (EIP-7623). |
| Prague → Osaka | Per-transaction gas cap of ~16.78M (EIP-7825). `MODEXP` repriced. |

None of the contracts in this repo rely on these behaviours.

## 4. Local Besu network (`~/workspace/besu-local`)

- 6 QBFT validators (ports 8545-8550) plus a non-validator RPC node on **8551**. Chain ID `1337`, **2.00 s/block** (`blockperiodseconds: 2`, ~1,800 blocks/hour even when empty), min gas price 1 gwei.
- Default `eth_getLogs` max block range (`--rpc-max-logs-range`): **5,000 blocks** (~2.8 hours of blocks). Queries spanning more than 5,000 blocks fail with JSON-RPC error `-32005` (`Requested range exceeds maximum RPC range limit`).
- Start / reset: `./start.sh`. Reset: `docker compose down -v && rm -rf network && ./start.sh`.
- The prefunded `0xc0ffee...4979` to `...4988` addresses in `qbft-config.json` have **no known private keys**, and validator node keys are not funded.
- To get a usable funded account, add the deployer address to `alloc` in `qbft-config.json` and reset the chain. The deployer address (`0x05c324Cb0d3c81167aE8f1043675865cCCF73846`) was added with 10,000 ETH.
- `qbft-config.json` edits only apply when a new network is generated.
- Check balance, nonce and code of an address with `eth_getBalance`, `eth_getTransactionCount`, `eth_getCode`.

## 5. Scripts in this repo

| Command | Script | What it does |
| --- | --- | --- |
| `npm run compile` | `scripts/compile.js` | Compiles to `artifacts/*.json` (ABI + bytecode). |
| `npm test` | | Compile + run Node tests on in-memory Ganache. |
| `npm run deploy` | `scripts/deploy.js` | Deploys `HWToken` to Besu. |
| `npm run deploy:diamond` | `scripts/deploy-diamond.js` | Deploys `StoreDiamond`, `StoreFacet`, `IncrementFacet` and registers selectors. |
| `npm run store -- 42 [addr]` | `scripts/store.js` | Calls `store(42)` through the diamond (raw JSON-RPC + `SigningKey`/`Transaction`, no `Contract`/`Wallet`/ABI). |
| `npm run increment [-- addr]` | `scripts/increment.js` | Calls `increment()` through the diamond (raw JSON-RPC + `SigningKey`/`Transaction`, no `Contract`/`Wallet`/ABI). |
| `npm run events [-- addr from to]` | `scripts/events.js` | Lists `ValueStored` events. |
| `npm run evm-version [-- rpc-url]` | `scripts/evm-version.js` | Probes an RPC node to detect its active EVM version. |

- Needs `.env` with `BESU_RPC_URL` and `DEPLOYER_PRIVATE_KEY` (a funded account). `.env` is git-ignored; never share or commit a real key.
- The diamond address comes from `deployments/diamond-1337-<timestamp>.json` -> `contracts.StoreDiamond` (only when `"complete": true`), or from the printed `Diamond deployed: 0x...`. It can also be passed as an argument or set as `DIAMOND_ADDRESS` in `.env`.
- Every `deploy:diamond` run creates a **new** diamond. Do not re-run it to upgrade.

### Troubleshooting

- **`could not decode result data`**: there is no contract at the address you passed (for example the deployer wallet address). `store.js` and `increment.js` now check for bytecode first.
- **`could not coalesce error`** (on `npm run events`): ethers wrapping Besu's `-32005` error (`Requested range exceeds maximum RPC range limit`) when `fromBlock -> toBlock` exceeds Besu's 5,000-block `eth_getLogs` cap. Pass a narrower range (≤ 5,000 blocks) or chunk the query.
- **Deploy fails with insufficient funds / record shows `"complete": false`, `"contracts": {}`**: the deployer has 0 balance on this chain. Fund it (section 4).

## 6. Diamond pattern

- `StoreDiamond` only routes selectors to facets using `delegatecall`. State lives in the diamond, so facets can be swapped without losing data.
- `StoreFacet`: `store(uint256)`, `retrieve()`, event `ValueStored(address indexed caller, uint256 value)`.
- `IncrementFacet`: `increment()` adds 1. `IncrementFacetV2` adds 2.
- `LibStore`: shared storage at slot `keccak256("sample-contract.store.storage.v1")`.
- `store`/`increment` are callable by anyone; only `setFacet` is owner-restricted.
- Not full ERC-2535 (no `diamondCut` / loupe).

### Adding a new struct to `LibStore`

Yes, and the **diamond address does not change**. Deploy the new facet and call `setFacet(newFacet, selectors)` on the existing diamond.

- **Option 1 (best for separate data)**: a new struct with its own slot constant and accessor.
  ```solidity
  bytes32 internal constant EXTRA_SLOT = keccak256("sample-contract.extra.storage.v1");
  struct ExtraLayout { string note; uint256 updatedAt; }
  function extraLayout() internal pure returns (ExtraLayout storage s) {
      bytes32 slot = EXTRA_SLOT;
      assembly { s.slot := slot }
  }
  ```
- **Option 2**: append new fields at the **end** of `Layout`.
- Rules: never change `SLOT`; never reorder, remove or retype existing fields.

## 7. ABI

- ABIs are generated by `npm run compile` into `artifacts/<Contract>.json` (`abi` and `bytecode` fields).
- Use the **facet's ABI with the diamond's address**: `new Contract(diamondAddress, storeFacetAbi, signer)`. The diamond itself has no ABI for `store` / `retrieve`.
- There is no way to recover an ABI from a deployed address (only bytecode is on-chain) unless the source was verified on an explorer/Sourcify.

### Without the ABI file

Human-readable ABI (ethers):
```js
const abi = [
  'function store(uint256 value)',
  'function retrieve() view returns (uint256)',
  'function increment()',
  'event ValueStored(address indexed caller, uint256 value)',
];
```

### Without `Wallet` and `Contract` (raw JSON-RPC)

| Item | Value |
| --- | --- |
| `store(uint256)` selector | `0x6057361d` |
| `retrieve()` selector | `0x2e64cec1` |
| `increment()` selector | `0xd09de08a` |
| `ValueStored` topic0 | `0x0e206f5529831e9b05b13e53145833f40b1e2fc5fc831b7c6a24301d4ea43c39` |

- **Reads** work with plain `fetch`: `eth_call` with `data: '0x2e64cec1'`, and `eth_getLogs`.
- **Writes** need a signed transaction (`eth_sendRawTransaction`). Besu does not sign for you, and Node's `crypto` has no keccak256, so some library is needed (for example ethers' `Transaction` + `SigningKey` + `computeAddress`, or `@noble/*`). `scripts/store.js` and `scripts/increment.js` use this pattern directly.

### How to get a 4-byte function selector & why `.slice(0, 10)`

A function selector is the **first 4 bytes** of the Keccak-256 hash of the function's canonical signature:

```js
import { id } from 'ethers';
const SELECTOR_INCREMENT = id('increment()').slice(0, 10); // '0xd09de08a'
const SELECTOR_STORE = id('store(uint256)').slice(0, 10);  // '0x6057361d'
```

- **Other ways to compute it:**
  - CLI: `node -e "import('ethers').then(({ id }) => console.log(id('increment()').slice(0, 10)))"`
  - Solidity: `IncrementFacet.increment.selector` or `bytes4(keccak256("increment()"))`
  - Foundry: `cast sig "increment()"`
- **Canonical signature rules:** function name + parameter types only — **no spaces, no parameter names, no return types**, and expand aliases (`uint` → `uint256`, `int` → `int256`).
- **Why `.slice(0, 10)`:** `id(...)` returns a 32-byte hex string with a `0x` prefix:
  - `0x` = **2** characters
  - 4 bytes × 2 hex chars per byte = **8** characters
  - `2 + 8` = **10** characters total (`"0xd09de08a"`).

## 8. Events, filters and topics

`const logs = await diamond.queryFilter(diamond.filters.ValueStored(), fromBlock, toBlock);`

- `diamond.filters.ValueStored(...)` builds a filter object from the ABI. No network call happens. Arguments filter **indexed** params only (`caller`).
- `queryFilter` sends `eth_getLogs` and returns decoded `EventLog` objects: `log.args.caller`, `log.args.value` (bigint), `log.blockNumber`, `log.transactionHash`.
- Events from `delegatecall` are emitted by the **diamond address**, so query the diamond with the facet ABI.

### Topics (raw `eth_getLogs`)

- `topics[0]` = `keccak256("ValueStored(address,uint256)")`, the event signature hash (types only, no spaces or names). `ethers.id('ValueStored(address,uint256)')` recomputes it.
- `topics[1]` = `caller` (indexed), left-padded to 32 bytes. `topics[2..]` would be further indexed args.
- `data` = non-indexed args (`value`, 32 bytes).
- `topics` match **by position**:
  ```js
  topics: [SIG]                  // all ValueStored events
  topics: [SIG, paddedCaller]    // only this caller
  topics: [null, paddedCaller]   // any event, first indexed arg = caller
  topics: [[SIG, OTHER_SIG]]     // either event type
  ```
- Decode: `caller = '0x' + log.topics[1].slice(26)`, `value = BigInt(log.data)`.
