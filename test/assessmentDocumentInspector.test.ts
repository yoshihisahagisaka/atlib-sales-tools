import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {zipSync,strToU8} from 'fflate';
import {BoundedAssessmentDocumentInspector} from '../src/services/assessmentDocumentInspector';

const at='2026-12-06T06:00:00.000Z',now=()=>new Date('2026-12-06T06:01:00.000Z');
const clean=(bytes:Uint8Array)=>({sha256:createHash('sha256').update(bytes).digest('hex'),decision:'CLEAN' as const,
  engine:'isolated-test-scanner',signatureVersion:'2026-12-06',scannedAt:at});
const inspector=(scan=(bytes:Uint8Array)=>Promise.resolve(clean(bytes)))=>new BoundedAssessmentDocumentInspector({scan},'assessment-source-v1',now);
function pdf(extra=''){
  return Buffer.from(`%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R ${extra}>>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\nxref\n0 4\n0000000000 65535 f \ntrailer\n<< /Root 1 0 R /Size 4 >>\nstartxref\n0\n%%EOF\n`);
}
function xlsx(extra:Record<string,Uint8Array>={}){
  return Buffer.from(zipSync({'[Content_Types].xml':strToU8('<Types/>'),'_rels/.rels':strToU8('<Relationships/>'),
    'xl/workbook.xml':strToU8('<workbook/>'),'xl/worksheets/sheet1.xml':strToU8('<worksheet/>'),...extra}));
}

test('accepts structurally bounded PDF and XLSX only with an exact fresh clean scan',async()=>{
  const p=pdf(),x=xlsx();
  assert.equal((await inspector().inspect(p,'PDF')).sha256,clean(p).sha256);
  assert.equal((await inspector().inspect(x,'XLSX')).format,'XLSX');
});

test('rejects encrypted or active PDF and active/unsafe XLSX before acceptance',async()=>{
  await assert.rejects(inspector().inspect(pdf('/Encrypt 9 0 R'),'PDF'),/ACTIVE_OR_ENCRYPTED/);
  await assert.rejects(inspector().inspect(pdf('/OpenAction 9 0 R'),'PDF'),/ACTIVE_OR_ENCRYPTED/);
  await assert.rejects(inspector().inspect(xlsx({'xl/vbaProject.bin':strToU8('macro')}),'XLSX'),/ACTIVE_CONTENT/);
  await assert.rejects(inspector().inspect(xlsx({'../escape.xml':strToU8('bad')}),'XLSX'),/PATH_INVALID/);
});

test('rejects absent-equivalent, mismatched and expired scanner verdicts',async()=>{
  const p=pdf();
  await assert.rejects(inspector(async()=>{throw new Error('scanner unavailable');}).inspect(p,'PDF'));
  await assert.rejects(inspector(async()=>({...clean(p),sha256:'0'.repeat(64)})).inspect(p,'PDF'),/HASH_MISMATCH/);
  const expired=new BoundedAssessmentDocumentInspector({scan:async()=>({...clean(p),scannedAt:'2026-12-04T00:00:00.000Z'})},'v1',now);
  await assert.rejects(expired.inspect(p,'PDF'),/SCAN_EXPIRED/);
});
