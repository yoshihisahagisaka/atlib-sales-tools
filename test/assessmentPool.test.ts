import test from 'node:test';
import assert from 'node:assert/strict';
import {createAssessmentPool} from '../src/db/assessmentPool';

test('dedicated Assessment pool is bounded to one connection and cannot reuse the legacy runtime identity',async()=>{
  const pool=createAssessmentPool({host:'127.0.0.1',port:5432,name:'sales_tools',user:'sales_tools_assessment_runtime',password:'synthetic'});
  try{
    assert.equal(pool.options.max,1);
    assert.equal(pool.options.user,'sales_tools_assessment_runtime');
    assert.equal(pool.options.application_name,'sales-tools-assessment');
  }finally{await pool.end();}
  assert.throws(()=>createAssessmentPool({host:'127.0.0.1',port:5432,name:'sales_tools',user:'sales_tools_app' as never,password:'synthetic'}),/CONFIG_INVALID/);
  assert.throws(()=>createAssessmentPool({host:'127.0.0.1',port:5432,name:'sales_tools',user:'sales_tools_assessment_runtime',password:' '}),/CONFIG_INVALID/);
});
