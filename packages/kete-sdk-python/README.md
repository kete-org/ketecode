# Kete Code SDK for Python

Run [Kete Code](https://github.com/kete-org/ketecode), the AI coding agent, from Python 3.9 or later. It isn't on PyPI
yet; install it from the repository:

```sh
pip install "ketecode @ git+https://github.com/kete-org/ketecode#subdirectory=packages/kete-sdk-python"
```

It runs the `kete` on your PATH ([install](https://github.com/kete-org/kete-releases)), version 0.3.0 or later.

```python
from ketecode import run

with run("Fix the failing test", cwd="/path/to/project", permission_mode="accept-edits") as review:
    for event in review:
        if event["type"] == "text_delta":
            print(event["delta"], end="", flush=True)
    result = review.result()

print(result["status"], result["cost"])
```

- **Events** are dictionaries: the lines of `kete run --format stream-json`
  ([reference](https://github.com/kete-org/ketecode/blob/main/docs/run-output.md)). Skip the loop if you only need
  `result()`. Ignore types you don't know.
- **A failed run doesn't raise:** check `status` (`success`, `error` or `interrupted`). `KeteError` means there was no
  result at all, such as a wrong option.
- **Permissions:** nobody can answer a question during a run, so an action that would ask is refused. Choose what runs
  without asking with `permission_mode`.
- **Stopping:** leaving the `with` block or calling `cancel()` from another thread interrupts the run. For a time limit:
  `threading.Timer(600, review.cancel).start()`. On Windows the run is ended at once, without a result.
- **A project's own plugins, hooks and MCP servers** load only if you trusted the folder, or with
  `trust_project_config=True`. Don't set that for code you don't know.
