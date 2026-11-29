#!/usr/bin/env python3
"""Staff-only production candidate: reuse live Sales Tools and already completed scan."""
import argparse
import copy
import datetime as dt
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import yaml
import secumie_general_production_candidate as c
from secumie_general_production_candidate_resume import PROXY_MANIFEST

SERVICE="sales-tools"
OLD="sales-tools-fds-20261124-01"
NEW="sales-tools-secumie-staff-a700eab"
TAG="secumie-staff-a700eab"
ROOT=Path(__file__).resolve().parents[2]
REVIEW=dt.datetime.fromisoformat("2026-12-05T00:00:00+09:00")
SA="sales-tools-sa@msp-zabbix.iam.gserviceaccount.com"
BASE="asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools"
OLD_IMAGE=BASE+"@sha256:e681628f03c83258ce12332a4abe5bfea46704a97ae09e3a9123d1449139f263"
IMAGE=BASE+"@sha256:a700eab0c0a2859ef7660e0eb1879b4cacb7b61973f3938e524e08e0e33fc936"
SCAN="projects/msp-zabbix/locations/asia/scans/5a45abca-6dfc-4669-801b-871ac84c77e3"
SECRET="secumie-general-prod-db-staff-password"

def deadline():
    c.require(dt.datetime.now(dt.timezone.utc)<REVIEW,"STAFF_REVIEW_DEADLINE_STOP")

def approval_manifest():
    root=ROOT/"release/secumie-general-staff-wsc-overlay"
    raw=(root/"observed-residual-findings.json").read_bytes()
    a=json.loads((root/"staff-risk-approval.json").read_text())
    m=json.loads(raw)
    blob=hashlib.sha1(("blob "+str(len(raw))+"\0").encode()+raw).hexdigest()
    c.require(a["status"]=="OWNER_APPROVED_TIME_LIMITED" and a["service"]==SERVICE
              and a["image"]==IMAGE==m["image"] and a["scan"]==SCAN==m["scan"]
              and a["reviewDeadline"]==REVIEW.isoformat()
              and a["observedManifestGitBlob"]==blob,"STAFF_APPROVAL_SCOPE_STOP")
    return m

def check_scan(rows,m):
    from secumie_general_staff_security_delta import normalize,BLOCKERS
    c.require(isinstance(rows,list),"STAFF_SCAN_FORMAT_STOP")
    counts,findings=normalize(rows)
    expected={(x["cve"],x["package"],x["installed"],x["packageType"],x["severity"]) for x in m["findings"]}
    actual={k for k in findings if k[-1] in BLOCKERS}
    c.require(len(expected)==44 and actual==expected and dict(counts)==m["counts"],"STAFF_EXACT_RISK_SCOPE_STOP")
    c.require(not any(any(findings[k]) for k in actual),"STAFF_FIX_VERSION_STOP")
    for row in rows:
        v=row["vulnerability"]
        if (v.get("effectiveSeverity") or "UNKNOWN") in BLOCKERS:
            c.require(not any(i.get("fixAvailable") for i in v["packageIssue"]),"STAFF_FIX_AVAILABLE_STOP")

def security():
    deadline()
    m=approval_manifest()
    rows=c.gj(["artifacts","docker","images","list-vulnerabilities",SCAN],"STAFF_SCAN_READBACK")
    check_scan(rows,m)
    print("STAFF_EXACT_DIGEST_RISK_EXCEPTION=PASS; RESIDUAL=44; NO_RESCAN",flush=True)

PUBLIC={
    "secumie-web-general-prod":("secumie-web-general-prod-wsc-copy-50a1ed5",c.BASE+"@sha256:673231bbdec86d0bc4edfea9c7b17a0f9f48a3a2ef48e55d06e5993dc3cf3cce"),
    "secumie-insight-general-prod":("secumie-insight-general-prod-notify-03e48d9",c.BASE+"@sha256:4baf0622413b8d671d2d66c6f606ddfc313dfeb7ee417d9a964a35f04f97c9c8"),
}
def public_anchors():
    for service,(revision,image) in PUBLIC.items():
        state=c.read_service(service)
        c.require(c.traffic_is_old(state,revision),"PUBLIC_TRAFFIC_STOP_"+service)
        containers={x["name"]:x for x in c.read_revision(revision)["spec"]["containers"]}
        c.require(containers.get("app",{}).get("image")==image,"PUBLIC_IMAGE_STOP_"+service)

def secret_policy(member):
    c.require(any(v["name"].endswith("/1") and v["state"]=="ENABLED" for v in
                  c.gj(["secrets","versions","list",SECRET],"STAFF_SECRET_VERSION")),"STAFF_SECRET_VERSION_STOP")
    b=c.gj(["secrets","get-iam-policy",SECRET],"STAFF_SECRET_POLICY").get("bindings",[])
    c.require(not b or (len(b)==1 and b[0].get("role")=="roles/secretmanager.secretAccessor"
              and not b[0].get("condition") and b[0].get("members")==[member]),"STAFF_SECRET_POLICY_STOP")
    return bool(b)

def traffic_signature(s):
    return sorted((x.get("revisionName") or "",x.get("tag") or "",x.get("percent") or 0)
                  for x in s.get("status",{}).get("traffic",[]))

def check_old(s):
    c.require(c.traffic_is_old(s,OLD),"STAFF_ACTIVE_REVISION_CHANGED")
    st=s["status"]
    c.require(st.get("latestCreatedRevisionName")==OLD and st.get("latestReadyRevisionName")==OLD,
              "STAFF_OTHER_CANDIDATE_PRESENT")

def make_definition(doc, oldrev, initial):
    d=copy.deepcopy(doc)
    t=d["spec"]["template"]
    spec=t["spec"]
    oldspec=oldrev["spec"]
    c.require(spec.get("serviceAccountName")==SA and oldspec.get("serviceAccountName")==SA,"STAFF_SA_STOP")
    c.require(len(spec["containers"])==1 and len(oldspec["containers"])==1,"STAFF_SIDECAR_COLLISION")
    app=copy.deepcopy(oldspec["containers"][0])
    env=c.envmap(app)
    c.require(c.envmap(spec["containers"][0])==env,"STAFF_TEMPLATE_ENV_CHANGED")
    c.require(bool(env.get("DB_SOCKET_PATH",{}).get("value","").startswith("/cloudsql/")),"EXISTING_DB_SOCKET_STOP")
    c.require(not any(k.startswith("SECUMIE_GENERAL_") for k in env),"STAFF_GENERAL_ENV_COLLISION")
    ann=t.setdefault("metadata",{}).setdefault("annotations",{})
    c.require(ann.get("autoscaling.knative.dev/maxScale")=="20","STAFF_SCALE_STOP")
    c.require(not ann.get("run.googleapis.com/vpc-access-connector")
              and not ann.get("run.googleapis.com/network-interfaces")
              and not ann.get("run.googleapis.com/container-dependencies"),"STAFF_EXISTING_NETWORK_REVIEW")
    c.require("msp-zabbix:asia-northeast1:msp-customer-portal-db" in
              ann.get("run.googleapis.com/cloudsql-instances","").split(","),"STAFF_EXISTING_CLOUDSQL_STOP")
    c.require(spec.get("volumes",[])==oldspec.get("volumes",[]),"STAFF_EXISTING_VOLUMES_CHANGED")
    app["name"]="app"
    app["image"]=IMAGE
    app["env"].extend({"name":k,"value":v} for k,v in {
        "SECUMIE_GENERAL_ADMIN_ENABLED":"true","SECUMIE_GENERAL_DB_NAME":"secumie_general",
        "SECUMIE_GENERAL_DB_STAFF_USER":"secumie_general_staff_prod",
        "SECUMIE_GENERAL_DB_HOST":"127.0.0.1","SECUMIE_GENERAL_DB_PORT":"5432"}.items())
    app["env"].append({"name":"SECUMIE_GENERAL_DB_STAFF_PASSWORD","valueFrom":{"secretKeyRef":{"name":SECRET,"key":"1"}}})
    spec["containers"]=[app,{"name":"sql-proxy","image":c.PROXY,
        "args":["--private-ip","--address=0.0.0.0","--port=5432","--run-connection-test",
                c.PROJECT+":"+c.REGION+":"+c.INSTANCE],
        "resources":{"limits":{"cpu":"1","memory":"256Mi"}},
        "startupProbe":{"tcpSocket":{"port":5432},"periodSeconds":5,"timeoutSeconds":3,"failureThreshold":20}}]
    t["metadata"]["name"]=NEW
    ann.update({"run.googleapis.com/network-interfaces":'[{"network":"default","subnetwork":"default"}]',
                "run.googleapis.com/vpc-access-egress":"private-ranges-only",
                "run.googleapis.com/container-dependencies":'{"app":["sql-proxy"]}'})
    # Pin existing real traffic and preserve every existing tag; never target LATEST.
    traffic=[]
    for item in initial["status"]["traffic"]:
        entry={"revisionName":item["revisionName"]}
        if item.get("tag"): entry["tag"]=item["tag"]
        if item.get("percent"): entry["percent"]=item["percent"]
        traffic.append(entry)
    c.require(not any(x.get("tag")==TAG for x in traffic),"STAFF_TAG_COLLISION")
    traffic.append({"revisionName":NEW,"tag":TAG,"percent":0})
    d["spec"]["traffic"]=traffic
    return d

def selftest():
    m=approval_manifest()
    rows=[]
    for x in m["findings"]:
        rows.append({"noteName":"projects/test/notes/"+x["cve"],"vulnerability":{"effectiveSeverity":x["severity"],"packageIssue":[{"affectedPackage":x["package"],"affectedVersion":{"fullName":x["installed"]},"packageType":x["packageType"]}]}})
    for sev in ("MEDIUM","LOW","MINIMAL"):
        for n in range(m["counts"][sev]):
            rows.append({"noteName":"projects/test/notes/test-"+sev+str(n),"vulnerability":{"effectiveSeverity":sev,"packageIssue":[{"affectedPackage":"test","affectedVersion":{"fullName":"1"},"packageType":"OS"}]}})
    check_scan(rows,m)
    for mutator in (lambda x:x[0]["vulnerability"]["packageIssue"][0].update(fixAvailable=True),
                    lambda x:x[0]["vulnerability"]["packageIssue"][0].update(fixedVersion={"fullName":"fixed"}),
                    lambda x:x[0]["vulnerability"]["packageIssue"][0].update(affectedPackage="unexpected"),
                    lambda x:x.pop()):
        changed=copy.deepcopy(rows);mutator(changed)
        try:check_scan(changed,m)
        except c.Stop:pass
        else:raise AssertionError("risk gate accepted drift")
    env=[{"name":"DB_SOCKET_PATH","value":"/cloudsql/example"}]
    app={"image":OLD_IMAGE,"env":env,"resources":{"limits":{"cpu":"1","memory":"1Gi"}}}
    spec={"serviceAccountName":SA,"containers":[app],"containerConcurrency":80,"timeoutSeconds":300}
    doc={"spec":{"template":{"metadata":{"annotations":{"autoscaling.knative.dev/maxScale":"20","run.googleapis.com/cloudsql-instances":"msp-zabbix:asia-northeast1:msp-customer-portal-db"}},"spec":copy.deepcopy(spec)}}}
    initial={"status":{"traffic":[{"revisionName":OLD,"percent":100},{"revisionName":"older","tag":"old-test"}]}}
    d=make_definition(doc,{"spec":spec},initial)
    assert d["spec"]["traffic"]==[{"revisionName":OLD,"percent":100},{"revisionName":"older","tag":"old-test"},{"revisionName":NEW,"tag":TAG,"percent":0}]
    a=d["spec"]["template"]["spec"]["containers"][0]
    assert a["image"]==IMAGE and a["env"][0]==env[0] and a["resources"]==app["resources"]
    assert spec["containers"][0]==app
    print("STAFF_CANDIDATE_SELFTEST=PASS; EXACT_SCOPE_NEGATIVE_CASES=PASS; TRAFFIC_TAG_PRESERVATION=PASS")

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply",action="store_true")
    parser.add_argument("--accept-existing-workers",action="store_true",help="Explicitly accept normal existing worker execution during candidate startup")
    parser.add_argument("--self-test",action="store_true")
    args=parser.parse_args()
    if args.self_test:
        selftest();return
    deadline()
    security()
    public_anchors()
    c.require(c.gc(["artifacts","docker","images","describe",IMAGE,"--format=value(image_summary.digest)"],"STAFF_ARTIFACT").strip()==IMAGE.split("@")[1],"STAFF_ARTIFACT_STOP")
    initial=c.read_service(SERVICE)
    check_old(initial)
    oldrev=c.read_revision(OLD)
    c.require(oldrev.get("status",{}).get("imageDigest")==OLD_IMAGE,"STAFF_OLD_DIGEST_CHANGED")
    original_policy=c.binding_set(c.policy(SERVICE))
    doc=yaml.safe_load(c.gc(c.runargs("services","describe",SERVICE)+["--format=export"],"STAFF_EXPORT"))
    desired=make_definition(doc,oldrev,initial)
    meta=initial["metadata"].get("annotations",{})
    c.require(meta.get("run.googleapis.com/ingress")=="all" and meta.get("run.googleapis.com/default-url-disabled")!="true","STAFF_TAG_REACHABILITY_REVIEW")
    for instance in ("msp-customer-portal-db",c.INSTANCE):
        db=c.gj(["sql","instances","describe",instance],"STAFF_DB_PROTECTION")
        b=db["settings"]["backupConfiguration"]
        c.require(db["state"]=="RUNNABLE" and db["databaseVersion"]=="POSTGRES_16" and b.get("enabled") and b.get("pointInTimeRecoveryEnabled"),"STAFF_DB_PROTECTION_STOP")
        backups=c.gj(["sql","backups","list","--instance="+instance,"--limit=3"],"STAFF_DB_BACKUPS")
        c.require(bool(backups) and backups[0].get("status")=="SUCCESSFUL","STAFF_BACKUP_STOP")
        print("DB_PROTECTION=PASS; INSTANCE="+instance,flush=True)
    iam=c.gj(["projects","get-iam-policy",c.PROJECT],"STAFF_PROJECT_IAM")
    member="serviceAccount:"+SA
    has_secret=secret_policy(member)
    conditions=[x["condition"] for x in iam.get("bindings",[]) if x.get("role")=="roles/cloudsql.client"
        and (x.get("condition") or {}).get("title")==c.SQL_TITLE and x["condition"].get("expression")==c.SQL_EXPR]
    c.require(len(conditions)==1,"SQL_IAM_CONDITION_STOP")
    has_sql=any(x.get("role")=="roles/cloudsql.client" and member in x.get("members",[])
                and (not x.get("condition") or x["condition"]==conditions[0]) for x in iam.get("bindings",[]))
    print("STAFF_CANDIDATE_DEFINITION=PASS",flush=True)
    if not args.apply:
        print("READ_ONLY_PREFLIGHT=PASS",flush=True);return
    c.require(args.accept_existing_workers,"EXISTING_WORKERS_APPROVAL_REQUIRED")
    with tempfile.TemporaryDirectory(prefix="secumie-staff-prod-") as tmp:
        work=Path(tmp)
        deadline()
        now=c.read_service(SERVICE)
        check_old(now)
        c.require(now["spec"]==initial["spec"],"STAFF_TEMPLATE_CHANGED")
        c.require(c.binding_set(c.policy(SERVICE))==original_policy,"STAFF_SERVICE_IAM_CHANGED")
        if not has_sql:
            cond=work/"condition.json";cond.write_text(json.dumps(conditions[0]))
            c.gc(["projects","add-iam-policy-binding",c.PROJECT,"--member="+member,"--role=roles/cloudsql.client",
                  "--condition-from-file="+str(cond),"--format=none"],"STAFF_SQL_IAM")
        else:
            print("EXISTING_STAFF_SQL_IAM_REUSED",flush=True)
        if not has_secret:
            c.gc(["secrets","add-iam-policy-binding",SECRET,"--member="+member,"--role=roles/secretmanager.secretAccessor",
                  "--condition=None","--format=none"],"STAFF_SECRET_IAM")
        bindings=c.gj(["secrets","get-iam-policy",SECRET],"STAFF_SECRET_READBACK").get("bindings",[])
        c.require(len(bindings)==1 and bindings[0].get("role")=="roles/secretmanager.secretAccessor"
                  and not bindings[0].get("condition") and bindings[0].get("members")==[member],"STAFF_SECRET_IAM_STOP")
        print("STAFF_IAM=PASS",flush=True)
        path=work/"staff.yaml";path.write_text(yaml.safe_dump(desired,sort_keys=False))
        c.require(c.read_service(SERVICE)["spec"]==initial["spec"],"STAFF_TEMPLATE_CHANGED_BEFORE_DEPLOY")
        c.gc(c.runargs("services","replace",str(path)),"STAFF_CANDIDATE_DEPLOY")
        after=c.read_service(SERVICE)
        c.require(after["status"].get("latestCreatedRevisionName")==NEW,"STAFF_CANDIDATE_NAME_STOP")
        expected_traffic=sorted(traffic_signature(initial)+[(NEW,TAG,0)])
        c.require(traffic_signature(after)==expected_traffic,"STAFF_TRAFFIC_OR_TAG_CHANGED")
        tagged=[x for x in after["status"]["traffic"] if x.get("tag")==TAG]
        c.require(len(tagged)==1 and tagged[0].get("url","").startswith("https://"),"STAFF_TAG_URL_STOP")
        rev=c.read_revision(NEW)
        c.require(any(x.get("type")=="Ready" and x.get("status")=="True"
                      for x in rev["status"].get("conditions",[])),"STAFF_CANDIDATE_NOT_READY")
        containers={x["name"]:x for x in rev["spec"]["containers"]}
        c.require(set(containers)=={"app","sql-proxy"} and containers["app"]["image"]==IMAGE
                  and containers["sql-proxy"]["image"] in (c.PROXY,PROXY_MANIFEST),"STAFF_IMAGE_STOP")
        expected_app=desired["spec"]["template"]["spec"]["containers"][0]
        c.require(c.envmap(containers["app"])==c.envmap(expected_app),"STAFF_ENV_STOP")
        for key in ("resources","command","args","ports","volumeMounts","startupProbe"):
            c.require(containers["app"].get(key)==expected_app.get(key),"STAFF_APP_SPEC_STOP_"+key)
        c.require(rev["spec"].get("serviceAccountName")==SA,"STAFF_SA_CHANGED")
        c.require(rev["spec"].get("volumes",[])==oldrev["spec"].get("volumes",[]),"STAFF_VOLUME_CHANGED")
        for key in ("containerConcurrency","timeoutSeconds"):
            c.require(rev["spec"].get(key)==oldrev["spec"].get(key),"STAFF_REVISION_SPEC_STOP_"+key)
        c.require(containers["sql-proxy"].get("args")==desired["spec"]["template"]["spec"]["containers"][1]["args"],"STAFF_PROXY_ARGS_STOP")
        public_anchors()
        c.require(c.binding_set(c.policy(SERVICE))==original_policy,"STAFF_PUBLIC_IAM_CHANGED")
        print("STAFF_CANDIDATE_READY="+NEW,flush=True)
        print("STAFF_CURRENT_PRODUCTION="+OLD,flush=True)
        print("STAFF_CANDIDATE_TRAFFIC=0; EXISTING_TAGS_PRESERVED=PASS",flush=True)
        print("STAFF_CANDIDATE_URL="+tagged[0]["url"],flush=True)
        print("STAFF_CANDIDATE_READY; AUTHENTICATED_ACCEPTANCE_REQUIRED; NO_PROMOTION",flush=True)

if __name__=="__main__":
    try:
        main()
    except c.Stop as e:
        print("STOP: "+str(e)+"; preserve partial state",file=sys.stderr)
        sys.exit(2)
    except Exception:
        print("STOP: UNEXPECTED_FAILURE; no configuration or secret dump",file=sys.stderr)
        sys.exit(3)
