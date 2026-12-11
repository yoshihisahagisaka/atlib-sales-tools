import copy
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/readiness"))
import secumie_web_public_wsc169_release as release

def revision(name="secumie-web-general-prod-old"):
    return {"metadata": {"name": name}, "spec": {"serviceAccountName": "sa",
        "containerConcurrency": 20, "timeoutSeconds": 60,
        "containers": [{"name": "app", "image": "old"},
                       {"name": "sql-proxy", "image": "proxy"}]}}

class WebOnlyRunbookTest(unittest.TestCase):
    def test_candidate_definition_changes_only_web_image_name_and_keeps_traffic(self):
        old = revision()
        service = {"apiVersion": "serving.knative.dev/v1", "kind": "Service",
                   "metadata": {"annotations": {"run.googleapis.com/ingress": "internal-and-cloud-load-balancing"}},
                   "spec": {"template": {"metadata": {"name": old["metadata"]["name"]},
                       "spec": copy.deepcopy(old["spec"])},
                       "traffic": [{"revisionName": old["metadata"]["name"], "percent": 100}]},
                   "status": {"traffic": [{"revisionName": old["metadata"]["name"],
                                             "percent": 100}]}}
        result = release.candidate_definition(service, old)
        self.assertEqual(result["spec"]["template"]["metadata"]["name"], release.CANDIDATE)
        containers = {x["name"]: x for x in result["spec"]["template"]["spec"]["containers"]}
        self.assertEqual(containers["app"]["image"], release.IMAGE)
        self.assertEqual(containers["sql-proxy"]["image"], "proxy")
        self.assertEqual(result["spec"]["traffic"], [{"revisionName": old["metadata"]["name"],
                                                        "percent": 100}])

    def test_promotion_without_separate_approval_stops_before_preflight(self):
        with patch.object(release, "collect_preflight") as preflight:
            with self.assertRaisesRegex(release.Stop, "TRAFFIC_APPROVAL_REQUIRED"):
                release.promote(None)
            preflight.assert_not_called()

    def test_rollback_rejects_wrong_or_third_revision_before_write(self):
        with self.assertRaisesRegex(release.Stop, "ROLLBACK_APPROVAL_REQUIRED"):
            release.rollback(None, release.CANDIDATE, "secumie-web-general-prod-old")
        with patch.object(release, "service", return_value={"status": {"traffic": [
                {"revisionName": "secumie-web-general-prod-third", "percent": 100}]}}), \
             patch.object(release, "gc") as gcloud:
            with self.assertRaisesRegex(release.Stop, "ROLLBACK_THIRD_REVISION_STOP"):
                release.rollback("PR169-rollback-approved", release.CANDIDATE,
                                 "secumie-web-general-prod-old")
            gcloud.assert_not_called()

if __name__ == "__main__":
    unittest.main()
