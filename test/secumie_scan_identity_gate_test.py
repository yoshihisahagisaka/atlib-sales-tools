import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/readiness"))
from secumie_scan_identity_gate import (IdentityStop, TrustedRead,
    read_existing_scan, scan_image_and_read, validate_scan_identity)

PUBLIC = "asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/secumie-general@sha256:" + "e" * 64
STAFF = "asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:" + "7" * 64
SCAN = "projects/msp-zabbix/locations/asia/scans/3c03d9d1-1dac-4f5e-832f-a43bf7d81ab9"

def row(resource, package_type="OS"):
    return {"resourceUri": resource, "vulnerability": {
        "effectiveSeverity": "LOW", "packageIssue": [{"packageType": package_type}]}}

def command(scan=SCAN):
    return ("gcloud", "artifacts", "docker", "images", "list-vulnerabilities",
            scan, "--format=json", "--project=msp-zabbix", "--quiet")

def trusted(rows, invoked=None):
    return TrustedRead(SCAN, rows, command(), invoked)

class TestScanIdentityGate(unittest.TestCase):
    def test_exact_staff_scan_passes(self):
        result = validate_scan_identity(expected_image=STAFF,
                                        read=trusted([row(STAFF), row(STAFF, "NPM")]))
        self.assertEqual(result["resourceUris"], [STAFF])
        self.assertEqual(result["packageTypes"], {"NPM": 1, "OS": 1})

    def test_pr169_public_scan_rejected_as_staff(self):
        with self.assertRaisesRegex(IdentityStop, "SCAN_RESOURCE_URI_MISMATCH_OR_MIXED"):
            validate_scan_identity(expected_image=STAFF, read=trusted([row(PUBLIC)] * 26))

    def test_mixed_resources_rejected(self):
        with self.assertRaisesRegex(IdentityStop, "SCAN_RESOURCE_URI_MISMATCH_OR_MIXED"):
            validate_scan_identity(expected_image=STAFF, read=trusted([row(STAFF), row(PUBLIC)]))

    def test_wrong_invoked_image_rejected_before_counts(self):
        with self.assertRaisesRegex(IdentityStop, "SCAN_INVOKED_IMAGE_MISMATCH"):
            validate_scan_identity(expected_image=STAFF, read=trusted([row(PUBLIC)], PUBLIC))

    def test_existing_zero_cannot_be_established_by_fixed_true_or_json(self):
        with self.assertRaisesRegex(IdentityStop, "SCAN_ZERO_RESULT_REQUIRES_TRUSTED_INVOCATION"):
            validate_scan_identity(expected_image=STAFF, read=trusted([]))
        with self.assertRaisesRegex(IdentityStop, "SCAN_TRUSTED_READ_REQUIRED"):
            validate_scan_identity(expected_image=STAFF, read={
                "commandCompleted": True, "allPagesComplete": True})

    def test_in_process_scan_binds_zero_result_to_exact_image(self):
        operation = {"done": True,
                     "name": "projects/msp-zabbix/locations/asia/operations/" + "a" * 36,
                     "metadata": {"resourceUri": STAFF},
                     "response": {"scan": SCAN}}
        outputs = [json.dumps(operation), "[]"]
        calls = []
        def runner(argv, **_kwargs):
            calls.append(argv)
            return SimpleNamespace(returncode=0, stdout=outputs.pop(0))
        read = scan_image_and_read(STAFF, runner)
        result = validate_scan_identity(expected_image=STAFF, read=read)
        self.assertEqual(result["occurrences"], 0)
        self.assertEqual(result["scanInvokedImage"], STAFF)
        self.assertEqual(result["scanOperation"], operation["name"])
        self.assertNotIn("--limit", calls[1])

    def test_scan_operation_resource_mismatch_is_rejected(self):
        operation = {"done": True,
                     "name": "projects/msp-zabbix/locations/asia/operations/" + "a" * 36,
                     "metadata": {"resourceUri": PUBLIC},
                     "response": {"scan": SCAN}}
        def runner(_argv, **_kwargs):
            return SimpleNamespace(returncode=0, stdout=json.dumps(operation))
        with self.assertRaisesRegex(IdentityStop, "SCAN_OPERATION_RESOURCE_MISMATCH"):
            scan_image_and_read(STAFF, runner)

    def test_read_completion_comes_from_subprocess_and_unbounded_command(self):
        calls = []
        def runner(argv, **_kwargs):
            calls.append(argv)
            return SimpleNamespace(returncode=0, stdout=json.dumps([row(STAFF)]))
        read = read_existing_scan(SCAN, runner)
        validate_scan_identity(expected_image=STAFF, read=read)
        self.assertNotIn("--limit", calls[0])
        self.assertNotIn("--filter", calls[0])

    def test_failed_gcloud_read_is_not_completion_evidence(self):
        def runner(_argv, **_kwargs):
            return SimpleNamespace(returncode=1, stdout="")
        with self.assertRaisesRegex(IdentityStop, "SCAN_READ_FAILED"):
            read_existing_scan(SCAN, runner)

if __name__ == "__main__":
    unittest.main()
