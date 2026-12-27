import os
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from ketecode import KeteError, run  # noqa: E402

# The stand-in for `kete`, shared with the TypeScript SDK. It needs Node on the PATH.
FAKE = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../kete-sdk/test/fake-kete.mjs"))


@unittest.skipIf(sys.platform == "win32", "the stand-in is a script with a shebang")
class RunTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = os.path.realpath(folder.name)

    def test_passes_options_as_arguments_and_the_prompt_through_stdin_only(self):
        prompt = 'secret "quotes" $(whoami)\n' + "é" * 300_000
        with run(
            prompt,
            executable=FAKE,
            cwd=self.root,
            title="--not-a-flag",
            permission_mode="accept-edits",
            files=["one", "two"],
            trust_project_config=True,
            env={"EXTRA": "yes"},
        ) as started:
            given, result = list(started)
        self.assertEqual((given["prompt"], given["cwd"], given["extra"]), (prompt, self.root, "yes"))
        self.assertEqual(
            given["args"],
            [
                "run",
                "--format=stream-json",
                "--title=--not-a-flag",
                "--permission-mode=accept-edits",
                "--file=one",
                "--file=two",
                "--trust-project-config",
            ],
        )
        self.assertEqual(result["type"], "result")

    def test_a_failed_run_has_a_result_and_does_not_raise(self):
        with run("fail", executable=FAKE) as started:
            self.assertEqual((started.result()["status"], started.result()["exitCode"]), ("error", 1))

    def test_without_a_result_line_it_raises_what_kete_printed(self):
        with run("usage", executable=FAKE) as started, self.assertRaises(KeteError) as raised:
            started.result()
        self.assertEqual((str(raised.exception), raised.exception.exit_code), ("Unknown agent: nope", 2))
        with self.assertRaisesRegex(KeteError, "Couldn't start"):
            run("hi", executable=os.path.join(self.root, "missing"))

    def test_leaving_the_block_interrupts_the_run_and_waits_for_it_to_end(self):
        log = os.path.join(self.root, "left")
        with run("wait", executable=FAKE, env={"LOG": log}) as started:
            for event in started:
                if event["type"] == "text_delta":
                    break
        with open(log) as file:
            self.assertEqual(file.read(), "interrupted")

    def test_cancel_from_another_thread_still_gives_a_result(self):
        with run("wait", executable=FAKE, env={"LOG": os.path.join(self.root, "cancelled")}) as started:
            for event in started:
                if event["type"] == "text_delta":
                    threading.Thread(target=started.cancel).start()
                    break
            self.assertEqual(started.result()["status"], "interrupted")


if __name__ == "__main__":
    unittest.main()
