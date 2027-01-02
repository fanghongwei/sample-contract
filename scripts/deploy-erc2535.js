import fs from 'node:fs';
import { Contract, ContractFactory, Interface, JsonRpcProvider, NonceManager, Wallet } from 'ethers';

const key = process.env.DEPLOYER_PRIVATE_KEY;
if (!/^0x[0-9a-fA-F]{64}$/.test(key ?? '')) {
  console.error('Set DEPLOYER_PRIVATE_KEY in .env to a funded account private key.');
  process.exit(1);
}
const provider = new JsonRpcProvider(process.env.BESU_RPC_URL || 'http://127.0.0.1:8551');
provider.pollingInterval = 1000;
const artifact = (name) => JSON.parse(fs.readFileSync(`artifacts/${name}.json`, 'utf8'));
const selectorsOf = (abi) => {
  const iface = new Interface(abi);
  return iface.fragments
    .filter((f) => f.type === 'function')
    .map((f) => iface.getFunction(f.name).selector);
};

let file;
try {
  if ((await provider.getNetwork()).chainId !== 1337n) throw new Error('Expected chain ID 1337');
  const wallet = new Wallet(key, provider);
  const signer = new NonceManager(wallet);
  const fees = await provider.getFeeData();
  const gasPrice = (fees.gasPrice ?? 0n) > 1_000_000_000n ? fees.gasPrice : 1_000_000_000n;
  const deployment = { chainId: 1337, deployer: wallet.address, complete: false, contracts: {}, transactions: [] };
  fs.mkdirSync('deployments', { recursive: true });
  file = `deployments/erc2535-1337-${Date.now()}.json`;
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
  const deploy = async (name, ...args) => {
    const a = artifact(name);
    const factory = new ContractFactory(a.abi, a.bytecode, signer);
    const request = await factory.getDeployTransaction(...args, { type: 0, gasPrice });
    const gasLimit = (await provider.estimateGas({ ...request, from: wallet.address })) * 120n / 100n;
    if ((await provider.getBalance(wallet.address)) < gasLimit * gasPrice) {
      throw new Error(`Insufficient native funds for ${name}`);
    }
    const contract = await factory.deploy(...args, { type: 0, gasPrice, gasLimit });
    deployment.contracts[name] = await contract.getAddress();
    await confirm(name, contract.deploymentTransaction());
    return contract;
  };

  const diamondCutFacet = await deploy('DiamondCutFacet');
  const diamond = await deploy('Diamond', wallet.address, await diamondCutFacet.getAddress());
  const diamondLoupeFacet = await deploy('DiamondLoupeFacet');
  const ownershipFacet = await deploy('OwnershipFacet');
  const counterFacet = await deploy('CounterFacet'); // CounterFacetV2 is reserved for upgrades.
  const diamondInit = await deploy('DiamondInit');

  const diamondAddr = await diamond.getAddress();
  const cut = new Contract(diamondAddr, artifact('DiamondCutFacet').abi, signer);
  const initCalldata = diamondInit.interface.encodeFunctionData('initWithCounter', [0n, 'v1']);
  const diamondCutArgs = [
    { facetAddress: await diamondLoupeFacet.getAddress(), action: 0, functionSelectors: selectorsOf(artifact('DiamondLoupeFacet').abi) },
    { facetAddress: await ownershipFacet.getAddress(), action: 0, functionSelectors: selectorsOf(artifact('OwnershipFacet').abi) },
    { facetAddress: await counterFacet.getAddress(), action: 0, functionSelectors: selectorsOf(artifact('CounterFacet').abi) },
  ];
  await send(
    'diamondCut (add loupe, ownership, counter + init)',
    await cut.diamondCut.populateTransaction(diamondCutArgs, await diamondInit.getAddress(), initCalldata)
  );

  const loupe = new Contract(diamondAddr, artifact('DiamondLoupeFacet').abi, provider);
  const counter = new Contract(diamondAddr, artifact('CounterFacet').abi, provider);
  const facetAddrs = await loupe.facetAddresses();
  if (facetAddrs.length !== 4) throw new Error(`Expected 4 facets, got ${facetAddrs.length}`);
  if (!(await loupe.supportsInterface('0x48e2b093'))) throw new Error('IDiamondLoupe ERC-165 check failed');
  const count = await counter.getCount();
  const label = await counter.getLabel();
  if (count !== 0n || label !== 'v1') throw new Error(`Unexpected counter state: count=${count}, label=${label}`);
  console.log(`Verified ${facetAddrs.length} facets; initial counter: count=${count}, label=${label}`);

  deployment.complete = true;
  save();
  console.log(`ERC-2535 Diamond deployed: ${diamondAddr}\nDeployment record: ${file}`);
} catch (error) {
  console.error(error.shortMessage || error.message);
  if (file) console.error(`Inspect ${file} before retrying; rerunning creates a new diamond.`);
  process.exitCode = 1;
} finally {
  provider.destroy();
}
