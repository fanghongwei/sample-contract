import fs from 'node:fs';
import path from 'node:path';
import solc from 'solc';

const requiredCompiler = JSON.parse(fs.readFileSync('package.json', 'utf8')).devDependencies.solc;
if (solc.version().split('+')[0] !== requiredCompiler) {
  console.error(`Expected solc ${requiredCompiler}, but Node loaded ${solc.version()}.`);
  console.error('Run npm install --include=dev in ~/workspace/sample-contract, then retry.');
  process.exit(1);
}

const input = {
  language: 'Solidity',
  sources: Object.fromEntries(fs.readdirSync('contracts', { recursive: true })
    .filter((name) => name.endsWith('.sol'))
    .map((name) => [name, { content: fs.readFileSync(path.join('contracts', name), 'utf8') }])),
  settings: {
    // besu-local activates London; avoid newer opcodes such as PUSH0.
    evmVersion: 'london',
    optimizer: { enabled: true, runs: 200 },
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } }
  }
};
const output = JSON.parse(solc.compile(JSON.stringify(input), {
  import: (name) => {
    if (!name.startsWith('@openzeppelin/contracts/') || name.includes('..')) {
      return { error: `Unsupported import: ${name}` };
    }
    try { return { contents: fs.readFileSync(path.join('node_modules', name), 'utf8') }; }
    catch { return { error: `Cannot load ${name}. Run npm install.` }; }
  }
}));
for (const error of output.errors ?? []) console.error(error.formattedMessage);
if (output.errors?.some((error) => error.severity === 'error')) process.exit(1);
fs.mkdirSync('artifacts', { recursive: true });
for (const [source, contracts] of Object.entries(output.contracts)) {
  if (!Object.hasOwn(input.sources, source)) continue;
  for (const [name, compiled] of Object.entries(contracts)) {
    fs.writeFileSync(`artifacts/${name}.json`, JSON.stringify({
      contractName: name, compiler: solc.version(), evmVersion: 'london',
      abi: compiled.abi, bytecode: `0x${compiled.evm.bytecode.object}`
    }, null, 2) + '\n');
    console.log(`Compiled ${name} → artifacts/${name}.json (London EVM)`);
  }
}
