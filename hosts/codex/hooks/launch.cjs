// Read PLUGIN_ROOT in Node, so both PowerShell and cmd can launch this hook.
const {spawnSync}=require('node:child_process')
const {join}=require('node:path')
const result=spawnSync(process.execPath,[join(__dirname,'prompt.mjs')],{stdio:'inherit',windowsHide:true})
if(result.error){process.stderr.write('ArtClaw hook launcher failed\n');process.exitCode=1}
else process.exitCode=result.status??1
