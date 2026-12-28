# sample-contract

ERC-20 token for the local Besu QBFT network, implemented using OpenZeppelin.

- Contract: `HWToken` (`contracts/HWToken.sol`)
- Name and symbol: **HW**
- Decimals: **18**
- Fixed supply: **1,000,000 HW**, issued to the deployer
- Standard transfers, allowances, approvals and `transferFrom`
- No external mint function, admin privileges, transfer tax or upgrade mechanism

## Install and test

Requires Node.js 22 or later and npm.

```bash
cd ~/workspace/sample-contract
npm install
npm test
```

The tests deploy to an isolated in-memory London EVM and check supply, transfers,
allowances and rejected transactions. They do not alter your Besu network.
`npm run compile` writes ABI and bytecode to `artifacts/HWToken.json`.
Compilation explicitly targets London to match besu-local's genesis and avoid
unsupported newer EVM opcodes.

## Deploy to besu-local

Ensure your Besu validators and RPC node are running. Default endpoint:
`http://127.0.0.1:8551`, chain ID `1337`. You can use a validator RPC endpoint
such as port `8545` by changing `BESU_RPC_URL`.

```bash
cp .env.example .env
```

Edit `.env` and set `DEPLOYER_PRIVATE_KEY` to a funded account's private key
(`0x` followed by 64 hexadecimal characters). `.env` is ignored by Git.

The existing besu-local genesis prefunds addresses whose signing keys are not
included in that repository. You need a signing key for a funded account, or a
transfer of native funds from an accessible funded account to your deployer.
Validator node keys do not unlock the prefunded balances. Do not regenerate the
existing genesis or delete chain data to fund an account.

HW is an ERC-20 token; deployment and transfers still require the chain's native
currency for gas. The deployer receives all HW tokens on deployment.

```bash
npm run deploy
```

The script verifies chain ID 1337, estimates gas, checks funds, sends the
transaction, and waits up to 120 seconds for confirmation. It prints the token
address and saves a receipt summary in `deployments/1337-<address>.json`.
If a confirmation times out, inspect the printed transaction hash before
rerunning: a repeated deployment creates another token contract.

## Query the deployed token

Replace `TOKEN_ADDRESS` with the address printed after deployment:

```bash
curl -s http://localhost:8551 \
  -H 'Content-Type: application/json' \
  --data '{"jsonrpc":"2.0","method":"eth_call","params":[{"to":"TOKEN_ADDRESS","data":"0x18160ddd"},"latest"],"id":1}'
```

This calls `totalSupply()` and returns hexadecimal base units. Divide the decoded
value by `10^18` for HW units. Import the contract address into your wallet as a
custom token on chain 1337 to see balances.

Reference: https://docs.openzeppelin.com/contracts/5.x/erc20

## Diamond pattern with a StoreFacet

A runnable teaching example lives in `contracts/diamond/`:

- `StoreDiamond.sol`: one public address; routes each function selector to a facet using `delegatecall`. The deployer owns route changes.
- `StoreFacet.sol`: `store(uint256)` and `retrieve()` write/read a value.
- `IncrementFacet.sol`: `increment()` updates the same value; V2 increments by two.
- `LibStore.sol`: defines a namespaced storage slot shared by the facets.

```text
Caller → StoreDiamond address
           ├─ store / retrieve → StoreFacet
           └─ increment        → IncrementFacet (replaceable with V2)
                All state remains at StoreDiamond
```

Run the example's deployment, calls, and upgrade assertions on an isolated local EVM:

```bash
npm run compile
node --test test/diamond.test.js
```

`test/diamond.test.js` shows the complete ethers deployment sequence. Register the
facet selectors with the diamond, then attach the facet ABI to the **diamond address**:

```js
const selectors = ['store', 'retrieve'].map(
  name => storeFacet.interface.getFunction(name).selector
);
await (await diamond.setFacet(await storeFacet.getAddress(), selectors)).wait();

const store = new Contract(await diamond.getAddress(), storeFacet.interface, signer);
await (await store.store(42)).wait();
console.log(await store.retrieve()); // 42n
```

The test stores 42, increments to 43 through a different facet, replaces that
facet with V2, and increments to 45. Replacing code preserves the value because
`delegatecall` uses the diamond's storage. Calling a facet address directly uses
that facet's separate storage instead. Events are emitted from the diamond, and
`msg.sender` remains the original caller.

Store and increment are intentionally callable by anyone; only `setFacet` is
owner-restricted. A zero facet address removes a route. Storage upgrades must
preserve the slot and existing field order/types; append new fields only.
Facet constructors do not initialize diamond storage.

This example demonstrates the diamond pattern, **not full ERC-2535 compliance**:
it uses a small custom `setFacet` API and omits the standard `diamondCut`, full
loupe introspection, and initializer flow. See [ERC-2535](https://eips.ethereum.org/EIPS/eip-2535)
for the complete standard. It is a learning sample, not an audited implementation.
The existing `npm run deploy` still deploys HWToken; the diamond test deploys only
to the in-memory chain.

### Deploy the diamond to Besu

With besu-local running, configure the existing `.env` (do not overwrite it if
already configured):

```dotenv
BESU_RPC_URL=http://127.0.0.1:8551
DEPLOYER_PRIVATE_KEY=0xYOUR_FUNDED_ACCOUNT_PRIVATE_KEY
```

```bash
npm run deploy:diamond
```

This deploys StoreDiamond, StoreFacet, and IncrementFacet, then sends two owner
transactions to register the selectors. It verifies the routes and reads the
initial value (0). V2 is reserved for the upgrade example and is not deployed.
Use the printed **diamond address** with the StoreFacet or IncrementFacet ABI.
The deployer becomes the diamond's upgrade owner. Store and increment remain
permissionless, as described above.

Transaction hashes and addresses are recorded in `deployments/diamond-1337-*.json`.
If interrupted or timed out, inspect that record and transaction receipts before
retrying: this command creates a fresh deployment on every run, and does not
resume partial deployments. `complete: true` means registration was verified.
