import test from 'node:test';
import assert from 'node:assert/strict';
import {loadProductionAssessmentDatabaseConfig} from '../src/db/assessmentPool';

test('production Assessment DB config pins the dedicated role, DB, Unix socket and port without legacy fallback',()=>{
  const env={ASSESSMENT_DB_NAME:'sales_tools',ASSESSMENT_DB_USER:'sales_tools_assessment_login',
    ASSESSMENT_DB_PORT:'5432',ASSESSMENT_DB_SOCKET_PATH:'/cloudsql/msp-zabbix:asia-northeast1:msp-customer-portal-db',
    ASSESSMENT_DB_PASSWORD:'synthetic-test-only'};
  const config=loadProductionAssessmentDatabaseConfig(env);
  assert.equal(config.name,env.ASSESSMENT_DB_NAME);
  assert.equal(config.user,env.ASSESSMENT_DB_USER);
  assert.equal(config.socketPath,env.ASSESSMENT_DB_SOCKET_PATH);
  assert.equal(config.port,5432);assert.equal(config.host,'');
  for(const key of ['ASSESSMENT_DB_USER','ASSESSMENT_DB_NAME','ASSESSMENT_DB_PORT','ASSESSMENT_DB_SOCKET_PATH','ASSESSMENT_DB_PASSWORD']){
    assert.throws(()=>loadProductionAssessmentDatabaseConfig({...env,[key]:undefined}),/CONFIG_INVALID/);
  }
  for(const key of ['ASSESSMENT_DB_HOST','DB_HOST','DB_USER','DB_PASSWORD','DATABASE_URL','PGHOST','PGOPTIONS','PGSERVICE']){
    assert.throws(()=>loadProductionAssessmentDatabaseConfig({...env,[key]:'unexpected'}),/CONFIG_INVALID/);
  }
  assert.throws(()=>loadProductionAssessmentDatabaseConfig({...env,ASSESSMENT_DB_NAME:'postgres'}),/CONFIG_INVALID/);
});
