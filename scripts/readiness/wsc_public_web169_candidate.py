#!/usr/bin/env python3
"""Owner-approved WEB-only candidate; never assign traffic or change IAM/Secret/DB."""
import argparse
import copy
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import secumie_general_production_candidate as c
from secumie_scan_identity_gate import read_existing_scan, validate_scan_identity, IdentityStop

SERVICE="secumie-web-general-prod"
OLD=SERVICE+"-wsc-copy-50a1ed5"
NEW=SERVICE+"-wsc169-e3b072e"
SA=SERVICE+"@msp-zabbix.iam.gserviceaccount.com"
OLD_IMAGE=c.BASE+"@sha256:673231bbdec86d0bc4edfea9c7b17a0f9f48a3a2ef48e55d06e5993dc3cf3cce"
IMAGE=c.BASE+"@sha256:e3b072e0e1c0d2cb6cb125835c6f3e895fafba7822c8fa0724825648ac9d7bc1"
SCAN="projects/msp-zabbix/locations/asia/scans/92a9be9c-80f2-444c-8874-3973ebf3e9ca"
OTHER=("sales-tools","secumie-insight-general-prod")
PROXY_MANIFEST="gcr.io/cloud-sql-connectors/cloud-sql-proxy@sha256:d3e789e2d9fab9a3fdcb7c177dec9d42f76ccab97dd488e252290f3f3010a116"
SECURITY_COUNTS={"LOW":11,"MEDIUM":8,"MINIMAL":7}
WEB_IAM_HASH="4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945"
OTHER_BASELINE={
    "sales-tools":("sales-tools-secumie-staff-a700eab","0109fc4fbf3beb00891d58abcbd1f9db95e7909d87e5a786024c5d2368c3e5dd","4421feab476e5d1902d89ba9e2199e07b5b21c72dcd7c883c4931db95e651519"),
    "secumie-insight-general-prod":("secumie-insight-general-prod-notify-03e48d9","e1164311861ab09be04df7fae76ddec2071abf3707af49c39f002e4a7d870cb9",WEB_IAM_HASH),
}

def digest(x):
    return hashlib.sha256(json.dumps(x,sort_keys=True,separators=(",",":")).encode()).hexdigest()

def traffic(s):
    return sorted((x.get("revisionName",""),x.get("tag",""),x.get("percent") or 0)
                  for x in s["status"]["traffic"])

def pinned_traffic(s):
    out=[]
    for rev,tag,pct in traffic(s):
        c.require(bool(rev),"TRAFFIC_REVISION_MISSING")
        item={"revisionName":rev,"percent":pct}
        if tag: item["tag"]=tag
        out.append(item)
    c.require(sum(x["percent"] for x in out)==100,"TRAFFIC_SUM_STOP")
    return out

def check_boundary(s):
    a=s["metadata"].get("annotations",{})
    c.require(c.traffic_is_old(s,OLD),"WEB_TRAFFIC_DRIFT")
    c.require(a.get("run.googleapis.com/ingress")=="internal-and-cloud-load-balancing"
              and a.get("run.googleapis.com/default-url-disabled")=="true","WEB_PUBLIC_BOUNDARY_DRIFT")

def check_ready(rev,name,image):
    c.require(rev["metadata"]["name"]==name and any(x.get("type")=="Ready" and x.get("status")=="True"
              for x in rev["status"].get("conditions",[])),"REVISION_NOT_READY")
    spec=rev["spec"]
    a={x["name"]:x for x in spec["containers"]}
    c.require(set(a)=={"app","sql-proxy"} and len(spec["containers"])==2,"CONTAINER_SET_DRIFT")
    c.require(spec.get("serviceAccountName")==SA and a["app"]["image"]==image
              and a["sql-proxy"]["image"] in (c.PROXY,PROXY_MANIFEST),"IDENTITY_IMAGE_PROXY_DRIFT")
    # Multi-container API reports per-container resolved image digests.
    statuses=rev["status"].get("containerStatuses",[])
    if statuses:
        matches=[x.get("imageDigest","") for x in statuses if x.get("name")=="app"]
        c.require(len(matches)==1 and matches[0] in (image,image.split("@")[1]),"RESOLVED_APP_DIGEST_DRIFT")
    else:
        c.require(c.actual_digest(rev)==image,"RESOLVED_APP_DIGEST_DRIFT")
    env=c.envmap(a["app"])
    for k,v in {"SECUMIE_GENERAL_KIND":"WEB","SECUMIE_GENERAL_ENABLED":"true",
                "SECUMIE_GENERAL_HOST":"service.atlib.jp","SECUMIE_GENERAL_DB_NAME":"secumie_general",
                "SECUMIE_GENERAL_DB_USER":"secumie_general_writer_prod","SECUMIE_GENERAL_DB_HOST":"127.0.0.1",
                "SECUMIE_GENERAL_DB_PORT":"5432"}.items():
        c.require(env.get(k,{}).get("value")==v,"WEB_ENV_DRIFT_"+k)
    for k in ("SECUMIE_TURNSTILE_SECRET","SECUMIE_GENERAL_DB_PASSWORD","SECUMIE_GENERAL_RECEIPT_SECRET","SMTP_PASSWORD"):
        c.require(bool(env.get(k,{}).get("valueFrom",{}).get("secretKeyRef")),"SECRET_REFERENCE_MISSING_"+k)
    c.require(bool(env.get("SECUMIE_TURNSTILE_SITE_KEY")),"TURNSTILE_SITE_KEY_MISSING")
    c.require("msp-zabbix:asia-northeast1:secumie-sg-shared-prod-db" in a["sql-proxy"].get("args",[])
              and "--private-ip" in a["sql-proxy"].get("args",[]),"SQL_PROXY_TARGET_DRIFT")
    ann=rev["metadata"].get("annotations",{})
    c.require(ann.get("autoscaling.knative.dev/minScale","0")=="0","MIN_SCALE_DRIFT")
    c.require(ann.get("run.googleapis.com/vpc-access-egress")=="private-ranges-only","NETWORK_DRIFT")
    return spec

def compare_spec(old,new,image):
    expected=copy.deepcopy(old)
    actual=copy.deepcopy(new)
    # The replace API rejects the output-only empty map and revision readback
    # may either omit it or return {}. Treat only those two forms as equal.
    if expected.get("sandboxes")=={}: expected.pop("sandboxes")
    if actual.get("sandboxes")=={}: actual.pop("sandboxes")
    matches=[x for x in expected["containers"] if x.get("name")=="app"]
    c.require(len(matches)==1,"APP_CONTAINER_MISSING")
    matches[0]["image"]=image
    old_proxy=next((x for x in expected["containers"] if x.get("name")=="sql-proxy"),None)
    new_proxy=next((x for x in actual["containers"] if x.get("name")=="sql-proxy"),None)
    c.require(old_proxy is not None and new_proxy is not None,"PROXY_CONTAINER_MISSING")
    # Cloud Run service templates retain the approved OCI index while revision
    # readback resolves its verified linux/amd64 manifest. Canonical 19.21.1
    # established this exact index -> manifest pair; no other normalization is accepted.
    c.require(old_proxy.get("image") in (c.PROXY,PROXY_MANIFEST)
              and new_proxy.get("image") in (c.PROXY,PROXY_MANIFEST),"PROXY_IDENTITY_DRIFT")
    old_proxy["image"]=new_proxy["image"]
    c.require(expected==actual,"REVISION_SPEC_DELTA_EXCEEDS_IMAGE")

def runtime_annotations(m):
    # Server-assigned revision metadata is excluded, all runtime-affecting annotations retained.
    return {k:v for k,v in m.get("annotations",{}).items()
            if k.startswith(("autoscaling.knative.dev/","run.googleapis.com/")) and k not in
            ("run.googleapis.com/operation-id","run.googleapis.com/creator","run.googleapis.com/lastModifier",
             "run.googleapis.com/client-name","run.googleapis.com/client-version","run.googleapis.com/build-id",
             "run.googleapis.com/build-source-location","run.googleapis.com/build-image-uri")}

def other_snapshot():
    return {name:{"specHash":digest(s["spec"]),"traffic":traffic(s),
                  "latestCreated":s["status"].get("latestCreatedRevisionName"),
                  "latestReady":s["status"].get("latestReadyRevisionName"),
                  "iamHash":digest(c.binding_set(c.policy(name)))}
            for name in OTHER for s in [c.read_service(name)]}

def make_definition(doc,live,oldrev):
    d=copy.deepcopy(doc)
    c.require(d["metadata"]["name"]==SERVICE,"EXPORT_SERVICE_MISMATCH")
    t=d["spec"]["template"]
    c.require(t["spec"]==live["spec"]["template"]["spec"],"EXPORT_TEMPLATE_DRIFT")
    compare_spec(oldrev["spec"],t["spec"],OLD_IMAGE)
    c.require(runtime_annotations(t["metadata"])==runtime_annotations(oldrev["metadata"]),
              "EXPORT_RUNTIME_ANNOTATION_DRIFT")
    a=next(x for x in t["spec"]["containers"] if x["name"]=="app")
    a["image"]=IMAGE
    # Cloud Run readback emits an empty output-only map which the replace
    # protobuf decoder rejects. Remove only that exact empty normalization.
    if t["spec"].get("sandboxes")=={}:
        del t["spec"]["sandboxes"]
    t["metadata"]["name"]=NEW
    d["spec"]["traffic"]=pinned_traffic(live)
    c.require(not any(x["revisionName"]==NEW for x in d["spec"]["traffic"]),"CANDIDATE_TRAFFIC_PRESENT")
    # Preserve resourceVersion as an optimistic concurrency check if returned by the service.
    if live["metadata"].get("resourceVersion"):
        d["metadata"]["resourceVersion"]=live["metadata"]["resourceVersion"]
    return d

def selftest():
    old={"containers":[{"name":"app","image":OLD_IMAGE},{"name":"sql-proxy","image":PROXY_MANIFEST}],"sandboxes":{}}
    doc={"metadata":{"name":SERVICE},"spec":{"template":{"metadata":{},"spec":copy.deepcopy(old)}}}
    live={"metadata":{},"spec":copy.deepcopy(doc["spec"]),"status":{"traffic":[{"revisionName":OLD,"percent":100}]}}
    rev={"metadata":{},"spec":copy.deepcopy(old)}
    d=make_definition(doc,live,rev)
    assert d["spec"]["template"]["metadata"]["name"]==NEW
    assert "sandboxes" not in d["spec"]["template"]["spec"]
    readback=copy.deepcopy(d["spec"]["template"]["spec"]);readback["sandboxes"]={}
    compare_spec(old,readback,IMAGE)
    assert d["spec"]["traffic"]==[{"revisionName":OLD,"percent":100}]
    assert doc["spec"]["template"]["spec"]==old
    bad=copy.deepcopy(d["spec"]["template"]["spec"]);bad["containers"][1]["image"]=IMAGE
    try: compare_spec(old,bad,IMAGE)
    except c.Stop: pass
    else: raise AssertionError("sidecar drift accepted")
    normalized=copy.deepcopy(readback)
    normalized["containers"][1]["image"]=c.PROXY
    compare_spec(old,normalized,IMAGE)
    print("WEB_ONLY_DEFINITION_SELFTEST=PASS",flush=True)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply",action="store_true")
    parser.add_argument("--verify-existing",action="store_true")
    parser.add_argument("--self-test",action="store_true")
    args=parser.parse_args()
    if args.apply and args.verify_existing:
        parser.error("--apply and --verify-existing are mutually exclusive")
    selftest()
    if args.self_test: return
    os.umask(0o077)
    evidence=Path(tempfile.mkdtemp(prefix="wsc-web169-candidate-",dir=Path.home()))
    print("EVIDENCE="+str(evidence),flush=True)
    c.require(c.gc(["projects","describe",c.PROJECT,"--format=value(projectNumber)"],"PROJECT").strip()=="135863453696","PROJECT_DRIFT")
    c.require(c.gc(["artifacts","docker","images","describe",IMAGE,"--format=value(image_summary.digest)"],"IMAGE").strip()==IMAGE.split("@")[1],"ARTIFACT_DIGEST_DRIFT")
    read=read_existing_scan(SCAN)
    result=validate_scan_identity(expected_image=IMAGE,read=read)
    c.require(result["occurrences"]==26 and result["severity"]==SECURITY_COUNTS,"SCAN_FINDING_SET_DRIFT")
    (evidence/"scan-identity.json").write_text(json.dumps(result,indent=2)+"\n")
    print("PUBLIC_EXISTING_SCAN_IDENTITY_AND_SECURITY=PASS; NO_RESCAN",flush=True)
    live=c.read_service(SERVICE);check_boundary(live)
    if args.verify_existing:
        c.require(live["status"].get("latestCreatedRevisionName")==NEW,"WEB_CANDIDATE_NOT_LATEST_CREATED")
        oldrev=c.read_revision(OLD);check_ready(oldrev,OLD,OLD_IMAGE)
        rev=c.read_revision(NEW);check_ready(rev,NEW,IMAGE)
        compare_spec(oldrev["spec"],rev["spec"],IMAGE)
        c.require(runtime_annotations(oldrev["metadata"])==runtime_annotations(rev["metadata"]),
                  "CANDIDATE_RUNTIME_ANNOTATION_DRIFT")
        web_iam=digest(c.binding_set(c.policy(SERVICE)))
        others=other_snapshot()
        c.require(web_iam==WEB_IAM_HASH,"WEB_IAM_DRIFT")
        for name,(revision,spec_hash,iam_hash) in OTHER_BASELINE.items():
            item=others[name]
            c.require(item["latestCreated"]==revision and item["latestReady"]==revision
                      and item["specHash"]==spec_hash and item["iamHash"]==iam_hash,
                      "OTHER_SERVICE_DRIFT_"+name)
        (evidence/"after.json").write_text(json.dumps({"candidateRevision":NEW,"candidateImage":IMAGE,
            "ready":True,"traffic":traffic(live),"webIamHash":web_iam,"other":others,
            "revisionSpecHash":digest(rev["spec"])},indent=2)+"\n")
        print("WEB_CANDIDATE_READY="+NEW,flush=True)
        print("WEB_ZERO_PERCENT_CONFIG_ACCEPTANCE=PASS",flush=True)
        print("FORMAL_HOSTNAME_TURNSTILE_AND_BUSINESS_E2E=PENDING_SEPARATE_TRAFFIC_APPROVAL",flush=True)
        return
    c.require(live["status"].get("latestCreatedRevisionName")==OLD and live["status"].get("latestReadyRevisionName")==OLD,
              "WEB_OTHER_CANDIDATE_PRESENT")
    oldrev=c.read_revision(OLD);check_ready(oldrev,OLD,OLD_IMAGE)
    iam=c.binding_set(c.policy(SERVICE));others=other_snapshot()
    # Build the replace document from the exact readback. JSON is valid YAML,
    # avoids a separate parser dependency, and retains optimistic resourceVersion.
    doc={"apiVersion":"serving.knative.dev/v1","kind":"Service",
         "metadata":{"name":SERVICE,"resourceVersion":live["metadata"].get("resourceVersion"),
                     "annotations":{k:v for k,v in live["metadata"].get("annotations",{}).items()
                       if k in ("run.googleapis.com/ingress","run.googleapis.com/default-url-disabled",
                                "run.googleapis.com/invoker-iam-disabled","run.googleapis.com/maxScale")},
                     "labels":copy.deepcopy(live["metadata"].get("labels",{}))},
         "spec":copy.deepcopy(live["spec"])}
    desired=make_definition(doc,live,oldrev)
    before={"oldRevision":OLD,"oldImage":OLD_IMAGE,"candidateRevision":NEW,"candidateImage":IMAGE,
            "traffic":traffic(live),"webIamHash":digest(iam),"webSpecHash":digest(live["spec"]),"other":others}
    (evidence/"before.json").write_text(json.dumps(before,indent=2)+"\n")
    print("WEB_ONLY_PREFLIGHT=PASS; OLD_TRAFFIC=100; NEW_TRAFFIC=0",flush=True)
    if not args.apply: return
    current=c.read_service(SERVICE);check_boundary(current)
    c.require(current["spec"]==live["spec"] and traffic(current)==traffic(live)
              and current["metadata"].get("resourceVersion")==live["metadata"].get("resourceVersion")
              and c.binding_set(c.policy(SERVICE))==iam and other_snapshot()==others,"PRE_APPLY_DRIFT")
    # Sole mutation: exact WEB service revision creation. No tags or traffic
    # promotion, no IAM/Secret/DB writes, no actual diagnosis/form submission.
    with tempfile.TemporaryDirectory(prefix="wsc-web169-config-") as tmp:
        file=Path(tmp)/"candidate.yaml";file.write_text(json.dumps(desired,ensure_ascii=False,indent=2))
        c.gc(c.runargs("services","replace",str(file),"--dry-run"),"WEB_CANDIDATE_DRY_RUN")
        print("WEB_CANDIDATE_DRY_RUN=PASS",flush=True)
        print("WEB_CANDIDATE_REPLACE_ATTEMPTED",flush=True)
        c.gc(c.runargs("services","replace",str(file)),"WEB_CANDIDATE_CREATE")
    after=c.read_service(SERVICE);check_boundary(after)
    c.require(traffic(after)==traffic(live),"WEB_TRAFFIC_CHANGED")
    # A healthy zero-traffic revision is reported Ready=True/Retired while the
    # service latestReady pointer remains on the serving revision. Verify the
    # candidate revision directly; latestReady==NEW would incorrectly require
    # it to serve traffic.
    c.require(after["status"].get("latestCreatedRevisionName")==NEW,"WEB_CANDIDATE_NOT_LATEST_CREATED")
    rev=c.read_revision(NEW);check_ready(rev,NEW,IMAGE)
    compare_spec(oldrev["spec"],rev["spec"],IMAGE)
    c.require(runtime_annotations(oldrev["metadata"])==runtime_annotations(rev["metadata"]),"CANDIDATE_RUNTIME_ANNOTATION_DRIFT")
    c.require(c.binding_set(c.policy(SERVICE))==iam and other_snapshot()==others,"OTHER_SERVICE_OR_IAM_DRIFT")
    (evidence/"after.json").write_text(json.dumps({"candidateRevision":NEW,"candidateImage":IMAGE,"ready":True,
         "traffic":traffic(after),"webIamHash":digest(iam),"other":others,"revisionSpecHash":digest(rev["spec"])},indent=2)+"\n")
    print("WEB_CANDIDATE_READY="+NEW,flush=True)
    print("WEB_ZERO_PERCENT_CONFIG_ACCEPTANCE=PASS",flush=True)
    print("STAFF_INSIGHT_UNCHANGED; NO_IAM_SECRET_DB_MUTATION; NO_BUILD; NO_RESCAN; NO_TRAFFIC_SWITCH",flush=True)
    print("FORMAL_HOSTNAME_TURNSTILE_AND_BUSINESS_E2E=PENDING_SEPARATE_TRAFFIC_APPROVAL",flush=True)

if __name__=="__main__":
    try: main()
    except (c.Stop,IdentityStop) as e:
        print("STOP: "+str(e)+"; preserve partial state; do not rerun blindly",file=sys.stderr)
        sys.exit(2)
    except Exception:
        print("STOP: UNEXPECTED_FAILURE; inspect exact state; no configuration/secret dump",file=sys.stderr)
        sys.exit(3)
