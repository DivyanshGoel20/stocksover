// Copies contract ABIs and deployment addresses from ../contracts into src/generated.
import fs from 'node:fs';
const root = new URL('../../contracts/', import.meta.url);
const outDir = new URL('../src/generated/', import.meta.url);
fs.mkdirSync(outDir, { recursive: true });
if (!fs.existsSync(new URL('out/', root))) { console.log('contracts/out missing: run `forge build` first; keeping existing src/generated'); process.exit(0); }
const abi = n => JSON.parse(fs.readFileSync(new URL(`out/${n}.sol/${n}.json`, root))).abi;
const abis = { game: abi('StocksOver'), erc20: abi('MockERC20'), faucet: abi('TestUSDCFaucet') };
fs.writeFileSync(new URL('abis.ts', outDir), `export const ABIS = ${JSON.stringify(abis)} as const;\n`);
const deps = {};
const dd = new URL('deployments/', root);
if (fs.existsSync(dd)) for (const f of fs.readdirSync(dd)) if (f.endsWith('.json')) deps[f.replace('.json', '')] = JSON.parse(fs.readFileSync(new URL(f, dd)));
fs.writeFileSync(new URL('deployments.ts', outDir), `export const DEPLOYMENTS: Record<string, {game:\`0x\${string}\`;usdc:\`0x\${string}\`;faucet:\`0x\${string}\`;exchange:\`0x\${string}\`;stocks:\`0x\${string}\`[];deployBlock:number;chainId:number}> = ${JSON.stringify(deps, null, 1)};\n`);
console.log('synced', Object.keys(deps));
