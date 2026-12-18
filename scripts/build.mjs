import { build } from 'esbuild';
import { mkdir, readFile, readdir, writeFile, cp } from 'node:fs/promises';
import path from 'node:path';
await mkdir('extension', { recursive: true });
const result=await build({entryPoints: ['src/content.js','src/background.js','src/popup.js'], outdir: 'extension', bundle: true, format: 'iife', target: 'chrome120', minify: true, legalComments: 'eof', loader: {'.css':'text'}, metafile:true});
const packages=new Map();
for(const input of Object.keys(result.metafile.inputs).filter(file=>file.includes('node_modules/'))){
  let dir=path.dirname(path.resolve(input));
  while(dir.includes('node_modules')){
    try{const pkg=JSON.parse(await readFile(path.join(dir,'package.json'),'utf8'));if(pkg.name){packages.set(dir,pkg);break;}}catch{}
    dir=path.dirname(dir);
  }
}
const notices=[];
for(const [dir,pkg] of packages){
  const files=await readdir(dir);
  const license=files.find(file=>/^licen[cs]e(?:\.|$)/i.test(file));
  notices.push(`${pkg.name} ${pkg.version}\nLicense: ${pkg.license||'See package license'}\n${license?await readFile(path.join(dir,license),'utf8'):''}`);
}
await writeFile('extension/THIRD_PARTY_NOTICES.txt',notices.join('\n\n'+'='.repeat(72)+'\n\n'));
console.log('Built extension/ — load this folder in Opera.');
await mkdir('extension-firefox', { recursive: true });
for (const entry of await readdir('extension', { withFileTypes: true })) {
  if (entry.name === 'manifest.json') continue;
  await cp(path.join('extension',entry.name),path.join('extension-firefox',entry.name),{recursive:true});
}
const manifest=JSON.parse(await readFile('extension/manifest.json','utf8'));
delete manifest.minimum_chrome_version;
manifest.background={scripts:['background.js']};
manifest.browser_specific_settings={gecko:{id:'locator-lab@local.tools',strict_min_version:'140.0',data_collection_permissions:{required:['none']}},gecko_android:{strict_min_version:'142.0'}};
await writeFile('extension-firefox/manifest.json',JSON.stringify(manifest,null,2)+'\n');
console.log('Built extension-firefox/ — temporary add-on for Firefox 140+.');
