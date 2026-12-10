import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import process from "node:process";

const localPython = process.platform === "win32"
  ? "legacy\\.venv\\Scripts\\python.exe"
  : "legacy/.venv/bin/python";
const python = existsSync(localPython)
  ? localPython
  : process.platform === "win32"
    ? "python"
    : "python3";

const child = spawn(
  python,
  ["-m", "uvicorn", "services.processor.main:app", "--reload", "--host", "127.0.0.1", "--port", "8001"],
  { cwd: process.cwd(), stdio: "inherit", shell: false },
);

child.on("error", (error) => {
  console.error(`Could not start the Python processor with '${python}': ${error.message}`);
  console.error("Install its dependencies with: legacy\\.venv\\Scripts\\python.exe -m pip install -r services\\processor\\requirements.txt");
  process.exitCode = 1;
});

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
