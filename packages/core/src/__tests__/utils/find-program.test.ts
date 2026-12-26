import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { findProgram } from "../../utils/find-program.js";

const root = mkdtempSync(path.join(tmpdir(), "a2a-find-program-"));
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
const at = (file: string): string => path.join(root, file);

describe("findProgram", () => {
  it("leaves the search to systems that do not look in the current folder", () => {
    for (const platform of ["linux", "darwin"] as const) expect(findProgram("tool", { env: {}, platform })).toBe("tool");
  });

  it.runIf(process.platform === "win32")("finds a program as Windows does, but in the PATH alone", () => {
    for (const file of ["first/tool", "first/python3.bat", "second/tool.CMD", "second/tool.exe", "second/python3.exe", "second/tool3.13.exe", "second/script", "semi;colon/quoted.exe"]) {
      mkdirSync(path.dirname(at(file)), { recursive: true });
      writeFileSync(at(file), "x");
    }
    const Path = [String.raw`\\127.0.0.1\not-there$\x`, "", ".", `"${at("first")}"`, `"${at("semi;colon")}"`, at("second"), String.raw`Q:\not\there`].join(";");
    const find = (command: string, more: NodeJS.ProcessEnv = {}, scripts = false) => findProgram(command, { env: { Path, ...more }, scripts })?.toLowerCase();
    const second = (name: string) => at(`second/${name}`).toLowerCase();

    // What Windows starts by itself. pyenv puts .bat files in front, and they must not hide the real program.
    expect(find("tool")).toBe(second("tool.exe"));
    expect(find("tool.exe")).toBe(second("tool.exe"));
    expect(find("tool3.13")).toBe(second("tool3.13.exe"));
    expect(find("python3")).toBe(second("python3.exe"));
    expect(find("quoted")).toBe(at("semi;colon/quoted.exe").toLowerCase());
    expect([find("script"), find("tool.cmd"), find("missing"), findProgram("tool", { env: {} })]).toEqual([undefined, undefined, undefined, undefined]);

    // A quote without its other half, before and after the folder, and one that opens a pair around it.
    for (const stray of [`C:\\none";${at("second")}`, `"C:\\none;${at("second")}`, `C:\\none";${at("second")};"C:\\other`, `${at("second")}"`]) expect(find("python3", { Path: stray })).toBe(second("python3.exe"));

    // What cross-spawn starts.
    expect(find("python3", {}, true)).toBe(at("first/python3.bat").toLowerCase());
    expect(find("tool", { PathExt: ".CMD;.EXE" }, true)).toBe(second("tool.cmd"));
    expect(find("script", {}, true)).toBe(second("script"));

    for (const command of [".\\tool", "sub/tool", "C:tool", process.execPath]) expect(findProgram(command, { env: {} })).toBe(command);
  });
});
