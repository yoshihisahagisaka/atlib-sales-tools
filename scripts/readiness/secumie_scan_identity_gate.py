#!/usr/bin/env python3
"""Fail-closed identity gate for SECU:MIE On-Demand Scan evidence.

The vulnerability count is evaluated only after the expected immutable image,
the invoked image, the Scan ID, every occurrence resourceUri, package types,
and complete-result marker have been checked.
"""
import argparse
import collections
import json
import re
import sys

IMAGE_RE = re.compile(r"[a-z0-9.-]+/[a-z0-9._/-]+@sha256:[a-f0-9]{64}")
SCAN_RE = re.compile(r"projects/msp-zabbix/locations/asia/scans/[0-9a-f-]{36}")
KNOWN_TYPES = {"OS", "NPM", "MAVEN", "GO", "PYPI", "RUBYGEMS", "CARGO", "COMPOSER", "NUGET"}

class IdentityStop(Exception):
    pass

def require(ok, label):
    if not ok:
        raise IdentityStop(label)

def validate_scan_identity(*, expected_image, invoked_image, scan_id, rows,
                           command_completed=False, all_pages_complete=False):
    require(IMAGE_RE.fullmatch(expected_image) is not None, "EXPECTED_IMAGE_INVALID")
    require(IMAGE_RE.fullmatch(invoked_image) is not None, "INVOKED_IMAGE_INVALID")
    require(expected_image == invoked_image, "SCAN_INVOKED_IMAGE_MISMATCH")
    require(SCAN_RE.fullmatch(scan_id) is not None, "SCAN_ID_INVALID")
    require(command_completed, "SCAN_COMMAND_NOT_COMPLETE")
    require(all_pages_complete, "SCAN_PAGINATION_NOT_COMPLETE")
    require(isinstance(rows, list), "SCAN_RESULT_NOT_LIST")

    resources = set()
    package_types = collections.Counter()
    severity = collections.Counter()
    for row in rows:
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

    # Empty results are accepted only as an identity result, never as proof that
    # no scan ran: exact invocation, returned Scan ID, command completion and
    # complete pagination were already mandatory above.
    if resources:
        require(resources == {expected_image}, "SCAN_RESOURCE_URI_MISMATCH_OR_MIXED")

    return {
        "expectedImage": expected_image,
        "invokedImage": invoked_image,
        "scanId": scan_id,
        "occurrences": len(rows),
        "resourceUris": sorted(resources),
        "packageTypes": dict(sorted(package_types.items())),
        "severity": dict(sorted(severity.items())),
        "commandCompleted": True,
        "allPagesComplete": True,
    }

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--expected-image", required=True)
    parser.add_argument("--invoked-image", required=True)
    parser.add_argument("--scan-id", required=True)
    parser.add_argument("--results-json", required=True)
    parser.add_argument("--execution-record-json", required=True,
                        help="Trusted record from the scan invocation wrapper")
    args = parser.parse_args()
    rows = json.load(open(args.results_json, encoding="utf-8"))
    record = json.load(open(args.execution_record_json, encoding="utf-8"))
    require(record == {
        "schemaVersion": 1,
        "expectedImage": args.expected_image,
        "invokedImage": args.invoked_image,
        "scanId": args.scan_id,
        "commandCompleted": True,
        "allPagesComplete": True,
    }, "SCAN_EXECUTION_RECORD_MISMATCH")
    result = validate_scan_identity(
        expected_image=args.expected_image,
        invoked_image=args.invoked_image,
        scan_id=args.scan_id,
        rows=rows,
        command_completed=record["commandCompleted"],
        all_pages_complete=record["allPagesComplete"],
    )
    print("SCAN_IDENTITY_GATE=PASS")
    print(json.dumps(result, sort_keys=True))

if __name__ == "__main__":
    try:
        main()
    except (IdentityStop, OSError, ValueError, TypeError) as exc:
        print("SCAN_IDENTITY_GATE=NO_GO: " + str(exc), file=sys.stderr)
        sys.exit(2)
