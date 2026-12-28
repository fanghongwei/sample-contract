import fs from 'node:fs';
import { Contract, JsonRpcProvider, isAddress } from 'ethers';

// Usage: node --env-file=.env scripts/events.js [diamond-address] [fromBlock] [toBlock]
const [addressArg, fromArg, toArg] = process.argv.slice(2);
if (addressArg && !isAddress(addressArg)) {
  console.error('Usage: node --env-file=.env scripts/events.js [diamond-address] [fromBlock] [toBlock]');
  process.exit(1);
}
for (const arg of [fromArg, toArg]) {
  if (arg !== undefined && !/^\d+$|^latest$/.test(arg)) {
    console.error('fromBlock/toBlock must be a number or "latest".');
    process.exit(1);
  }
}

function findLatestDiamond() {
  if (!fs.existsSync('deployments')) return null;
  const files = fs.readdirSync('deployments')
    .filter((name) => /^diamond-1337-\d+\.json$/.test(name))
    .sort()
    .reverse();
  for (const name of files) {
    const record = JSON.parse(fs.readFileSync(`deployments/${name}`, 'utf8'));
    if (record.complete && isAddress(record.contracts?.StoreDiamond)) {
      return {
        address: record.contracts.StoreDiamond,
        deployBlock: record.transactions?.find((t) => t.label === 'StoreDiamond')?.blockNumber ?? 0,
      };
    }
  }
  return null;
}

const latestRecord = addressArg || process.env.DIAMOND_ADDRESS ? null : findLatestDiamond();
const diamondAddress = addressArg || process.env.DIAMOND_ADDRESS || latestRecord?.address;
if (!isAddress(diamondAddress)) {
  console.error('No deployed StoreDiamond address found.');
  console.error('Pass it as an argument, set DIAMOND_ADDRESS, or run npm run deploy:diamond first.');
  process.exit(1);
}

if (!fs.existsSync('artifacts/StoreFacet.json')) {
  console.error('Missing artifacts/StoreFacet.json. Run npm run compile first.');
  process.exit(1);
}
const { abi } = JSON.parse(fs.readFileSync('artifacts/StoreFacet.json', 'utf8'));

const provider = new JsonRpcProvider(process.env.BESU_RPC_URL || 'http://127.0.0.1:8551');

try {
  const network = await provider.getNetwork();
  if (network.chainId !== 1337n) {
    throw new Error(`Expected Besu chain ID 1337; received ${network.chainId}`);
  }
  if ((await provider.getCode(diamondAddress)) === '0x') {
    throw new Error(`No contract bytecode found at ${diamondAddress}. Did you pass a wallet address instead of StoreDiamond?`);
  }

  // Events are emitted by the diamond, so query the diamond address with the facet ABI.
  const diamond = new Contract(diamondAddress, abi, provider);
  const fromBlock = fromArg === undefined ? (latestRecord?.deployBlock ?? 0) : (fromArg === 'latest' ? 'latest' : Number(fromArg));
  const toBlock = toArg === undefined || toArg === 'latest' ? 'latest' : Number(toArg);

  console.log(`Diamond: ${diamondAddress}`);
  console.log(`Blocks: ${fromBlock} -> ${toBlock}`);

  const logs = await diamond.queryFilter(diamond.filters.ValueStored(), fromBlock, toBlock);
  if (logs.length === 0) {
    console.log('No ValueStored events found.');
  }
  for (const log of logs) {
    const block = await log.getBlock();
    console.log(
      `block=${log.blockNumber} time=${new Date(block.timestamp * 1000).toISOString()} ` +
      `caller=${log.args.caller} value=${log.args.value} tx=${log.transactionHash}`
    );
  }
  console.log(`Total: ${logs.length}`);
} catch (error) {
  console.error(error.shortMessage || error.message);
  process.exitCode = 1;
} finally {
  provider.destroy();
}
