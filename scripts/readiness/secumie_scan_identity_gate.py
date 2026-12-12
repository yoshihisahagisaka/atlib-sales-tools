#!/usr/bin/env python3
"""Fail-closed identity gate for SECU:MIE On-Demand Scan evidence.

Production callers do not supply completion booleans or an operator-authored
execution record. This module executes the unbounded gcloud read itself and
derives completion from the subprocess exit status and parsed response. A
zero-occurrence result is accepted only when the same process invoked the scan
for the exact immutable image and then read that returned Scan ID.
"""
import argparse
import collections
import json
import re
import os
import subprocess
import sys
from dataclasses import dataclass

PROJECT = "msp-zabbix"
LOCATION = "asia"
IMAGE_RE = re.compile(r"[a-z0-9.-]+/[a-z0-9._/-]+@sha256:[a-f0-9]{64}")
SCAN_RE = re.compile(r"projects/msp-zabbix/locations/asia/scans/[0-9a-f-]{36}")
KNOWN_TYPES = {"OS", "NPM", "MAVEN", "GO", "PYPI", "PYTHON", "RUBYGEMS", "RUST", "CARGO", "COMPOSER", "NUGET"}

class IdentityStop(Exception):
    pass

@dataclass(frozen=True)
class TrustedRead:
    scan_id: str
    rows: list
    command: tuple
    scan_invoked_image: str | None = None
    scan_operation: str | None = None

def require(ok, label):
    if not ok:
        raise IdentityStop(label)

def _run(command, label, runner=subprocess.run):
    try:
        completed = runner(command, capture_output=True, text=True, timeout=600)
    except (OSError, subprocess.TimeoutExpired):
        raise IdentityStop(label + "_EXECUTION_FAILED") from None
    require(completed.returncode == 0, label + "_FAILED")
    return completed.stdout

def _list_command(scan_id):
    # No --limit/--filter/--flatten: gcloud follows all API pages.
    return (
        "gcloud.cmd" if os.name == "nt" else "gcloud", "artifacts", "docker", "images", "list-vulnerabilities",
        scan_id, "--format=json", "--project=" + PROJECT, "--quiet",
    )

def read_existing_scan(scan_id, runner=subprocess.run):
    require(SCAN_RE.fullmatch(scan_id) is not None, "SCAN_ID_INVALID")
    command = _list_command(scan_id)
    raw = _run(list(command), "SCAN_READ", runner)
    try:
        rows = json.loads(raw)
    except (ValueError, TypeError):
        raise IdentityStop("SCAN_READ_JSON_INVALID") from None
    require(isinstance(rows, list), "SCAN_RESULT_NOT_LIST")
    return TrustedRead(scan_id=scan_id, rows=rows, command=command)

def scan_image_and_read(expected_image, runner=subprocess.run):
    require(IMAGE_RE.fullmatch(expected_image) is not None, "EXPECTED_IMAGE_INVALID")
    command = [
        "gcloud.cmd" if os.name == "nt" else "gcloud", "artifacts", "docker", "images", "scan", expected_image,
        "--remote", "--location=" + LOCATION,
        "--format=json", "--project=" + PROJECT, "--quiet",
    ]
    raw = _run(command, "SCAN_INVOKE", runner)
    try:
        operation = json.loads(raw)
    except (ValueError, TypeError):
        raise IdentityStop("SCAN_INVOKE_JSON_INVALID") from None
    require(isinstance(operation, dict) and operation.get("done") is True,
            "SCAN_OPERATION_NOT_COMPLETE")
    metadata = operation.get("metadata")
    response = operation.get("response")
    require(isinstance(metadata, dict) and metadata.get("resourceUri") == expected_image,
            "SCAN_OPERATION_RESOURCE_MISMATCH")
    require(isinstance(response, dict), "SCAN_OPERATION_RESPONSE_MISSING")
    scan_id = response.get("scan", "")
    require(SCAN_RE.fullmatch(scan_id) is not None, "SCAN_ID_INVALID")
    operation_name = operation.get("name")
    require(isinstance(operation_name, str) and operation_name.startswith(
        "projects/msp-zabbix/locations/asia/operations/"), "SCAN_OPERATION_ID_INVALID")
    read = read_existing_scan(scan_id, runner)
    return TrustedRead(scan_id=read.scan_id, rows=read.rows,
                       command=read.command, scan_invoked_image=expected_image,
                       scan_operation=operation_name)

def validate_scan_identity(*, expected_image, read):
    require(IMAGE_RE.fullmatch(expected_image) is not None, "EXPECTED_IMAGE_INVALID")
    require(isinstance(read, TrustedRead), "SCAN_TRUSTED_READ_REQUIRED")
    require(SCAN_RE.fullmatch(read.scan_id) is not None, "SCAN_ID_INVALID")
    require(read.command == _list_command(read.scan_id), "SCAN_READ_COMMAND_NOT_COMPLETE_OR_UNBOUNDED")
    require(isinstance(read.rows, list), "SCAN_RESULT_NOT_LIST")
    if read.scan_invoked_image is not None:
        require(read.scan_invoked_image == expected_image, "SCAN_INVOKED_IMAGE_MISMATCH")

    resources = set()
    package_types = collections.Counter()
    severity = collections.Counter()
    for row in read.rows:
        require(isinstance(row, dict), "SCAN_ROW_INVALID")
        resource = row.get("resourceUri")
        require(isinstance(resource, str), "SCAN_RESOURCE_URI_MISSING")
        resources.add(resource)
        vulnerability = row.get("vulnerability")
        require(isinstance(vulnerability, dict), "SCAN_VULNERABILITY_MISSING")
        issues = vulnerability.get("packageIssue")
        require(isinstance(issues, list) and issues, "SCAN_PACKAGE_ISSUE_MISSING")
        severity[vulnerability.get("effectiveSeverity") or "UNKNOWN"] += 1
        for issue in issues:
            package_type = issue.get("packageType")
            require(package_type in KNOWN_TYPES, "SCAN_PACKAGE_TYPE_UNKNOWN")
            package_types[package_type] += 1

    if resources:
        require(resources == {expected_image}, "SCAN_RESOURCE_URI_MISMATCH_OR_MIXED")
    else:
        require(read.scan_invoked_image == expected_image,
                "SCAN_ZERO_RESULT_REQUIRES_TRUSTED_INVOCATION")

    return {
        "expectedImage": expected_image,
        "scanId": read.scan_id,
        "occurrences": len(read.rows),
        "resourceUris": sorted(resources),
        "packageTypes": dict(sorted(package_types.items())),
        "severity": dict(sorted(severity.items())),
        "readCommand": list(read.command),
        "scanInvokedImage": read.scan_invoked_image,
        "scanOperation": read.scan_operation,
        "commandCompleted": True,
        "allPagesComplete": True,
    }

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--expected-image", required=True)
    parser.add_argument("--scan-id", required=True)
    args = parser.parse_args()
    read = read_existing_scan(args.scan_id)
    result = validate_scan_identity(expected_image=args.expected_image, read=read)
    print("SCAN_IDENTITY_GATE=PASS")
    print(json.dumps(result, sort_keys=True))

if __name__ == "__main__":
    try:
        main()
    except (IdentityStop, OSError, ValueError, TypeError) as exc:
        print("SCAN_IDENTITY_GATE=NO_GO: " + str(exc), file=sys.stderr)
        sys.exit(2)
