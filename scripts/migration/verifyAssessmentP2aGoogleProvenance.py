#!/usr/bin/env python3
"""P2a V1 DSSE signature/subject/invocation subgate; not full source approval.
Uses Google-owned public key retrieval and OpenSSL per Google Cloud docs.
Read-only GCP commands; no caller-supplied key or signature success flag.
"""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

BASE="asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools-production-assessment-foundation-037-038"
TAG="assessment-p2a-617f69e74c91"
TYPE="application/vnd.in-toto+json"
PREDICATE="https://slsa.dev/provenance/v1"
BUILDER="https://cloudbuild.googleapis.com/GoogleHostedWorker"
KEY=re.compile(r"projects/verified-builder/locations/global/keyRings/attestor/cryptoKeys/google-hosted-worker/cryptoKeyVersions/([1-9][0-9]*)")
IMAGE=re.compile(re.escape(BASE)+r"@sha256:([0-9a-f]{64})")
BUILD=re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")

def require(ok,label):
    if not ok:
        raise ValueError(label)

def decode(s):
    require(isinstance(s,str) and bool(s),"BASE64_MISSING")
    return base64.b64decode(s+"="*(-len(s)%4),altchars=b"-_",validate=True)

def no_duplicate_keys(pairs):
    out={}
    for k,v in pairs:
        require(k not in out,"DUPLICATE_JSON_KEY")
        out[k]=v
    return out

def parse(raw):
    return json.loads(raw,object_pairs_hook=no_duplicate_keys)

def command(args, label):
    result=subprocess.run(args,capture_output=True,timeout=120,check=False)
    require(result.returncode==0,label)
    return result.stdout

def pae(payload):
    t=TYPE.encode("ascii")
    return b"DSSEv1 "+str(len(t)).encode()+b" "+t+b" "+str(len(payload)).encode()+b" "+payload

def verify_claims(doc,image,build,location):
    m=IMAGE.fullmatch(image)
    require(m and BUILD.fullmatch(build) and location=="global","EXPECTED_TARGET_INVALID")
    require(doc.get("_type")=="https://in-toto.io/Statement/v1" and doc.get("predicateType")==PREDICATE,"PREDICATE_MISMATCH")
    subjects=doc.get("subject")
    require(isinstance(subjects,list) and bool(subjects),"SUBJECT_MISSING")
    names={BASE,BASE+":"+TAG,"https://"+BASE,"https://"+BASE+":"+TAG,image,"https://"+image}
    for s in subjects:
        require(s.get("name") in names and s.get("digest",{}).get("sha256")==m.group(1),"SUBJECT_MISMATCH")
    pred=doc["predicate"]
    details=pred["runDetails"]
    require(details["builder"]["id"]==BUILDER,"BUILDER_MISMATCH")
    invocation=details["metadata"]["invocationId"]
    allowed={f"https://cloudbuild.googleapis.com/v1/projects/{project}/locations/{location}/builds/{build}" for project in ("msp-zabbix","135863453696")}
    require(invocation in allowed,"INVOCATION_MISMATCH")
    definition=pred["buildDefinition"]
    require(definition["buildType"]=="https://cloud.google.com/build/gcb-buildtypes/google-worker/v1","BUILD_TYPE_MISMATCH")
    # Inline uploaded-source path: actual config must be present. Its semantic
    # comparison and independent source object verification are separate gates.
    cfg=parse(decode(definition["externalParameters"]["buildConfig"]))
    require(isinstance(cfg,dict) and bool(cfg),"SIGNED_CONFIG_MISSING")
    return cfg

def main():
    a=argparse.ArgumentParser(description=__doc__)
    a.add_argument("--image",required=True)
    a.add_argument("--build-id",required=True)
    a.add_argument("--location",default="global")
    a.add_argument("--output",required=True,type=Path)
    args=a.parse_args()
    require(IMAGE.fullmatch(args.image) and BUILD.fullmatch(args.build_id) and args.location=="global","EXPECTED_TARGET_INVALID")
    os.umask(0o077)
    args.output.mkdir(parents=False,exist_ok=False)
    raw=command(["gcloud","artifacts","docker","images","describe",args.image,"--project=msp-zabbix","--show-provenance","--format=json","--quiet"],"PROVENANCE_READ_FAILED")
    (args.output/"provenance.raw.json").write_bytes(raw)
    d=parse(raw)
    require(d["image_summary"]["digest"]==args.image.split("@")[1],"REGISTRY_DIGEST_MISMATCH")
    # Select by envelope payload, not the adjacent unsigned representation.
    candidates=[]
    for occurrence in d["provenance_summary"]["provenance"]:
        env=occurrence["envelope"]
        if env.get("payloadType")!=TYPE: continue
        payload=decode(env["payload"])
        statement=parse(payload)
        if statement.get("predicateType")==PREDICATE:
            candidates.append((occurrence,env,payload,statement))
    require(len(candidates)==1,"V1_ENVELOPE_MISSING_OR_AMBIGUOUS")
    occ,env,payload,statement=candidates[0]
    require(occ.get("resourceUri") in (args.image,"https://"+args.image),"OCCURRENCE_IMAGE_MISMATCH")
    signatures=env["signatures"]
    require(isinstance(signatures,list) and bool(signatures),"SIGNATURE_MISSING")
    # Current Google V1 envelopes carry the ECDSA google-hosted-worker
    # signature together with a PQC signature. Verify exactly one signature
    # from the approved ECDSA trust root; do not reject independent additional
    # signature schemes or select a caller-supplied key.
    trusted=[(signature,KEY.fullmatch(signature.get("keyid",""))) for signature in signatures]
    trusted=[item for item in trusted if item[1]]
    require(len(trusted)==1,"GOOGLE_TRUSTED_SIGNATURE_MISSING_OR_AMBIGUOUS")
    sig,key=trusted[0]
    with tempfile.TemporaryDirectory(prefix="p2a-dsse-") as tmp:
        root=Path(tmp)
        pub=root/"google.pub"
        command(["gcloud","kms","keys","versions","get-public-key",key.group(1),"--location=global","--keyring=attestor","--key=google-hosted-worker","--project=verified-builder","--output-file="+str(pub),"--quiet"],"GOOGLE_PUBLIC_KEY_READ_FAILED")
        require(pub.is_file() and pub.stat().st_size>0,"PUBLIC_KEY_MISSING")
        (root/"pae").write_bytes(pae(payload))
        (root/"signature").write_bytes(decode(sig["sig"]))
        command(["openssl","dgst","-sha256","-verify",str(pub),"-signature",str(root/"signature"),str(root/"pae")],"DSSE_SIGNATURE_INVALID")
        key_der=command(["openssl","pkey","-pubin","-in",str(pub),"-outform","DER"],"PUBLIC_KEY_PARSE_FAILED")
        (args.output/"google-public-key.pem").write_bytes(pub.read_bytes())
    # Claims are evaluated only after signature verification.
    cfg=verify_claims(statement,args.image,args.build_id,args.location)
    (args.output/"verified-payload.json").write_bytes(payload)
    (args.output/"signed-build-config.json").write_text(json.dumps(cfg,indent=2,sort_keys=True)+"\n")
    report={"status":"SIGNATURE_SUBJECT_INVOCATION_PASS_ONLY","image":args.image,"buildId":args.build_id,
            "builder":BUILDER,"keyId":sig["keyid"],"publicKeyDerSha256":hashlib.sha256(key_der).hexdigest(),
            "payloadSha256":hashlib.sha256(payload).hexdigest(),"rawProvenanceSha256":hashlib.sha256(raw).hexdigest(),
            "sourceAndConfigBinding":"PENDING_SEPARATE_VERIFICATION","migrationExecutionAuthorized":False}
    (args.output/"subgate.json").write_text(json.dumps(report,indent=2)+"\n")
    print(json.dumps(report,sort_keys=True))

if __name__=="__main__":
    try: main()
    except (ValueError,KeyError,TypeError,AttributeError,OSError,subprocess.SubprocessError) as error:
        # Surface the bounded validation label/type so an operator can correct
        # an actual format mismatch without blind retries. Never print command
        # stdout/stderr, credentials, signatures, or provenance payloads.
        print(f"STOP: P2A_PROVENANCE_SUBGATE_FAILED ({type(error).__name__}: {error}); preserve private evidence; no cloud mutation or blind retry",file=sys.stderr)
        sys.exit(2)
