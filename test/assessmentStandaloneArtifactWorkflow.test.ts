import test from 'node:test';
import assert from 'node:assert/strict';
import {standaloneGenerationStatus} from '../src/services/assessmentStandaloneArtifactWorkflow';

test('idempotent generation status is discovered from the append-only reservation ledger',()=>{
  assert.equal(standaloneGenerationStatus('FINALIZED'),'FINALIZED');
  for(const action of ['RESERVED','RECONCILIATION_REQUIRED','UPLOAD_CONFIRMED'])
    assert.equal(standaloneGenerationStatus(action),'PENDING_RECONCILIATION');
  assert.throws(()=>standaloneGenerationStatus('CLIENT_ASSERTED_COMPLETE'),/STATUS_INVALID/);
});
