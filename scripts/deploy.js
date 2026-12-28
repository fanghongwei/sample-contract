import fs from 'node:fs';
import { ContractFactory, JsonRpcProvider, Wallet, formatEther } from 'ethers';

const url = process.env.BESU_RPC_URL || 'http://127.0.0.1:8551';
const key = process.env.DEPLOYER_PRIVATE_KEY;
if (!/^0x[0-9a-fA-F]{64}$/.test(key ?? '')) {
  console.error('Set DEPLOYER_PRIVATE_KEY in .env to a funded account private key (0x + 64 hex digits).');
  process.exit(1);
}
const provider = new JsonRpcProvider(url);
provider.pollingInterval = 1000;
try {
  const network = await provider.getNetwork();
  if (network.chainId !== 1337n) throw new Error(`Expected Besu chain ID 1337; received ${network.chainId}`);
  const wallet = new Wallet(key, provider);
  const balance = await provider.getBalance(wallet.address);
  console.log(`Deployer: ${wallet.address}; native balance: ${formatEther(balance)}`);
  const artifact = JSON.parse(fs.readFileSync('artifacts/HWToken.json', 'utf8'));
  const factory = new ContractFactory(artifact.abi, artifact.bytecode, wallet);
  const fees = await provider.getFeeData();
  const suggested = fees.gasPrice ?? 1_000_000_000n;
  const gasPrice = suggested > 1_000_000_000n ? suggested : 1_000_000_000n;
  const request = await factory.getDeployTransaction({ type: 0, gasPrice });
  const gasLimit = (await provider.estimateGas({ ...request, from: wallet.address })) * 120n / 100n;
  if (balance < gasLimit * gasPrice) throw new Error('Insufficient native funds for deployment gas. HW tokens cannot pay gas.');
  const token = await factory.deploy({ type: 0, gasPrice, gasLimit });
  const transaction = token.deploymentTransaction();
  console.log(`Deployment sent: ${transaction.hash}`);
  const receipt = await transaction.wait(1, 120_000);
  if (!receipt || receipt.status !== 1) throw new Error('Deployment did not succeed');
  const address = await token.getAddress();
  const deployment = {
    chainId: 1337, address, deployer: wallet.address,
    transactionHash: transaction.hash, blockNumber: receipt.blockNumber,
    name: await token.name(), symbol: await token.symbol(),
    decimals: Number(await token.decimals()), totalSupply: (await token.totalSupply()).toString()
  };
  fs.mkdirSync('deployments', { recursive: true });
  fs.writeFileSync(`deployments/1337-${address}.json`, JSON.stringify(deployment, null, 2) + '\n');
  console.log(`HW deployed at ${address}`);
} catch (error) {
  // Avoid printing provider request payloads or the private key.
  console.error(error.shortMessage || error.message);
  process.exitCode = 1;
} finally { provider.destroy(); }
