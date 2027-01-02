import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { network } from 'hardhat';
import { BrowserProvider, Contract, ContractFactory, Interface, ZeroAddress } from 'ethers';

const artifact = (name) => JSON.parse(fs.readFileSync(`artifacts/${name}.json`, 'utf8'));

const FacetCutAction = { Add: 0, Replace: 1, Remove: 2 };

function selectorsOf(abi, names) {
  const iface = new Interface(abi);
  return (names ?? iface.fragments.filter((f) => f.type === 'function').map((f) => f.name))
    .map((name) => iface.getFunction(name).selector);
}

test('full ERC-2535 diamond: diamondCut, loupe, ERC-165, ERC-173, upgrades, and invariants', async () => {
  const conn = await network.create();
  const provider = new BrowserProvider(conn.provider);
  provider.pollingInterval = 10;
  try {
    const owner = await provider.getSigner(0);
    const user = await provider.getSigner(1);
    const newOwner = await provider.getSigner(2);
    const ownerAddr = await owner.getAddress();
    const userAddr = await user.getAddress();
    const newOwnerAddr = await newOwner.getAddress();

    const deploy = async (name, ...args) => {
      const a = artifact(name);
      const c = await new ContractFactory(a.abi, a.bytecode, owner).deploy(...args);
      await c.waitForDeployment();
      return c;
    };

    // 1. Deploy DiamondCutFacet, Diamond, core facets, CounterFacet, and DiamondInit.
    const diamondCutFacet = await deploy('DiamondCutFacet');
    const diamond = await deploy('Diamond', ownerAddr, await diamondCutFacet.getAddress());
    const diamondLoupeFacet = await deploy('DiamondLoupeFacet');
    const ownershipFacet = await deploy('OwnershipFacet');
    const counterFacet = await deploy('CounterFacet');
    const counterFacetV2 = await deploy('CounterFacetV2');
    const diamondInit = await deploy('DiamondInit');

    const diamondAddr = await diamond.getAddress();
    const cutAddr = await diamondCutFacet.getAddress();
    const loupeAddr = await diamondLoupeFacet.getAddress();
    const ownershipAddr = await ownershipFacet.getAddress();
    const counterAddr = await counterFacet.getAddress();
    const counterV2Addr = await counterFacetV2.getAddress();
    const initAddr = await diamondInit.getAddress();

    const cut = new Contract(diamondAddr, artifact('DiamondCutFacet').abi, owner);
    const loupe = new Contract(diamondAddr, artifact('DiamondLoupeFacet').abi, user);
    const ownership = new Contract(diamondAddr, artifact('OwnershipFacet').abi, owner);
    const counter = new Contract(diamondAddr, artifact('CounterFacet').abi, user);
    const counterV2 = new Contract(diamondAddr, artifact('CounterFacetV2').abi, user);

    // 2. Atomic multi-facet diamondCut with DiamondInit.initWithCounter(10, "v1").
    const loupeSelectors = selectorsOf(artifact('DiamondLoupeFacet').abi);
    const ownershipSelectors = selectorsOf(artifact('OwnershipFacet').abi);
    const counterSelectors = selectorsOf(artifact('CounterFacet').abi);
    const initCalldata = diamondInit.interface.encodeFunctionData('initWithCounter', [10n, 'v1']);

    const initCut = [
      { facetAddress: loupeAddr, action: FacetCutAction.Add, functionSelectors: loupeSelectors },
      { facetAddress: ownershipAddr, action: FacetCutAction.Add, functionSelectors: ownershipSelectors },
      { facetAddress: counterAddr, action: FacetCutAction.Add, functionSelectors: counterSelectors },
    ];
    const cutReceipt = await (await cut.diamondCut(initCut, initAddr, initCalldata)).wait();
    assert.equal(cutReceipt.logs[0].address, diamondAddr);
    const cutEvent = cut.interface.parseLog(cutReceipt.logs[0]);
    assert.equal(cutEvent.name, 'DiamondCut');
    assert.equal(cutEvent.args._diamondCut.length, 3);
    assert.equal(cutEvent.args._init, initAddr);
    assert.equal(cutEvent.args._calldata, initCalldata);

    // 3. Full IDiamondLoupe introspection.
    const addresses = await loupe.facetAddresses();
    assert.deepEqual([...addresses], [cutAddr, loupeAddr, ownershipAddr, counterAddr]);

    const allFacets = await loupe.facets();
    assert.equal(allFacets.length, 4);
    assert.equal(allFacets[0].facetAddress, cutAddr);
    assert.deepEqual([...allFacets[0].functionSelectors], selectorsOf(artifact('DiamondCutFacet').abi));
    assert.equal(allFacets[1].facetAddress, loupeAddr);
    assert.deepEqual([...allFacets[1].functionSelectors], loupeSelectors);
    assert.equal(allFacets[2].facetAddress, ownershipAddr);
    assert.deepEqual([...allFacets[2].functionSelectors], ownershipSelectors);
    assert.equal(allFacets[3].facetAddress, counterAddr);
    assert.deepEqual([...allFacets[3].functionSelectors], counterSelectors);

    assert.deepEqual([...(await loupe.facetFunctionSelectors(counterAddr))], counterSelectors);
    assert.equal(await loupe.facetAddress(counter.interface.getFunction('increment').selector), counterAddr);

    // 4. ERC-165 supportsInterface checks.
    assert.equal(await loupe.supportsInterface('0x01ffc9a7'), true); // IERC165
    assert.equal(await loupe.supportsInterface('0x1f931c1c'), true); // IDiamondCut
    assert.equal(await loupe.supportsInterface('0x48e2b093'), true); // IDiamondLoupe
    assert.equal(await loupe.supportsInterface('0x7f5828d0'), true); // IERC173
    assert.equal(await loupe.supportsInterface('0xffffffff'), false);

    // 5. Business calls initialized by DiamondInit.
    assert.equal(await counter.getCount(), 10n);
    assert.equal(await counter.getLabel(), 'v1');
    await (await counter.increment()).wait();
    assert.equal(await counter.getCount(), 11n);
    await (await counter.setLabel('updated')).wait();
    assert.equal(await counter.getLabel(), 'updated');

    // 6. Atomic upgrade: Replace increment() with CounterFacetV2 and Add reset().
    const incSelector = counter.interface.getFunction('increment').selector;
    const resetSelector = counterV2.interface.getFunction('reset').selector;
    await (await cut.diamondCut(
      [
        { facetAddress: counterV2Addr, action: FacetCutAction.Replace, functionSelectors: [incSelector] },
        { facetAddress: counterV2Addr, action: FacetCutAction.Add, functionSelectors: [resetSelector] },
      ],
      ZeroAddress,
      '0x'
    )).wait();

    assert.equal(await counter.getCount(), 11n);
    assert.equal(await counter.getLabel(), 'updated');
    assert.equal(await loupe.facetAddress(incSelector), counterV2Addr);
    assert.equal(await loupe.facetAddress(resetSelector), counterV2Addr);
    assert.deepEqual([...(await loupe.facetAddresses())], [cutAddr, loupeAddr, ownershipAddr, counterAddr, counterV2Addr]);
    await (await counter.increment()).wait();
    assert.equal(await counter.getCount(), 21n);
    await (await counterV2.reset()).wait();
    assert.equal(await counter.getCount(), 0n);

    // 7. Remove action: remove reset(), then remove increment() so CounterFacetV2 disappears from facetAddresses.
    await (await cut.diamondCut(
      [{ facetAddress: ZeroAddress, action: FacetCutAction.Remove, functionSelectors: [resetSelector] }],
      ZeroAddress,
      '0x'
    )).wait();
    assert.equal(await loupe.facetAddress(resetSelector), ZeroAddress);
    await assert.rejects(counterV2.reset.staticCall());
    assert.deepEqual([...(await loupe.facetFunctionSelectors(counterV2Addr))], [incSelector]);

    await (await cut.diamondCut(
      [{ facetAddress: ZeroAddress, action: FacetCutAction.Remove, functionSelectors: [incSelector] }],
      ZeroAddress,
      '0x'
    )).wait();
    assert.equal(await loupe.facetAddress(incSelector), ZeroAddress);
    await assert.rejects(counter.increment.staticCall());
    assert.deepEqual([...(await loupe.facetAddresses())], [cutAddr, loupeAddr, ownershipAddr, counterAddr]);
    assert.deepEqual([...(await loupe.facetFunctionSelectors(counterV2Addr))], []);

    // 8. Error cases & invariants.
    const getCountSelector = counter.interface.getFunction('getCount').selector;
    // Non-owner diamondCut.
    await assert.rejects(cut.connect(user).diamondCut([], ZeroAddress, '0x'));
    // Duplicate Add.
    await assert.rejects(cut.diamondCut(
      [{ facetAddress: counterAddr, action: FacetCutAction.Add, functionSelectors: [getCountSelector] }],
      ZeroAddress,
      '0x'
    ));
    // Replace missing selector.
    await assert.rejects(cut.diamondCut(
      [{ facetAddress: counterV2Addr, action: FacetCutAction.Replace, functionSelectors: [resetSelector] }],
      ZeroAddress,
      '0x'
    ));
    // Replace with same facet address.
    await assert.rejects(cut.diamondCut(
      [{ facetAddress: counterAddr, action: FacetCutAction.Replace, functionSelectors: [getCountSelector] }],
      ZeroAddress,
      '0x'
    ));
    // Non-zero facet address on Remove.
    await assert.rejects(cut.diamondCut(
      [{ facetAddress: counterAddr, action: FacetCutAction.Remove, functionSelectors: [getCountSelector] }],
      ZeroAddress,
      '0x'
    ));
    // Mismatched _init / _calldata.
    await assert.rejects(cut.diamondCut([], ZeroAddress, '0x1234'));
    await assert.rejects(cut.diamondCut([], initAddr, '0x'));
    // Non-contract facet address.
    await assert.rejects(cut.diamondCut(
      [{ facetAddress: userAddr, action: FacetCutAction.Add, functionSelectors: [resetSelector] }],
      ZeroAddress,
      '0x'
    ));

    // 9. IERC173 ownership transfer & access control.
    assert.equal(await ownership.owner(), ownerAddr);
    await assert.rejects(ownership.connect(user).transferOwnership.staticCall(userAddr));
    const transferReceipt = await (await ownership.transferOwnership(newOwnerAddr)).wait();
    const transferEvent = ownership.interface.parseLog(transferReceipt.logs[0]);
    assert.equal(transferEvent.name, 'OwnershipTransferred');
    assert.equal(transferEvent.args.previousOwner, ownerAddr);
    assert.equal(transferEvent.args.newOwner, newOwnerAddr);
    assert.equal(await ownership.owner(), newOwnerAddr);
    // Old owner can no longer call diamondCut; new owner can.
    await assert.rejects(cut.diamondCut([], ZeroAddress, '0x'));
    await (await cut.connect(newOwner).diamondCut(
      [{ facetAddress: counterV2Addr, action: FacetCutAction.Add, functionSelectors: [incSelector] }],
      ZeroAddress,
      '0x'
    )).wait();
    assert.equal(await loupe.facetAddress(incSelector), counterV2Addr);
  } finally {
    provider.destroy();
    await conn.close();
  }
});
