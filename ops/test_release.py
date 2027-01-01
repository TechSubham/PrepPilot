import unittest
from unittest.mock import call, patch

import release


class RollbackTests(unittest.TestCase):
    @patch("release.wait_live")
    @patch("release.verify", side_effect=[None, RuntimeError("bad release"), None])
    @patch("release.current", side_effect=["before", "bad"])
    @patch("release.render", side_effect=[{"id": "bad"}, {"id": "restored"}])
    def test_restores_last_live(self, render, current, verify, wait):
        with self.assertRaisesRegex(RuntimeError, "bad release"):
            release.release("https://api.example.org", ["srv-api"], "sha")
        self.assertEqual(render.call_args_list[-1], call("srv-api", "rollback", {"deployId":"before"}))
        wait.assert_called_with("srv-api", "restored")
        self.assertEqual(verify.call_count, 3)

    @patch("release.wait_live")
    @patch("release.verify", side_effect=[None, RuntimeError(), None])
    @patch("release.current", side_effect=["old", "somebody-else"])
    @patch("release.render", return_value={"id": "ours"})
    def test_never_reverts_another_release(self, render, current, verify, wait):
        with self.assertRaises(RuntimeError):
            release.release("https://api.example.org", ["srv-api"], "sha")
        render.assert_called_once()

    @patch("release.wait_live")
    @patch("release.verify")
    @patch("release.current", side_effect=["api-old", "worker-old"])
    @patch("release.render", side_effect=[{"id": "api-new"}, {"id": "worker-new"}])
    def test_deploys_exact_commit_in_order(self, render, current, verify, wait):
        release.release("https://api.example.org", ["srv-api", "srv-worker"], "sha")
        self.assertEqual(render.call_args_list, [
            call("srv-api", "deploys", {"commitId": "sha"}),
            call("srv-worker", "deploys", {"commitId": "sha"}),
        ])
        self.assertEqual(wait.call_args_list, [
            call("srv-api", "api-new"), call("srv-worker", "worker-new"),
        ])
        self.assertEqual(verify.call_count, 3)

    @patch("release.current", return_value=None)
    @patch("release.render")
    def test_no_deploy_without_a_baseline(self, render, current):
        with self.assertRaisesRegex(RuntimeError, "baseline"):
            release.release("https://api.example.org", ["srv-api"], "sha")
        render.assert_not_called()
