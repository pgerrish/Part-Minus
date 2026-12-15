'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {recognize}=require('../mac/score-engine.cjs');
test('headless CLI arguments and recursive export',async()=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'score-test-'));
  try{
    const bin=path.join(temp,'mock-audiveris');
    await fs.writeFile(bin,'#!/usr/bin/env node\nconst fs=require("fs"),p=require("path"),a=process.argv.slice(2);if(a.slice(0,4).join(" ")!=="-batch -transcribe -export -output"||a[5]!=="--"||fs.readFileSync(a[6],"utf8")!=="fixture")process.exit(4);fs.mkdirSync(p.join(a[4],"score"));fs.writeFileSync(p.join(a[4],"score","score.mxl"),"mock export");\n',{mode:0o700});
    const result=await recognize(Buffer.from('fixture'),'pdf',{bin});
    assert.equal(result.extension,'mxl');assert.equal(result.data.toString(),'mock export');
    await assert.rejects(recognize(Buffer.from('fixture'),'exe',{bin}),/Unsupported/);
    await assert.rejects(recognize(Buffer.alloc(0),'pdf',{bin}),/64 MiB/);
  }finally{await fs.rm(temp,{recursive:true,force:true})}
});
