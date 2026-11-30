import assert from 'node:assert/strict';
import {readFile, access} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// Deploy hooks rebuild from Git. Fail the build if the setup tools or their
// browser bundles are missing, instead of promoting an incomplete website.
const root=fileURLToPath(new URL('../dist/',import.meta.url));
const pages=[
  ['config/index.html',['Share a Stremio setup','/blog/config/share','/blog/config/import']],
  ['config/share/index.html',['id="source-file"','id="create-share"','/blog/config/import']],
  ['config/import/index.html',['id="setup-source"','id="preview-setup"','/blog/config/share']],
];
for(const [file,markers] of pages){
  const html=await readFile(path.join(root,file),'utf8');
  for(const marker of markers)assert.ok(html.includes(marker),`${file}: missing ${marker}`);
  assert.doesNotMatch(html,/pagead2\.googlesyndication\.com|fundingchoicesmessages\.google\.com/,`${file}: account tools must not load third-party advertising scripts`);
  const scripts=[...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(match=>match[1]);
  if(file!=='config/index.html')assert.ok(scripts.some(src=>src.includes('/_astro/')),`${file}: missing browser code`);
  for(const src of scripts){
    assert.ok(src.startsWith('/blog/_astro/')||src.startsWith('/_astro/'),`${file}: unexpected script ${src}`);
    const asset=src.replace(/^\/blog\//,'').replace(/^\//,'');
    await access(path.join(root,asset));
  }
}
console.log('Setup route checks passed: hub, share, import, browser assets and account-page privacy.');
