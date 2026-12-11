#!/usr/bin/env python3
"""Digest-bound WEB-only PR #169 production release runbook.

Phases are deliberately separate. `preflight` is read-only. `candidate --apply`
may create only the named 0% WEB revision. Promotion and rollback require an
explicit approval reference and are never called by candidate preparation.
"""
import argparse
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile

from secumie_scan_identity_gate import (IdentityStop, read_existing_scan,
                                        validate_scan_identity)

PROJECT = "msp-zabbix"
REGION = "asia-northeast1"
SERVICE = "secumie-web-general-prod"
INSIGHT = "secumie-insight-general-prod"
STAFF = "sales-tools"
HOST = "service.atlib.jp"
PUBLIC_URL = "https://service.atlib.jp/secumie-web/"
LB_IP = "136.69.71.191"
IMAGE_BASE = REGION + "-docker.pkg.dev/" + PROJECT + "/cloud-run-source-deploy/secumie-general"
IMAGE = IMAGE_BASE + "@sha256:e3b072e0e1c0d2cb6cb125835c6f3e895fafba7822c8fa0724825648ac9d7bc1"
SCAN = "projects/msp-zabbix/locations/asia/scans/92a9be9c-80f2-444c-8874-3973ebf3e9ca"
CANDIDATE = "secumie-web-general-prod-wsc169-f53efe7"
REQUIRED_ENV = {
    "SECUMIE_GENERAL_KIND", "SECUMIE_GENERAL_HOST", "SECUMIE_GENERAL_ENABLED",
    "SECUMIE_TURNSTILE_SITE_KEY", "SECUMIE_TURNSTILE_SECRET", "SMTP_HOST",
    "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM", "SECUMIE_CONSULTATION_NOTIFY_EMAIL",
    "SECUMIE_GENERAL_DB_NAME", "SECUMIE_GENERAL_DB_USER", "SECUMIE_GENERAL_DB_HOST",
    "SECUMIE_GENERAL_DB_PORT", "SECUMIE_GENERAL_DB_PASSWORD",
    "SECUMIE_GENERAL_RECEIPT_SECRET", "SLACK_WEBHOOK_DIAGNOSTIC",
}
SECRET_ENV = {"SECUMIE_TURNSTILE_SECRET", "SMTP_PASSWORD",
              "SECUMIE_GENERAL_DB_PASSWORD", "SECUMIE_GENERAL_RECEIPT_SECRET",
              "SLACK_WEBHOOK_DIAGNOSTIC"}

class Stop(Exception):
    pass

def require(ok, label):
    if not ok:
        raise Stop(label)

def gcloud_binary():
    return "gcloud.cmd" if os.name == "nt" else "gcloud"

def gc(args, label, json_output=False):
    command = [gcloud_binary(), *args, "--project=" + PROJECT, "--quiet"]
    if json_output:
        command.append("--format=json")
    try:
        done = subprocess.run(command, capture_output=True, text=True, timeout=600)
    except (OSError, subprocess.TimeoutExpired):
        raise Stop(label + "_EXECUTION_FAILED") from None
    require(done.returncode == 0, label + "_FAILED")
    if not json_output:
        return done.stdout
    try:
        return json.loads(done.stdout)
    except (ValueError, TypeError):
        raise Stop(label + "_JSON_INVALID") from None

def runargs(*args):
    return ["run", *args, "--region=" + REGION]

def service(name):
    return gc(runargs("services", "describe", name), "SERVICE_" + name, True)

def revision(name):
    return gc(runargs("revisions", "describe", name), "REVISION_" + name, True)

def policy(name):
    return gc(runargs("services", "get-iam-policy", name), "IAM_" + name, True)

def canonical_hash(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True,
        separators=(",", ":")).encode()).hexdigest()

def traffic(service_doc):
    return sorted((item.get("revisionName", ""), item.get("tag", ""),
                   item.get("percent") or 0)
                  for item in service_doc.get("status", {}).get("traffic", []))

def active_revision(service_doc):
    active = [item for item in service_doc.get("status", {}).get("traffic", [])
              if (item.get("percent") or 0) > 0]
    require(len(active) == 1 and active[0].get("percent") == 100
            and active[0].get("revisionName"), "TRAFFIC_NOT_SINGLE_100")
    return active[0]["revisionName"]

def containers(spec):
    result = {item["name"]: item for item in spec.get("containers", [])}
    require(set(result) == {"app", "sql-proxy"}, "WEB_CONTAINER_SET_STOP")
    return result

def envmap(container):
    values = {item["name"]: item for item in container.get("env", [])}
    require(len(values) == len(container.get("env", [])), "DUPLICATE_ENV")
    return values

def secret_refs(app):
    env = envmap(app)
    refs = {}
    for name in SECRET_ENV:
        ref = env.get(name, {}).get("valueFrom", {}).get("secretKeyRef")
        require(isinstance(ref, dict) and ref.get("name") and ref.get("key"),
                "SECRET_REF_MISSING_" + name)
        refs[name] = {"name": ref["name"], "key": ref["key"]}
    return refs

def summary(name, doc):
    active = active_revision(doc)
    rev = revision(active)
    app = next(item for item in rev["spec"]["containers"] if item.get("name") == "app")
    image = app.get("image", "")
    require(re.fullmatch(r".+@sha256:[a-f0-9]{64}", image) is not None,
            "ACTIVE_IMAGE_NOT_IMMUTABLE_" + name)
    return {"service": name, "revision": active,
            "digest": image.split("@", 1)[1], "image": image,
            "traffic": traffic(doc), "specHash": canonical_hash(doc.get("spec"))}

def validate_current_web(doc):
    annotations = doc.get("metadata", {}).get("annotations", {})
    require(annotations.get("run.googleapis.com/ingress") == "internal-and-cloud-load-balancing",
            "INGRESS_CHANGED")
    require(annotations.get("run.googleapis.com/default-url-disabled") == "true",
            "DEFAULT_URL_CHANGED")
    current = active_revision(doc)
    rev = revision(current)
    require(any(x.get("type") == "Ready" and x.get("status") == "True"
                for x in rev.get("status", {}).get("conditions", [])), "CURRENT_NOT_READY")
    spec = rev["spec"]
    require(spec.get("serviceAccountName") == SERVICE + "@" + PROJECT + ".iam.gserviceaccount.com",
            "SERVICE_ACCOUNT_CHANGED")
    cs = containers(spec)
    env = envmap(cs["app"])
    require(REQUIRED_ENV <= set(env), "ENV_CONTRACT_INCOMPLETE")
    require(env["SECUMIE_GENERAL_KIND"].get("value") == "WEB"
            and env["SECUMIE_GENERAL_HOST"].get("value") == HOST
            and env["SECUMIE_GENERAL_ENABLED"].get("value") == "true",
            "WEB_RUNTIME_CONTRACT_CHANGED")
    refs = secret_refs(cs["app"])
    proxy = cs["sql-proxy"]
    require(proxy.get("args") == ["--private-ip", "--address=0.0.0.0", "--port=5432",
            "--run-connection-test", PROJECT + ":" + REGION + ":secumie-sg-shared-prod-db"],
            "SQL_PROXY_CONTRACT_CHANGED")
    template_annotations = rev.get("metadata", {}).get("annotations", {})
    for key, expected in {
        "autoscaling.knative.dev/maxScale": "1",
        "autoscaling.knative.dev/minScale": "0",
        "run.googleapis.com/vpc-access-egress": "private-ranges-only",
    }.items():
        require(template_annotations.get(key) == expected, "RUNTIME_ANNOTATION_CHANGED_" + key)
    require(spec.get("containerConcurrency") == 20 and spec.get("timeoutSeconds") == 60,
            "RUNTIME_LIMIT_CHANGED")
    require(cs["app"].get("resources", {}).get("limits") == {"cpu": "1", "memory": "512Mi"},
            "APP_RESOURCE_CHANGED")
    return current, rev, refs

def validate_scan():
    try:
        read = read_existing_scan(SCAN)
        result = validate_scan_identity(expected_image=IMAGE, read=read)
    except IdentityStop as error:
        raise Stop("SCAN_IDENTITY_" + str(error)) from None
    require(result["occurrences"] == 26, "PUBLIC_SCAN_OCCURRENCE_COUNT_CHANGED")
    severity = result["severity"]
    require(sum(severity.get(key, 0) for key in ("CRITICAL", "HIGH", "UNKNOWN",
            "SEVERITY_UNSPECIFIED")) == 0, "PUBLIC_SECURITY_GATE_STOP")
    return result

def validate_artifact():
    digest = gc(["artifacts", "docker", "images", "describe", IMAGE,
                 "--format=value(image_summary.digest)"], "PUBLIC_ARTIFACT").strip()
    require(digest == IMAGE.split("@", 1)[1], "PUBLIC_ARTIFACT_DIGEST_MISMATCH")

def validate_public_route():
    addresses = sorted({item[4][0] for item in socket.getaddrinfo(HOST, 443,
                       type=socket.SOCK_STREAM)})
    require(LB_IP in addresses, "PUBLIC_DNS_LB_CHANGED")
    try:
        response = subprocess.run(["curl", "-sS", "--noproxy", "*", "--resolve",
            HOST + ":443:" + LB_IP, "--max-time", "45", "-H", "Cache-Control: no-cache",
            "-w", "\n%{http_code}", PUBLIC_URL + "?wsc169_preflight=1"],
            capture_output=True, timeout=50)
        body, separator, status = response.stdout.rpartition(b"\n")
    except (OSError, subprocess.TimeoutExpired):
        raise Stop("PUBLIC_CANONICAL_READ_FAILED") from None
    require(response.returncode == 0 and separator and status == b"200"
            and b'id="general-intake"' in body, "PUBLIC_CANONICAL_ROUTE_STOP")
    return addresses

def collect_preflight():
    validate_artifact()
    scan = validate_scan()
    web = service(SERVICE)
    current, current_rev, refs = validate_current_web(web)
    insight = summary(INSIGHT, service(INSIGHT))
    staff = summary(STAFF, service(STAFF))
    addresses = validate_public_route()
    state = {
        "schemaVersion": 1, "project": PROJECT, "region": REGION,
        "service": SERVICE, "candidateImage": IMAGE, "scanId": SCAN,
        "scanOccurrences": scan["occurrences"], "scanResourceUris": scan["resourceUris"],
        "scanPackageTypes": scan["packageTypes"], "scanSeverity": scan["severity"],
        "currentRevision": current,
        "currentDigest": containers(current_rev["spec"])["app"]["image"].split("@", 1)[1],
        "currentImage": containers(current_rev["spec"])["app"]["image"],
        "currentTraffic": traffic(web), "rollbackRevision": current,
        "serviceSpecHash": canonical_hash(web.get("spec")),
        "serviceIamHash": canonical_hash(policy(SERVICE)),
        "secretRefs": refs, "dnsAddresses": addresses,
        "insight": insight, "staff": staff,
    }
    print("WEB_READ_ONLY_PREFLIGHT=PASS")
    print(json.dumps(state, sort_keys=True))
    return state, web, current_rev

def candidate_definition(web, current_rev):
    require(active_revision(web) == current_rev["metadata"]["name"], "CURRENT_REVISION_DRIFT")
    source_metadata = web.get("metadata", {})
    exported = {
        "apiVersion": "serving.knative.dev/v1",
        "kind": "Service",
        "metadata": {
            "name": SERVICE,
            "annotations": {key: value for key, value in source_metadata.get("annotations", {}).items()
                            if key in {"run.googleapis.com/ingress",
                                       "run.googleapis.com/default-url-disabled",
                                       "run.googleapis.com/invoker-iam-disabled",
                                       "run.googleapis.com/maxScale"}},
            "labels": copy.deepcopy(source_metadata.get("labels", {})),
        },
        "spec": copy.deepcopy(web["spec"]),
    }
    template = exported["spec"]["template"]
    template["metadata"]["name"] = CANDIDATE
    template["metadata"].setdefault("labels", {})["source-rev"] = "f53efe7d1989"
    template["metadata"]["labels"]["release"] = "wsc169-public-web"
    cs = containers(template["spec"])
    cs["app"]["image"] = IMAGE
    exported["spec"]["traffic"] = [{"revisionName": current_rev["metadata"]["name"],
                                      "percent": 100}]
    return exported

def verify_candidate(before, current_rev):
    after = service(SERVICE)
    require(active_revision(after) == before["currentRevision"], "WEB_TRAFFIC_CHANGED")
    require(traffic(after) == before["currentTraffic"], "WEB_TRAFFIC_SHAPE_CHANGED")
    candidate = revision(CANDIDATE)
    require(any(x.get("type") == "Ready" and x.get("status") == "True"
                for x in candidate.get("status", {}).get("conditions", [])), "CANDIDATE_NOT_READY")
    candidate_cs = containers(candidate["spec"])
    current_cs = containers(current_rev["spec"])
    require(candidate_cs["app"].get("image") == IMAGE, "CANDIDATE_IMAGE_MISMATCH")
    for name in ("app", "sql-proxy"):
        left = copy.deepcopy(candidate_cs[name]); right = copy.deepcopy(current_cs[name])
        if name == "app":
            left["image"] = right.get("image")
        require(left == right, "CANDIDATE_RUNTIME_DELTA_" + name)
    for key in ("serviceAccountName", "containerConcurrency", "timeoutSeconds", "volumes"):
        require(candidate["spec"].get(key) == current_rev["spec"].get(key),
                "CANDIDATE_SPEC_DELTA_" + key)
    require(canonical_hash(policy(SERVICE)) == before["serviceIamHash"], "WEB_IAM_CHANGED")
    require(secret_refs(candidate_cs["app"]) == before["secretRefs"], "SECRET_REFS_CHANGED")
    require(summary(INSIGHT, service(INSIGHT)) == before["insight"], "INSIGHT_CHANGED")
    require(summary(STAFF, service(STAFF)) == before["staff"], "STAFF_CHANGED")
    result = {"candidateRevision": CANDIDATE,
              "candidateDigest": candidate_cs["app"]["image"].split("@", 1)[1],
              "configuredImage": candidate_cs["app"].get("image"),
              "trafficPercent": 0, "rollbackRevision": before["rollbackRevision"],
              "insightUnchanged": True, "staffUnchanged": True,
              "iamUnchanged": True, "secretRefsUnchanged": True}
    print("WEB_PRODUCTION_CANDIDATE_0_PERCENT=PASS")
    print(json.dumps(result, sort_keys=True))
    return result

def create_candidate(apply):
    before, web, current_rev = collect_preflight()
    definition = candidate_definition(web, current_rev)
    if not apply:
        print("WEB_CANDIDATE_PLAN=PASS; NO_CHANGES")
        return
    existing = gc(runargs("revisions", "list", "--filter=metadata.name=" + CANDIDATE),
                  "CANDIDATE_EXISTENCE", True)
    require(isinstance(existing, list) and len(existing) <= 1, "CANDIDATE_IDENTITY_AMBIGUOUS")
    if not existing:
        with tempfile.TemporaryDirectory(prefix="wsc169-web-candidate-") as temp:
            path = Path(temp) / "service.yaml"
            # JSON is valid YAML and avoids an extra runtime dependency.
            path.write_text(json.dumps(definition, ensure_ascii=False, indent=2), encoding="utf-8")
            gc(runargs("services", "replace", str(path)), "WEB_CANDIDATE_CREATE")
    verify_candidate(before, current_rev)

def promote(approval):
    require(bool(approval and re.fullmatch(r"[A-Za-z0-9._:/#-]{8,200}", approval)),
            "TRAFFIC_APPROVAL_REQUIRED")
    before, _web, current_rev = collect_preflight()
    verify_candidate(before, current_rev)
    gc(runargs("services", "update-traffic", SERVICE,
       "--to-revisions=" + CANDIDATE + "=100"), "WEB_TRAFFIC_SWITCH")
    print("WEB_TRAFFIC_SWITCH_EXECUTED; APPROVAL=" + approval)

def rollback(approval, failed_revision, rollback_revision):
    require(bool(approval and re.fullmatch(r"[A-Za-z0-9._:/#-]{8,200}", approval)),
            "ROLLBACK_APPROVAL_REQUIRED")
    require(failed_revision == CANDIDATE, "ROLLBACK_FAILED_REVISION_MISMATCH")
    require(isinstance(rollback_revision, str) and rollback_revision != CANDIDATE
            and rollback_revision.startswith(SERVICE + "-"), "ROLLBACK_ANCHOR_INVALID")
    web = service(SERVICE)
    require(active_revision(web) == CANDIDATE, "ROLLBACK_THIRD_REVISION_STOP")
    anchor = revision(rollback_revision)
    require(anchor.get("metadata", {}).get("name") == rollback_revision
            and any(x.get("type") == "Ready" and x.get("status") == "True"
                    for x in anchor.get("status", {}).get("conditions", [])),
            "ROLLBACK_ANCHOR_NOT_READY")
    gc(runargs("services", "update-traffic", SERVICE,
       "--to-revisions=" + rollback_revision + "=100"), "WEB_ROLLBACK")
    print("WEB_ROLLBACK_EXECUTED; APPROVAL=" + approval + "; REVISION=" + rollback_revision)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="phase", required=True)
    sub.add_parser("preflight")
    candidate = sub.add_parser("candidate")
    candidate.add_argument("--apply", action="store_true")
    promotion = sub.add_parser("promote")
    promotion.add_argument("--approval")
    rb = sub.add_parser("rollback")
    rb.add_argument("--approval")
    rb.add_argument("--failed-revision")
    rb.add_argument("--rollback-revision")
    args = parser.parse_args()
    if args.phase == "preflight": collect_preflight()
    elif args.phase == "candidate": create_candidate(args.apply)
    elif args.phase == "promote": promote(args.approval)
    else: rollback(args.approval, args.failed_revision, args.rollback_revision)

if __name__ == "__main__":
    try:
        main()
    except Stop as error:
        print("STOP: " + str(error), file=sys.stderr)
        sys.exit(2)
    except KeyboardInterrupt:
        print("STOP: INTERRUPTED", file=sys.stderr)
        sys.exit(130)
    except Exception:
        print("STOP: UNEXPECTED_FAILURE; no secret/config dump", file=sys.stderr)
        sys.exit(3)
