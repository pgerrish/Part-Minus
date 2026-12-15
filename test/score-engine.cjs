'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {recognize,progressTracker}=require('../mac/score-engine.cjs');
test('headless CLI arguments and recursive export',async()=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'score-test-'));
  try{
    const bin=path.join(temp,'mock-audiveris');
    await fs.writeFile(bin,'#!/usr/bin/env node\nconst fs=require("fs"),p=require("path"),a=process.argv.slice(2);if(a.slice(0,4).join(" ")!=="-batch -transcribe -export -output"||a[5]!=="--"||fs.readFileSync(a[6],"utf8")!=="fixture")process.exit(4);fs.mkdirSync(p.join(a[4],"score"));fs.writeFileSync(p.join(a[4],"score","score.mxl"),"mock export");\n',{mode:0o700});
    const result=await recognize(Buffer.from('fixture'),'pdf',{bin,originalName:'Quartet.pdf',exportRoot:path.join(temp,'exports')});
    assert.equal(result.extension,'mxl');assert.equal(result.data.toString(),'mock export');
    assert.equal(await fs.readFile(path.join(result.savedFolder,'score','score.mxl'),'utf8'),'mock export');
    assert.ok(path.basename(result.savedFolder).startsWith('Quartet-'));
    await assert.rejects(recognize(Buffer.from('fixture'),'exe',{bin}),/Unsupported/);
    await assert.rejects(recognize(Buffer.alloc(0),'pdf',{bin}),/64 MiB/);
  }finally{await fs.rm(temp,{recursive:true,force:true})}
});

test('Audiveris log reports real page count and unique completed sheets',()=>{
  let latest;const track=progressTracker(p=>{latest=p});
  track('[Quartet] 12 sheets in Quartet.pdf');
  assert.equal(latest.total,12);
  track('INFO [Quartet#1] StepMenu 224 | End of sheet step SYMBOLS');
  assert.equal(latest.page,1);assert.equal(latest.completed,0);assert.equal(latest.step,'SYMBOLS');
  track('[Quartet#1] End of sheet step PAGE');
  track('[Quartet#1] End of sheet step PAGE');
  assert.equal(latest.completed,1);
  track('[Quartet#2] End of sheet step PAGE');
  assert.equal(latest.completed,2);
  assert.equal(latest.total,12);
});
