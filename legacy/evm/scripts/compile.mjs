import solc from 'solc';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
const content = await readFile(new URL('../contracts/AgentVault.sol', import.meta.url), 'utf8');
const output = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity', sources: {'AgentVault.sol': {content}},
  settings: {optimizer: {enabled: true, runs: 200}, evmVersion: 'paris', outputSelection: {'*': {'*': ['abi', 'evm.bytecode.object', 'evm.methodIdentifiers']}}}
})));
for (const issue of output.errors ?? []) if (issue.severity === 'error') console.error(issue.formattedMessage);
if ((output.errors ?? []).some(issue => issue.severity === 'error')) process.exit(1);
const contract = output.contracts['AgentVault.sol'].AgentVault;
await mkdir(new URL('../artifacts/', import.meta.url), {recursive: true});
await writeFile(new URL('../artifacts/AgentVault.json', import.meta.url), JSON.stringify({
  abi: contract.abi, bytecode: '0x' + contract.evm.bytecode.object, methods: contract.evm.methodIdentifiers
}, null, 2));
console.log('AgentVault compiled.');
