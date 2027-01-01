import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { network } from 'hardhat';
import { BrowserProvider, Contract, ContractFactory, ZeroAddress, MaxUint256 } from 'ethers';

const artifact = (name) => JSON.parse(fs.readFileSync(`artifacts/${name}.json`, 'utf8'));

test('diamond routes facets, shares storage, and preserves state across upgrades', async () => {
  const conn = await network.create();
  const provider = new BrowserProvider(conn.provider);
  provider.pollingInterval = 10;
  try {
    const owner = await provider.getSigner(0);
    const user = await provider.getSigner(1);
    const deploy = async (name) => {
      const a = artifact(name);
      const c = await new ContractFactory(a.abi, a.bytecode, owner).deploy();
      await c.waitForDeployment();
      return c;
    };
    const diamond = await deploy('StoreDiamond');
    const storeFacet = await deploy('StoreFacet');
    const incrementFacet = await deploy('IncrementFacet');
    const v2 = await deploy('IncrementFacetV2');
    const storeSelectors = ['store', 'retrieve'].map((name) => storeFacet.interface.getFunction(name).selector);
    const incrementSelector = incrementFacet.interface.getFunction('increment').selector;
    await (await diamond.setFacet(await storeFacet.getAddress(), storeSelectors)).wait();
    await (await diamond.setFacet(await incrementFacet.getAddress(), [incrementSelector])).wait();

    // Facet ABI + diamond ADDRESS: both facets operate on the same state.
    const store = new Contract(await diamond.getAddress(), artifact('StoreFacet').abi, user);
    const counter = new Contract(await diamond.getAddress(), artifact('IncrementFacet').abi, user);
    const receipt = await (await store.store(42)).wait();
    const event = store.interface.parseLog(receipt.logs[0]);
    assert.equal(event.args.caller, await user.getAddress());
    assert.equal(receipt.logs[0].address, await diamond.getAddress());
    assert.equal(await store.retrieve(), 42n);
    assert.equal(await storeFacet.retrieve(), 0n); // Facet's own storage is separate.
    await (await counter.increment()).wait();
    assert.equal(await store.retrieve(), 43n);

    await assert.rejects(diamond.connect(user).setFacet.staticCall(await v2.getAddress(), [incrementSelector]));
    await assert.rejects(diamond.setFacet.staticCall(await user.getAddress(), [incrementSelector]));
    await assert.rejects(diamond.setFacet.staticCall(await diamond.getAddress(), [incrementSelector]));
    await assert.rejects(diamond.setFacet.staticCall(await v2.getAddress(), [diamond.interface.getFunction('setFacet').selector]));
    await assert.rejects(provider.call({ to: await diamond.getAddress(), data: '0xdeadbeef' }));

    await (await diamond.setFacet(await v2.getAddress(), [incrementSelector])).wait();
    assert.equal(await store.retrieve(), 43n);
    assert.equal(await diamond.facetAddress(incrementSelector), await v2.getAddress());
    await (await counter.increment()).wait();
    assert.equal(await store.retrieve(), 45n);
    // Solidity overflow revert from the facet is propagated through the proxy.
    await (await store.store(MaxUint256)).wait();
    await assert.rejects(counter.increment.staticCall());
    await (await diamond.setFacet(ZeroAddress, [incrementSelector])).wait();
    assert.equal(await diamond.facetAddress(incrementSelector), ZeroAddress);
    await assert.rejects(counter.increment.staticCall());
    assert.equal(await store.retrieve(), MaxUint256);

    // Add EmployeeFacet to the SAME diamond without affecting LibStore state.
    const employeeFacet = await deploy('EmployeeFacet');
    const employeeSelectors = ['setEmployee', 'getEmployee', 'removeEmployee', 'employeeCount']
      .map((name) => employeeFacet.interface.getFunction(name).selector);
    await (await diamond.setFacet(await employeeFacet.getAddress(), employeeSelectors)).wait();

    const employees = new Contract(await diamond.getAddress(), artifact('EmployeeFacet').abi, user);
    assert.equal(await employees.employeeCount(), 0n);

    const setReceipt = await (await employees.setEmployee(1, 'Alice', 'Engineer', 'Platform', true)).wait();
    const setEvent = employees.interface.parseLog(setReceipt.logs[0]);
    assert.equal(setReceipt.logs[0].address, await diamond.getAddress());
    assert.equal(setEvent.args.id, 1n);
    assert.equal(setEvent.args.name, 'Alice');

    const alice = await employees.getEmployee(1);
    assert.equal(alice.id, 1n);
    assert.equal(alice.name, 'Alice');
    assert.equal(alice.role, 'Engineer');
    assert.equal(alice.department, 'Platform');
    assert.equal(alice.active, true);
    assert.equal(await employees.employeeCount(), 1n);

    // Updating an existing employee preserves count.
    await (await employees.setEmployee(1, 'Alice', 'Staff Engineer', 'Platform', true)).wait();
    assert.equal((await employees.getEmployee(1)).role, 'Staff Engineer');
    assert.equal(await employees.employeeCount(), 1n);

    // Validation & removal.
    await assert.rejects(employees.setEmployee.staticCall(0, 'Bob', 'PM', 'Product', true));
    await assert.rejects(employees.setEmployee.staticCall(2, '', 'PM', 'Product', true));
    await (await employees.removeEmployee(1)).wait();
    assert.equal(await employees.employeeCount(), 0n);
    await assert.rejects(employees.getEmployee.staticCall(1));

    // Existing LibStore storage is untouched.
    assert.equal(await store.retrieve(), MaxUint256);
  } finally {
    provider.destroy();
    await conn.close();
  }
});
