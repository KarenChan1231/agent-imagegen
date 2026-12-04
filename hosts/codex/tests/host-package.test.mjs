import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {verifyHost} from '../scripts/verify-host.mjs'

test('Codex 实际加载器识别发行包的两个钩子和 MCP，而非只验证 JSON', {skip:process.platform!=='win32',timeout:30000},async()=>{
  const root=mkdtempSync(join(tmpdir(),'artclaw-host-package-')),archive=join(root,'plugin.zip'),unpacked=join(root,'unpacked')
  execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File','scripts/package.ps1','-OutputFile',archive],{windowsHide:true,stdio:'pipe'})
  const literal=value=>"'"+value.replaceAll("'","''")+"'"
  const extract=`Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory(${literal(archive)},${literal(unpacked)})`
  execFileSync('powershell.exe',['-NoProfile','-EncodedCommand',Buffer.from(extract,'utf16le').toString('base64')],{windowsHide:true,stdio:'pipe'})
  assert.ok(existsSync(join(unpacked,'artclaw-imagegen/.codex-plugin/plugin.json')))
  assert.equal(existsSync(join(unpacked,'artclaw-imagegen/plugin.json')),false)
  const directory=join(unpacked,'.agents/plugins');mkdirSync(directory,{recursive:true})
  const marketplacePath=join(directory,'marketplace.json')
  writeFileSync(marketplacePath,JSON.stringify({name:'artclaw-package-check',plugins:[{name:'artclaw-imagegen',source:{source:'local',path:'./artclaw-imagegen'},policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'}}]}))
  const verified=await verifyHost({marketplacePath,cwd:resolve('.'),installed:false})
  assert.equal(verified.hooks.length,2)
  assert.deepEqual(verified.hooks.map(hook=>hook.eventName).sort(),['sessionStart','userPromptSubmit'])
  assert.ok(verified.mcpServers.includes('artclaw-controls'))
})
