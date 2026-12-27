"""Run Kete Code from Python: `kete run --format stream-json` (docs/run-output.md) as an iterator."""

from __future__ import annotations

import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
from typing import Any, Dict, Iterator, List, Mapping, Optional, Sequence

__all__ = ["KeteError", "Run", "run"]

# One line of the output. New types and fields can be added: ignore the ones you don't know.
Event = Dict[str, Any]

# How long an interrupted run gets to cancel its session before it is killed.
_GRACE_SECONDS = 10


class KeteError(Exception):
    """`kete` ended without a result: a wrong option, a missing binary, or a killed process."""

    def __init__(self, message: str, exit_code: Optional[int] = None) -> None:
        super().__init__(message)
        self.exit_code = exit_code


class Run:
    """A started run. Iterate it for events, or ask for its `result()`. Leaving a `with` block stops it."""

    def __init__(self, command: List[str], prompt: str, cwd: Optional[str], env: Dict[str, str]) -> None:
        self._result: Optional[Event] = None
        # A file, not a pipe: nothing has to read it while the run goes on.
        self._stderr = tempfile.TemporaryFile()
        try:
            self._process = subprocess.Popen(
                command, cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self._stderr
            )
        except OSError as error:
            self._stderr.close()
            raise KeteError(f"Couldn't start {command[0]}: {error}") from error
        # The prompt goes through stdin: a command line is visible to other users and limited in length.
        threading.Thread(target=self._send, args=(prompt.encode(),), daemon=True).start()
        self._events = self._read()

    def _send(self, prompt: bytes) -> None:
        assert self._process.stdin is not None
        try:
            with self._process.stdin as stdin:
                stdin.write(prompt)
        except OSError:
            pass  # The run ended before it read the prompt, and reports why itself.

    def _read(self) -> Iterator[Event]:
        assert self._process.stdout is not None
        for line in self._process.stdout:
            try:
                event = json.loads(line)
            except ValueError:
                continue  # Not an event, such as a line that names the worktree.
            if event.get("type") == "result":
                self._result = event
            yield event
        code = self._process.wait()
        if self._result is None:
            self._stderr.seek(0)
            message = self._stderr.read()[-8192:].decode(errors="replace").strip()
            raise KeteError(message or f"kete ended without a result (exit code {code})", code)

    def __iter__(self) -> Iterator[Event]:
        return self._events

    def result(self) -> Event:
        """Run to the end and give the outcome. Check `status`: a failed run doesn't raise."""
        for _ in self._events:
            pass
        if self._result is None:
            raise KeteError("The run was stopped before it had a result", self._process.poll())
        return self._result

    def cancel(self) -> None:
        """Interrupt the run, from any thread. Its events end with a `result` whose status is `interrupted`."""
        if self._process.poll() is None:
            self._process.terminate() if sys.platform == "win32" else self._process.send_signal(signal.SIGINT)

    def close(self) -> None:
        """Stop the run if it is still going, and wait for it to end."""
        self.cancel()
        # The pipe must keep moving, or a run that is still printing can't end.
        killer = threading.Timer(_GRACE_SECONDS, self._process.kill)
        killer.start()
        try:
            assert self._process.stdout is not None
            try:
                while self._process.stdout.read(65536):
                    pass
            except ValueError:
                pass  # Already closed.
            self._process.wait()
        finally:
            killer.cancel()
        self._process.stdout.close()
        self._stderr.close()

    def __enter__(self) -> Run:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()


def _find() -> str:
    # On Windows only the .exe: arguments given to npm's kete.cmd would be read by cmd.exe.
    found = shutil.which("kete.exe" if sys.platform == "win32" else "kete")
    if found is None:
        raise KeteError("Can't find kete on the PATH. Install it from https://github.com/kete-org/kete-releases, or pass executable=")
    return found


def run(
    prompt: str,
    *,
    cwd: Optional[str] = None,
    model: Optional[str] = None,
    agent: Optional[str] = None,
    session: Optional[str] = None,
    continue_last: bool = False,
    title: Optional[str] = None,
    permission_mode: Optional[str] = None,
    files: Sequence[str] = (),
    add_dirs: Sequence[str] = (),
    trust_project_config: bool = False,
    thinking: bool = False,
    env: Optional[Mapping[str, str]] = None,
    executable: Optional[str] = None,
) -> Run:
    """Start Kete Code on `prompt`.

    cwd: the project folder (default: the current one). model: `provider/model`, optionally with `#variant`.
    session: continue this session, or create it with this ID. continue_last: continue the folder's last session.
    permission_mode: `default`, `accept-edits`, `auto`, `ask` or `plan`: what runs without asking. Nobody can answer a
    question in a run, so whatever would ask is refused. trust_project_config: load the folder's own plugins, hooks and
    MCP servers without asking; only for folders you trust. env: added to this process's environment.
    """
    # `--name=value`, so a value that starts with a dash stays a value.
    values = [
        ("model", model),
        ("agent", agent),
        ("session", session),
        ("title", title),
        ("permission-mode", permission_mode),
        *(("file", file) for file in files),
        *(("add-dir", directory) for directory in add_dirs),
    ]
    switches = [("continue", continue_last), ("trust-project-config", trust_project_config), ("thinking", thinking)]
    command = [
        executable or _find(),
        "run",
        "--format=stream-json",
        *(f"--{name}={value}" for name, value in values if value is not None),
        *(f"--{name}" for name, on in switches if on),
    ]
    return Run(command, prompt, cwd, {**os.environ, **(env or {})})
