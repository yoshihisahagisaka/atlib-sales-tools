'use strict';
const a=require('node:assert/strict');
const {createRequire}=require('node:module');
const fs=require('node:fs');
const app=createRequire('/app/dist/server.js');
const lock=JSON.parse(fs.readFileSync('/tmp/utm-unzipper-lock.json','utf8'));
(async()=>{
 a.ok(process.getuid()!==0);
 const excel=app('exceljs');
 const excelReq=createRequire(app.resolve('exceljs'));
 const unzipPath=excelReq.resolve('unzipper/package.json');
 a.equal(unzipPath,'/app/node_modules/unzipper/package.json');
 const unzip=excelReq('unzipper/package.json');a.equal(unzip.version,'0.12.5');
 a.deepEqual(unzip.dependencies,lock.packages['node_modules/unzipper'].dependencies);
 const ur=createRequire(unzipPath);
 for(const dep of Object.keys(unzip.dependencies)){
   const actual=ur.resolve(dep+'/package.json');
   const rel=actual.slice('/app/'.length).replace(/\/package\.json$/,'');
   a.ok(actual.startsWith('/app/node_modules/'));
   a.equal(ur(dep+'/package.json').version,lock.packages[rel]?.version,dep);
 }
 const w=new excel.Workbook();w.addWorksheet('確認').addRow(['日本語',123]);
 const bytes=await w.xlsx.writeBuffer();const r=new excel.Workbook();await r.xlsx.load(bytes);
 a.equal(r.getWorksheet('確認').getCell('A1').value,'日本語');a.equal(r.getWorksheet('確認').getCell('B1').value,123);
 console.log('UNZIPPER_0_12_5_EXCELJS_ROUNDTRIP_NONROOT=PASS');
})().catch(e=>{console.error(e);process.exitCode=1;});
