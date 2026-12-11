#!/usr/bin/env python3
"""Offline P2a Job plan and v2 readback subgate. Never executes GCP commands."""
import argparse
import copy
import json
import re
import sys
from pathlib import Path

PROJECT="msp-zabbix"
NUMBER="135863453696"
REGION="asia-northeast1"
INSTANCE="msp-customer-portal-db"
CONNECTION=f"{PROJECT}:{REGION}:{INSTANCE}"
JOB="sales-tools-prod-assessment-foundation-037-038-migration"
SA="sales-tools-sa@msp-zabbix.iam.gserviceaccount.com"
SECRET="sales-tools-production-migration-db-password"
IMAGE="asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools-production-assessment-foundation-037-038@sha256:d8af81919bf9d74724c42ce1180ebe3201ab65ba9e8968de898fa93425cd78d7"
MANIFEST="83c3028084f8b38cce2518f741bfa197fce52067e0de2beb7250846541551af1"
APPROVAL="assessment-p2a-037-038-20261211"
NODE="/nodejs/bin/node"
BASE_ENV={"P2A_EXECUTION_AUTHORIZED":"false","DB_NAME":"sales_tools","DB_MIGRATION_USER":"sales_tools_migration","DB_SOCKET_PATH":"/cloudsql/"+CONNECTION,"MIGRATIONS_DIR":"/app/migrations"}
ARGS={"job":"scripts/migration/runAssessmentProductionFoundation.cjs",
      "preflight":"scripts/migration/preflightAssessmentProductionFoundation.cjs",
      "migration":"scripts/migration/runAssessmentProductionFoundation.cjs",
      "postflight":"scripts/migration/verifyAssessmentProductionFoundation.cjs"}
OVERRIDES={"job":{},"preflight":{"PREFLIGHT_READ_ONLY":"true"},
           "migration":{"P2A_EXECUTION_AUTHORIZED":"true","P2A_APPROVAL_ID":APPROVAL,"P2A_APPROVED_MANIFEST_SHA256":MANIFEST},
           "postflight":{"VERIFY_READ_ONLY":"true"}}

def require(ok,label):
    if not ok: raise ValueError(label)

def numeric_version(version):
    require(re.fullmatch(r"[1-9][0-9]*",version) is not None,"SECRET_VERSION_NOT_NUMERIC")

def kv(d):
    return ",".join(k+"="+v for k,v in d.items())

def plan(version):
    numeric_version(version)
    common=["--project="+PROJECT,"--region="+REGION,"--quiet"]
    out={"create":["gcloud","run","jobs","create",JOB,*common,
        "--image="+IMAGE,"--service-account="+SA,"--tasks=1","--parallelism=1","--max-retries=0","--task-timeout=600s",
        "--set-cloudsql-instances="+CONNECTION,"--command="+NODE,"--args="+ARGS["job"],
        "--set-env-vars="+kv(BASE_ENV),"--set-secrets=DB_MIGRATION_PASSWORD="+SECRET+":"+version,"--format=json"]}
    for phase in ("preflight","migration","postflight"):
        out[phase]=["gcloud","run","jobs","execute",JOB,*common,"--wait","--args="+ARGS[phase],"--update-env-vars="+kv(OVERRIDES[phase]),"--format=json"]
    return {"status":"PLAN_ONLY_GUARDS_REQUIRED","approvalId":APPROVAL,"commands":out}

def names():
    return {f"projects/{p}/locations/{REGION}/jobs/{JOB}" for p in (PROJECT,NUMBER)}

def check_task(execution,task,phase,version,inherited_task=None):
    numeric_version(version)
    require(execution.get("taskCount")==1 and execution.get("parallelism")==1,"TASK_COUNT_OR_PARALLELISM")
    require(task.get("maxRetries")==0 and task.get("timeout")=="600s","RETRY_TIMEOUT_NOT_PROVEN")
    require(task.get("serviceAccount")==SA,"SERVICE_ACCOUNT")
    require(not task.get("vpcAccess"),"UNEXPECTED_VPC_ACCESS")
    containers=task.get("containers")
    require(isinstance(containers,list) and len(containers)==1,"CONTAINER_COUNT")
    c=containers[0]
    require(c.get("image")==IMAGE and c.get("command")==[NODE] and c.get("args")==[ARGS[phase]],"IMAGE_COMMAND_ARGS")
    require(c.get("workingDir","") in ("","/app"),"WORKDIR")
    env=c.get("env",[])
    require(len({e["name"] for e in env})==len(env),"DUPLICATE_ENV")
    expected={**BASE_ENV,**OVERRIDES[phase]}
    actual={e["name"]:e for e in env}
    require(set(actual)==set(expected)|{"DB_MIGRATION_PASSWORD"},"ENV_NAMES")
    for k,v in expected.items():
        require(actual[k]=={"name":k,"value":v},"ENV_VALUE_"+k)
    secret=actual["DB_MIGRATION_PASSWORD"]
    refs={SECRET,f"projects/{PROJECT}/secrets/{SECRET}",f"projects/{NUMBER}/secrets/{SECRET}"}
    ref=secret.get("valueSource",{}).get("secretKeyRef",{})
    require(set(secret)=={"name","valueSource"} and ref.get("secret") in refs and ref.get("version")==version,"SECRET_REF")
    # The Cloud Run v2 Execution readback omits inherited Cloud SQL volumes
    # and mounts when the execution override changes only args/env. Bind the
    # execution to a separately verified, unchanged Job readback and use only
    # its volume fields in that actual API form; all execution-specific fields
    # above must still be present and match on the Execution itself.
    volume_task=task if task.get("volumes") is not None else inherited_task
    require(volume_task is not None,"INHERITED_VOLUME_PROOF_REQUIRED")
    volume_containers=volume_task.get("containers")
    require(isinstance(volume_containers,list) and len(volume_containers)==1,"INHERITED_CONTAINER_COUNT")
    volumes=volume_task.get("volumes",[])
    mounts=volume_containers[0].get("volumeMounts",[])
    require(len(volumes)==len(mounts)==1,"VOLUME_COUNT")
    vol=volumes[0]
    require(vol.get("cloudSqlInstance",{}).get("instances")==[CONNECTION] and mounts[0].get("name")==vol.get("name") and mounts[0].get("mountPath")=="/cloudsql","CLOUDSQL_MOUNT")

def verify(doc,phase,version,job_doc=None):
    if phase=="job":
        require(doc.get("name") in names(),"JOB_IDENTITY")
        require(not doc.get("reconciling") and doc.get("generation") and doc.get("observedGeneration")==doc["generation"],"JOB_GENERATION")
        require(doc.get("terminalCondition",{}).get("state")=="CONDITION_SUCCEEDED","JOB_NOT_READY")
        e=doc["template"]
        check_task(e,e["template"],phase,version)
    else:
        # v2 currently returns the short Job id in Execution.job while the
        # Execution resource name remains fully qualified.
        require(doc.get("job") in names()|{JOB} and any(re.fullmatch(re.escape(n)+r"/executions/[a-z0-9-]+",doc.get("name","")) for n in names()),"EXECUTION_IDENTITY")
        require(job_doc is not None,"JOB_READBACK_REQUIRED")
        verify(job_doc,"job",version)
        check_task(doc,doc["template"],phase,version,job_doc["template"]["template"])
        require(doc.get("completionTime") and not doc.get("reconciling"),"EXECUTION_NOT_COMPLETE")
        require(any(x.get("type")=="Completed" and x.get("state")=="CONDITION_SUCCEEDED" for x in doc.get("conditions",[])),"EXECUTION_NOT_SUCCEEDED")
        require(doc.get("succeededCount")==1 and all(doc.get(k,0)==0 for k in ("failedCount","cancelledCount","retriedCount","runningCount")),"EXECUTION_TASK_RESULT")
    return {"status":"P2A_SPEC_SUBGATE_PASS","phase":phase,"resource":doc["name"],"image":IMAGE,"secretVersion":version,
            "executionCount":doc.get("executionCount",0) if phase=="job" else None}

def selftest():
    version="1"
    n=next(iter(names()))
    task={"maxRetries":0,"timeout":"600s","serviceAccount":SA,"volumes":[{"name":"cloudsql","cloudSqlInstance":{"instances":[CONNECTION]}}]}
    def spec(phase):
        t=copy.deepcopy(task)
        t["containers"]=[{"image":IMAGE,"command":[NODE],"args":[ARGS[phase]],
            "env":[{"name":k,"value":v} for k,v in {**BASE_ENV,**OVERRIDES[phase]}.items()]+[{"name":"DB_MIGRATION_PASSWORD","valueSource":{"secretKeyRef":{"secret":SECRET,"version":version}}}],
            "volumeMounts":[{"name":"cloudsql","mountPath":"/cloudsql"}]}]
        return {"taskCount":1,"parallelism":1,"template":t}
    j={"name":n,"generation":"1","observedGeneration":"1","terminalCondition":{"state":"CONDITION_SUCCEEDED"},"template":spec("job")}
    verify(j,"job",version)
    for phase in ("preflight","migration","postflight"):
        e={"name":n+"/executions/test","job":n,"completionTime":"2026-12-11T00:00:00Z","conditions":[{"type":"Completed","state":"CONDITION_SUCCEEDED"}],"succeededCount":1,**spec(phase)}
        # Exercise the actual v2 form: short Job id and inherited volumes
        # omitted from the Execution template.
        e["job"]=JOB
        del e["template"]["volumes"]
        del e["template"]["containers"][0]["volumeMounts"]
        verify(e,phase,version,j)
        for label,change in (
            ("retry",lambda x:x["template"].update(maxRetries=1)),
            ("image",lambda x:x["template"]["containers"][0].update(image="wrong")),
            ("auth",lambda x:next(v for v in x["template"]["containers"][0]["env"] if v["name"]=="P2A_EXECUTION_AUTHORIZED").update(value="wrong")),
            ("execution",lambda x:x.update(retriedCount=1))):
            bad=copy.deepcopy(e);change(bad)
            try:verify(bad,phase,version,j)
            except ValueError:pass
            else:raise AssertionError("accepted "+label)
    require("--execute-now" not in plan(version)["commands"]["create"],"UNSAFE_CREATE")
    print("P2A_JOB_CONTRACT_SELFTEST_PASS")

def main():
    a=argparse.ArgumentParser(description=__doc__)
    a.add_argument("mode",choices=("selftest","plan","job","preflight","migration","postflight"))
    a.add_argument("--secret-version")
    a.add_argument("--readback",type=Path)
    a.add_argument("--job-readback",type=Path)
    args=a.parse_args()
    if args.mode=="selftest":selftest();return
    require(args.secret_version is not None,"SECRET_VERSION_REQUIRED")
    if args.mode=="plan":result=plan(args.secret_version)
    else:
        require(args.readback is not None,"READBACK_REQUIRED")
        job_doc=None
        if args.mode!="job":
            require(args.job_readback is not None,"JOB_READBACK_REQUIRED")
            job_doc=json.loads(args.job_readback.read_text())
        result=verify(json.loads(args.readback.read_text()),args.mode,args.secret_version,job_doc)
    print(json.dumps(result,indent=2,sort_keys=True))

if __name__=="__main__":
    try:main()
    except (ValueError,KeyError,TypeError,AttributeError,OSError):
        print("STOP: P2A_JOB_CONTRACT_MISMATCH; inspect private evidence; never retry mutation",file=sys.stderr)
        sys.exit(2)
