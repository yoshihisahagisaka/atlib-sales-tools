import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/readiness"))
from secumie_scan_identity_gate import IdentityStop, validate_scan_identity

PUBLIC = "asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/secumie-general@sha256:" + "e" * 64
STAFF = "asia-northeast1-docker.pkg.dev/msp-zabbix/cloud-run-source-deploy/sales-tools@sha256:" + "7" * 64
SCAN = "projects/msp-zabbix/locations/asia/scans/3c03d9d1-1dac-4f5e-832f-a43bf7d81ab9"

def row(resource, package_type="OS"):
    return {
        "resourceUri": resource,
        "vulnerability": {
            "effectiveSeverity": "LOW",
            "packageIssue": [{"packageType": package_type}],
        },
    }

class TestScanIdentityGate(unittest.TestCase):
    def test_exact_staff_scan_passes(self):
        result = validate_scan_identity(
            expected_image=STAFF, invoked_image=STAFF, scan_id=SCAN,
            rows=[row(STAFF), row(STAFF, "NPM")], command_completed=True,
            all_pages_complete=True)
        self.assertEqual(result["resourceUris"], [STAFF])
        self.assertEqual(result["packageTypes"], {"NPM": 1, "OS": 1})

    def test_pr169_public_scan_rejected_as_staff(self):
        with self.assertRaisesRegex(IdentityStop, "SCAN_RESOURCE_URI_MISMATCH_OR_MIXED"):
            validate_scan_identity(
                expected_image=STAFF, invoked_image=STAFF, scan_id=SCAN,
                rows=[row(PUBLIC)] * 26, command_completed=True,
                all_pages_complete=True)

    def test_mixed_resources_rejected(self):
        with self.assertRaisesRegex(IdentityStop, "SCAN_RESOURCE_URI_MISMATCH_OR_MIXED"):
            validate_scan_identity(
                expected_image=STAFF, invoked_image=STAFF, scan_id=SCAN,
                rows=[row(STAFF), row(PUBLIC)], command_completed=True,
                all_pages_complete=True)

    def test_wrong_invoked_image_rejected_before_counts(self):
        with self.assertRaisesRegex(IdentityStop, "SCAN_INVOKED_IMAGE_MISMATCH"):
            validate_scan_identity(
                expected_image=STAFF, invoked_image=PUBLIC, scan_id=SCAN,
                rows=[row(PUBLIC)], command_completed=True,
                all_pages_complete=True)

    def test_zero_requires_completed_execution_and_pagination(self):
        result = validate_scan_identity(
            expected_image=STAFF, invoked_image=STAFF, scan_id=SCAN, rows=[],
            command_completed=True, all_pages_complete=True)
        self.assertEqual(result["occurrences"], 0)
        with self.assertRaisesRegex(IdentityStop, "SCAN_COMMAND_NOT_COMPLETE"):
            validate_scan_identity(
                expected_image=STAFF, invoked_image=STAFF, scan_id=SCAN, rows=[],
                command_completed=False, all_pages_complete=True)
        with self.assertRaisesRegex(IdentityStop, "SCAN_PAGINATION_NOT_COMPLETE"):
            validate_scan_identity(
                expected_image=STAFF, invoked_image=STAFF, scan_id=SCAN, rows=[],
                command_completed=True, all_pages_complete=False)

if __name__ == "__main__":
    unittest.main()
