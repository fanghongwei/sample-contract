// Usage: node --env-file=.env scripts/evm-version.js [rpc-url]
const url = process.argv[2] || process.env.BESU_RPC_URL || 'http://127.0.0.1:8551';

async function rpc(method, params = []) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  return res.json();
}

// Each probe without `to` runs `data` as temporary contract-creation bytecode via eth_call
// (read-only simulation; nothing is deployed). Common opcodes used below:
//   60 XX = PUSH1 XX, 52 = MSTORE, f3 = RETURN
// If the chain's EVM does not support the target opcode, eth_call fails with "Invalid opcode".
const probes = [
  {
    fork: 'istanbul',
    label: 'CHAINID (0x46)',
    // 46 (CHAINID) 6000 (PUSH1 0) 52 (MSTORE) 6020 (PUSH1 32) 6000 (PUSH1 0) f3 (RETURN)
    tx: { data: '0x4660005260206000f3' },
  },
  {
    fork: 'london',
    label: 'BASEFEE (0x48)',
    // 48 (BASEFEE) 6000 (PUSH1 0) 52 (MSTORE) 6020 (PUSH1 32) 6000 (PUSH1 0) f3 (RETURN)
    tx: { data: '0x4860005260206000f3' },
  },
  {
    fork: 'shanghai',
    label: 'PUSH0 (0x5f)',
    // 5f (PUSH0) 5f (PUSH0) 52 (MSTORE) 6020 (PUSH1 32) 5f (PUSH0) f3 (RETURN)
    tx: { data: '0x5f5f5260205ff3' },
  },
  {
    fork: 'cancun',
    label: 'TLOAD (0x5c)',
    // 6000 (PUSH1 0) 5c (TLOAD) 6000 (PUSH1 0) 52 (MSTORE) 6020 (PUSH1 32) 6000 (PUSH1 0) f3 (RETURN)
    tx: { data: '0x60005c60005260206000f3' },
  },
  {
    fork: 'cancun',
    label: 'MCOPY (0x5e)',
    // 6000 x3 (size=0, src=0, dest=0) 5e (MCOPY) 6001 (PUSH1 1) 6000 (PUSH1 0) f3 (RETURN)
    tx: { data: '0x6000600060005e60016000f3' },
  },
  {
    fork: 'prague',
    label: 'BLS12 G1ADD (0x0b)',
    // Calls EIP-2537 BLS12-381 G1ADD precompile at 0x0b with 256 zero bytes (identity + identity).
    // Returns 128 zero bytes on Prague, or empty "0x" on pre-Prague chains.
    tx: { to: '0x000000000000000000000000000000000000000b', data: '0x' + '00'.repeat(256) },
    checkEmpty: true,
  },
  {
    fork: 'osaka',
    label: 'CLZ (0x1e)',
    // 6001 (PUSH1 1) 1e (CLZ) 6000 (PUSH1 0) 52 (MSTORE) 6020 (PUSH1 32) 6000 (PUSH1 0) f3 (RETURN)
    tx: { data: '0x60011e60005260206000f3' },
  },
];

try {
  const [clientRes, chainRes, blockRes] = await Promise.all([
    rpc('web3_clientVersion'),
    rpc('eth_chainId'),
    rpc('eth_getBlockByNumber', ['latest', false]),
  ]);

  console.log(`RPC: ${url}`);
  console.log(`Client: ${clientRes.result ?? clientRes.error?.message}`);
  console.log(`Chain ID: ${chainRes.result ? `${parseInt(chainRes.result, 16)} (${chainRes.result})` : chainRes.error?.message}`);

  if (blockRes.result) {
    const b = blockRes.result;
    console.log(`Latest block: ${parseInt(b.number, 16)}`);
    console.log('Header fields:', {
      baseFeePerGas: b.baseFeePerGas ?? null,
      withdrawalsRoot: b.withdrawalsRoot ?? null,
      blobGasUsed: b.blobGasUsed ?? null,
      requestsHash: b.requestsHash ?? null,
    });
  }

  console.log('\nOpcode / precompile probes:');
  let highestFork = 'pre-istanbul';
  for (const probe of probes) {
    const out = await rpc('eth_call', [probe.tx, 'latest']);
    const supported = !out.error && !(probe.checkEmpty && (!out.result || out.result === '0x'));
    const detail = supported ? 'SUPPORTED' : `UNSUPPORTED (${out.error?.message ?? 'empty return'})`;
    console.log(`  ${probe.fork.padEnd(9)} ${probe.label.padEnd(20)} -> ${detail}`);
    if (supported) highestFork = probe.fork;
  }

  console.log(`\nDetected EVM version: ${highestFork}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
