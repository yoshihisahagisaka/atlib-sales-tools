import test from 'node:test';
import assert from 'node:assert/strict';
import {createAssessmentPool,loadAssessmentDatabaseConfig} from '../src/db/assessmentPool';

test('dedicated Assessment pool is bounded to one connection and cannot reuse the legacy runtime identity',async()=>{
  const pool=createAssessmentPool({host:'127.0.0.1',port:5432,name:'sales_tools',user:'sales_tools_assessment_login',password:'synthetic'});
  try{
    assert.equal(pool.options.max,1);
    assert.equal(pool.options.user,'sales_tools_assessment_login');
    assert.equal(pool.options.application_name,'sales-tools-assessment');
  }finally{await pool.end();}
  assert.throws(()=>createAssessmentPool({host:'127.0.0.1',port:5432,name:'sales_tools',user:'sales_tools_app' as never,password:'synthetic'}),/CONFIG_INVALID/);
  assert.throws(()=>createAssessmentPool({host:'127.0.0.1',port:5432,name:'sales_tools',user:'sales_tools_assessment_runtime' as never,password:'synthetic'}),/CONFIG_INVALID/);
  assert.throws(()=>createAssessmentPool({host:'127.0.0.1',port:5432,name:'sales_tools',user:'sales_tools_assessment_login',password:' '}),/CONFIG_INVALID/);
});

test('Assessment config has no legacy credential fallback and accepts an explicit socket binding',()=>{
 const config=loadAssessmentDatabaseConfig({ASSESSMENT_DB_NAME:'sales_tools',ASSESSMENT_DB_USER:'sales_tools_assessment_login',
  ASSESSMENT_DB_PASSWORD:'synthetic',ASSESSMENT_DB_SOCKET_PATH:'/cloudsql/project:region:instance'});
 assert.deepEqual(config,{host:'',port:5432,name:'sales_tools',user:'sales_tools_assessment_login',password:'synthetic',socketPath:'/cloudsql/project:region:instance'});
 assert.throws(()=>loadAssessmentDatabaseConfig({DB_NAME:'sales_tools',DB_USER:'sales_tools_app',DB_PASSWORD:'legacy'}),/CONFIG_INVALID/);
 assert.throws(()=>loadAssessmentDatabaseConfig({ASSESSMENT_DB_NAME:'sales_tools',ASSESSMENT_DB_USER:'sales_tools_app',ASSESSMENT_DB_PASSWORD:'x',ASSESSMENT_DB_HOST:'127.0.0.1'}),/CONFIG_INVALID/);
 assert.throws(()=>loadAssessmentDatabaseConfig({ASSESSMENT_DB_NAME:'sales_tools',ASSESSMENT_DB_USER:'sales_tools_assessment_runtime',ASSESSMENT_DB_PASSWORD:'x',ASSESSMENT_DB_HOST:'127.0.0.1'}),/CONFIG_INVALID/);
});
