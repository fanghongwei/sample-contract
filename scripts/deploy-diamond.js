import fs from 'node:fs';
import { Contract, ContractFactory, JsonRpcProvider, NonceManager, Wallet } from 'ethers';

const key = process.env.DEPLOYER_PRIVATE_KEY;
if (!/^0x[0-9a-fA-F]{64}$/.test(key ?? '')) {
  console.error('Set DEPLOYER_PRIVATE_KEY in .env to a funded account private key.');
  process.exit(1);
}
const provider = new JsonRpcProvider(process.env.BESU_RPC_URL || 'http://127.0.0.1:8551');
provider.pollingInterval = 1000;
const artifact = (name) => JSON.parse(fs.readFileSync(`artifacts/${name}.json`, 'utf8'));
let file;
try {
  if ((await provider.getNetwork()).chainId !== 1337n) throw new Error('Expected chain ID 1337');
  const wallet = new Wallet(key, provider);
  const signer = new NonceManager(wallet);
  const fees = await provider.getFeeData();
  const gasPrice = (fees.gasPrice ?? 0n) > 1_000_000_000n ? fees.gasPrice : 1_000_000_000n;
  const deployment = { chainId: 1337, deployer: wallet.address, complete: false, contracts: {}, transactions: [] };
  fs.mkdirSync('deployments', { recursive: true });
  file = `deployments/diamond-1337-${Date.now()}.json`;
  const save = () => fs.writeFileSync(file, JSON.stringify(deployment, null, 2) + '\n');
  save();
  // Persist hashes immediately so a timeout or partial deployment is inspectable.
  const confirm = async (label, tx) => {
    const entry = { label, hash: tx.hash };
    deployment.transactions.push(entry);
    save();
    console.log(`${label}: ${tx.hash}`);
    const receipt = await tx.wait(1, 120_000);
    if (!receipt || receipt.status !== 1) throw new Error(`${label} failed`);
    entry.blockNumber = receipt.blockNumber;
    save();
  };
  const send = async (label, request) => {
    const gasLimit = (await provider.estimateGas({ ...request, from: wallet.address })) * 120n / 100n;
    if ((await provider.getBalance(wallet.address)) < gasLimit * gasPrice) {
      throw new Error(`Insufficient native funds for ${label}`);
    }
    await confirm(label, await signer.sendTransaction({ ...request, type: 0, gasPrice, gasLimit }));
  };
  const deploy = async (name) => {
    const a = artifact(name);
    const factory = new ContractFactory(a.abi, a.bytecode, signer);
    const request = await factory.getDeployTransaction({ type: 0, gasPrice });
    const gasLimit = (await provider.estimateGas({ ...request, from: wallet.address })) * 120n / 100n;
    if ((await provider.getBalance(wallet.address)) < gasLimit * gasPrice) throw new Error(`Insufficient native funds for ${name}`);
    const contract = await factory.deploy({ type: 0, gasPrice, gasLimit });
    deployment.contracts[name] = await contract.getAddress();
    await confirm(name, contract.deploymentTransaction());
    return contract;
  };
  const diamond = await deploy('StoreDiamond');
  const storeFacet = await deploy('StoreFacet');
  const incrementFacet = await deploy('IncrementFacet');
  const storeSelectors = ['store', 'retrieve'].map(name => storeFacet.interface.getFunction(name).selector);
  const incrementSelectors = [incrementFacet.interface.getFunction('increment').selector];
  for (const [facet, selectors] of [[storeFacet, storeSelectors], [incrementFacet, incrementSelectors]]) {
    const address = await facet.getAddress();
    await send(`Register ${address}`, await diamond.setFacet.populateTransaction(address, selectors));
    for (const selector of selectors) {
      if ((await diamond.facetAddress(selector)) !== address) throw new Error('Facet registration verification failed');
    }
  }
  const store = new Contract(await diamond.getAddress(), artifact('StoreFacet').abi, provider);
  console.log(`Initial stored value: ${await store.retrieve()}`);
  deployment.complete = true;
  save();
  console.log(`Diamond deployed: ${await diamond.getAddress()}\nDeployment record: ${file}`);
} catch (error) {
  console.error(error.shortMessage || error.message);
  if (file) console.error(`Inspect ${file} before retrying; rerunning creates a new diamond.`);
  process.exitCode = 1;
} finally {
  provider.destroy();
}
