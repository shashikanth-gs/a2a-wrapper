/**
 * Start a program that is named without a path, and find it in the `PATH` alone.
 *
 * Windows looks in the current folder first, which can be a project whose files nobody has checked: a `python3.exe` there would
 * run instead of the real one. A variable turns that off. Windows reads it from the process that starts the program, not from
 * the environment given to the new one, so it is set here while `start` runs. `start` has to start the program before it
 * returns, as `spawn` and `execFile` do. The new program gets the variable too, unless `start` gives it an environment made
 * before.
 *
 * @module utils/start-from-path
 */

const VARIABLE = "NoDefaultCurrentDirectoryInExePath";

export function startFromPath<T>(start: () => T): T {
  if (process.platform !== "win32") return start();
  const before = process.env[VARIABLE];
  process.env[VARIABLE] = "1";
  try {
    return start();
  } finally {
    if (before === undefined) delete process.env[VARIABLE];
    else process.env[VARIABLE] = before;
  }
}
