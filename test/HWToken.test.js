import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { network } from 'hardhat';
import { BrowserProvider, ContractFactory, parseUnits, ZeroAddress } from 'ethers';

const artifact = JSON.parse(fs.readFileSync('artifacts/HWToken.json', 'utf8'));
test('HW ERC-20 on a London EVM', async (t) => {
  const conn = await network.create();
  const provider = new BrowserProvider(conn.provider);
  provider.pollingInterval = 10;
  try {
    const owner = await provider.getSigner(0);
    const recipient = await provider.getSigner(1);
    const spender = await provider.getSigner(2);
    const ownerAddress = await owner.getAddress();
    const recipientAddress = await recipient.getAddress();
    const spenderAddress = await spender.getAddress();
    const token = await new ContractFactory(artifact.abi, artifact.bytecode, owner).deploy();
    await token.waitForDeployment();
    const supply = parseUnits('1000000', 18);
    await t.test('metadata and fixed initial supply', async () => {
      assert.equal(await token.name(), 'HW');
      assert.equal(await token.symbol(), 'HW');
      assert.equal(await token.decimals(), 18n);
      assert.equal(await token.totalSupply(), supply);
      assert.equal(await token.balanceOf(ownerAddress), supply);
    });
    await t.test('transfer updates balances without changing supply', async () => {
      const amount = parseUnits('10', 18);
      await (await token.transfer(recipientAddress, amount)).wait();
      assert.equal(await token.balanceOf(recipientAddress), amount);
      assert.equal(await token.balanceOf(ownerAddress), supply - amount);
      assert.equal(await token.totalSupply(), supply);
    });
    await t.test('approval and transferFrom consume allowance', async () => {
      await (await token.approve(spenderAddress, 100n)).wait();
      await (await token.connect(spender).transferFrom(ownerAddress, recipientAddress, 40n)).wait();
      assert.equal(await token.allowance(ownerAddress, spenderAddress), 60n);
      assert.equal(await token.balanceOf(recipientAddress), parseUnits('10', 18) + 40n);
      await assert.rejects(token.connect(spender).transferFrom.staticCall(ownerAddress, recipientAddress, 61n));
    });
    await t.test('rejects insufficient balance and zero-address transfers', async () => {
      await assert.rejects(token.connect(recipient).transfer.staticCall(ownerAddress, supply));
      await assert.rejects(token.transfer.staticCall(ZeroAddress, 1n));
    });
  } finally {
    provider.destroy();
    await conn.close();
  }
});
