/**
 * Find a program that is named without a path, in the `PATH` alone.
 *
 * Windows looks in the folder the program is to run in first. For an agent that is a project whose files nobody may have
 * checked, and a `python3.exe` there would run instead of the real one. With the path from here, nothing is left to look up.
 * There is a variable that turns this off in Windows, but Node 20 does not follow it.
 *
 * @module utils/find-program
 */

import { lstatSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";

export interface FindProgramOptions {
  /** Where `PATH` and `PATHEXT` are taken from. Default: `process.env`. */
  env?: NodeJS.ProcessEnv;
  /**
   * The caller can also start a `.cmd` or `.bat` file and a script, as `cross-spawn` does. Without this only what Windows
   * starts by itself is found, and a `python3.bat` does not hide the `python3.exe` in a later folder.
   */
  scripts?: boolean;
  platform?: NodeJS.Platform;
}

/**
 * The path of a program, or `undefined` when there is none. A command with a path (`./agent`) is what it says, and other
 * systems than Windows look in the `PATH` alone anyway: then it is returned as it is.
 */
export function findProgram(command: string, { env = process.env, scripts = false, platform = process.platform }: FindProgramOptions = {}): string | undefined {
  if (platform !== "win32" || /[\\/:]/.test(command)) return command;
  const variable = (name: string) => Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1] ?? "";
  const extensions = scripts ? (variable("PATHEXT") || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [".com", ".exe"];
  const isExtended = extensions.some((extension) => command.toLowerCase().endsWith(extension.toLowerCase()));
  // Both ways to read it: at every semicolon, and with those in quotes left alone. A stray quote must not hide what follows. An
  // entry that is not absolute would be a folder of the project.
  const folders = [...variable("PATH").split(";"), ...(variable("PATH").match(/"[^"]*"/g) ?? [])].map((folder) => folder.replaceAll('"', "")).filter((folder) => isAbsolute(folder));
  const names = [...(isExtended ? [command] : []), ...extensions.map((extension) => command + extension)];
  const found = (candidates: string[]) => folders.flatMap((folder) => candidates.map((name) => join(folder, name))).find(isProgram);
  // Without an extension: a script whose first line names its interpreter. Only when there is nothing else.
  return found(names) ?? (scripts ? found([command]) : undefined);
}

/** Whether Windows could start this file. */
export function isProgram(file: string): boolean {
  try {
    return statSync(file, { throwIfNoEntry: false })?.isFile() === true;
  } catch {
    // A share that is not there now, or an app of the Microsoft Store: a link that only Windows itself can follow.
    try { return lstatSync(file).isSymbolicLink(); } catch { return false; }
  }
}
