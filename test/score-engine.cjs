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

test('all movements are returned in numeric order, compressed duplicates preferred',async()=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'score-multiple-'));
  try{
    const bin=path.join(temp,'mock-audiveris');
    await fs.writeFile(bin,'#!/usr/bin/env node\nconst fs=require("fs"),p=require("path"),out=process.argv[6];for(const n of ["mvt10.mxl","mvt2.mxl","mvt2.musicxml","mvt1.musicxml"])fs.writeFileSync(p.join(out,n),n);\n',{mode:0o700});
    const result=await recognize(Buffer.from('fixture'),'pdf',{bin,exportRoot:path.join(temp,'exports')});
    assert.deepEqual(result.exports.map(e=>e.name),['mvt1.musicxml','mvt2.mxl','mvt10.mxl']);
    assert.deepEqual((await fs.readdir(result.savedFolder)).sort(),['mvt1.musicxml','mvt10.mxl','mvt2.musicxml','mvt2.mxl']);
  }finally{await fs.rm(temp,{recursive:true,force:true})}
});
test('batch progress increases within a sheet before PAGE',()=>{
  let latest;const track=progressTracker(p=>latest=p,12);
  track('[Quartet#1] Loaded image #1 2000x3000');const a=latest.fraction;
  track('[Quartet#1] End of sheet step SYMBOLS');const b=latest.fraction;
  track('[Quartet#1] End of Stub#1');const c=latest.fraction;
  assert.ok(a>0&&b>a&&c>b);assert.equal(latest.completed,1);
});
