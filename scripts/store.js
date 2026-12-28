import fs from 'node:fs';
import { SigningKey, Transaction, computeAddress, id, isAddress } from 'ethers';

const SELECTOR_STORE = id('store(uint256)').slice(0, 10);
const SELECTOR_RETRIEVE = id('retrieve()').slice(0, 10);
const MAX_UINT256 = (1n << 256n) - 1n;

const [valueArg, addressArg] = process.argv.slice(2);
if (!/^\d+$/.test(valueArg ?? '')) {
  console.error('Usage: node --env-file=.env scripts/store.js <uint256-value> [diamond-address]');
  process.exit(1);
}
const value = BigInt(valueArg);
if (value > MAX_UINT256) {
  console.error('Value exceeds uint256 maximum.');
  process.exit(1);
}

const key = process.env.DEPLOYER_PRIVATE_KEY;
if (!/^0x[0-9a-fA-F]{64}$/.test(key ?? '')) {
  console.error('Set DEPLOYER_PRIVATE_KEY in .env to a funded account private key (0x + 64 hex digits).');
  process.exit(1);
}

function findLatestDiamondAddress() {
  if (!fs.existsSync('deployments')) return null;
  const files = fs.readdirSync('deployments')
    .filter((name) => /^diamond-1337-\d+\.json$/.test(name))
    .sort()
    .reverse();
  for (const name of files) {
    const record = JSON.parse(fs.readFileSync(`deployments/${name}`, 'utf8'));
    if (record.complete && isAddress(record.contracts?.StoreDiamond)) {
      return record.contracts.StoreDiamond;
    }
  }
  return null;
}

const diamondAddress = addressArg || process.env.DIAMOND_ADDRESS || findLatestDiamondAddress();
if (!isAddress(diamondAddress)) {
  console.error('No deployed StoreDiamond address found.');
  console.error('Pass it as the second argument, set DIAMOND_ADDRESS, or run npm run deploy:diamond first.');
  process.exit(1);
}

const url = process.env.BESU_RPC_URL || 'http://127.0.0.1:8551';

async function rpc(method, params = []) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(json.error.message);
  return json.result;
}

async function retrieve() {
  const hex = await rpc('eth_call', [{ to: diamondAddress, data: SELECTOR_RETRIEVE }, 'latest']);
  if (!hex || hex === '0x') throw new Error('retrieve() returned empty data');
  return BigInt(hex);
}

async function waitForReceipt(hash, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const receipt = await rpc('eth_getTransactionReceipt', [hash]);
    if (receipt) return receipt;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out waiting for confirmation of ${hash}`);
}

try {
  const chainId = BigInt(await rpc('eth_chainId'));
  if (chainId !== 1337n) {
    throw new Error(`Expected Besu chain ID 1337; received ${chainId}`);
  }

  const code = await rpc('eth_getCode', [diamondAddress, 'latest']);
  if (code === '0x') {
    throw new Error(`No contract bytecode found at ${diamondAddress}. Did you pass a wallet address instead of StoreDiamond?`);
  }

  const signingKey = new SigningKey(key);
  const from = computeAddress(signingKey.publicKey);

  const before = await retrieve();
  console.log(`Diamond: ${diamondAddress}`);
  console.log(`Value before: ${before}`);

  const data = SELECTOR_STORE + value.toString(16).padStart(64, '0');
  const suggested = BigInt(await rpc('eth_gasPrice'));
  const gasPrice = suggested > 1_000_000_000n ? suggested : 1_000_000_000n;
  const gasLimit = BigInt(await rpc('eth_estimateGas', [{ from, to: diamondAddress, data }])) * 120n / 100n;

  const balance = BigInt(await rpc('eth_getBalance', [from, 'latest']));
  if (balance < gasLimit * gasPrice) {
    throw new Error('Insufficient native funds for store() gas.');
  }

  const nonce = Number(await rpc('eth_getTransactionCount', [from, 'pending']));
  const tx = Transaction.from({
    type: 0,
    chainId: 1337,
    nonce,
    gasPrice,
    gasLimit,
    to: diamondAddress,
    data,
  });
  tx.signature = signingKey.sign(tx.unsignedHash);

  const txHash = await rpc('eth_sendRawTransaction', [tx.serialized]);
  console.log(`Transaction sent: ${txHash}`);

  const receipt = await waitForReceipt(txHash);
  if (receipt.status !== '0x1') throw new Error('store() transaction failed');

  const after = await retrieve();
  console.log(`Confirmed in block ${parseInt(receipt.blockNumber, 16)}`);
  console.log(`Value after: ${after}`);
} catch (error) {
  console.error(error.shortMessage || error.message);
  process.exitCode = 1;
}
