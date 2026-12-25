import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchSkills, prepareWorkspace } from "../../workspace/index.js";
import { accessEnv, assertRef, parseRepository } from "../../workspace/git.js";
import { git, repository, skillMd, tempDir } from "./helpers.js";

const prepare = async (stateDir: string, ...skills: unknown[]) => (await prepareWorkspace({ configDir: stateDir, stateDir, workspace: { skills: skills as never } }))!.skills;
const commitOf = (skill: { source: unknown }) => (skill.source as { commit: string }).commit;

afterEach(() => vi.restoreAllMocks());

// Git starts many processes, which is slow on Windows.
vi.setConfig({ testTimeout: 60_000 });

describe("skills from a Git repository", () => {
  it("uses a commit, a tag, a branch, or the default branch when nothing is given", async () => {
    const repo = repository({ "skills/a/SKILL.md": skillMd("a", "one") });
    const one = repo.head();
    git(repo.dir, "tag", "v1");
    git(repo.dir, "tag", "-a", "v1-annotated", "-m", "x");
    git(repo.dir, "checkout", "--quiet", "-b", "dev");
    const two = repo.commit({ "skills/a/SKILL.md": skillMd("a", "two") });
    git(repo.dir, "checkout", "--quiet", "trunk");
    const three = repo.commit({ "skills/a/SKILL.md": skillMd("a", "three") });
    const state = tempDir("state");
    for (const [ref, commit, description] of [[one, one, "one"], ["v1", one, "one"], ["v1-annotated", one, "one"], ["dev", two, "two"], ["trunk", three, "three"], [undefined, three, "three"]] as const) {
      const [skill] = await prepare(state, { git: repo.url, path: "skills/a", ...(ref ? { ref } : {}) });
      expect([ref, skill.description, commitOf(skill)]).toEqual([ref, description, commit]);
    }
  });

  it("follows a branch at the next start, and a commit stays", async () => {
    const repo = repository({ "SKILL.md": skillMd("a", "old") });
    const old = repo.head();
    const state = tempDir("state");
    const before = await prepare(state, { git: repo.url });
    repo.commit({ "SKILL.md": skillMd("a", "new") });
    expect((await prepare(state, { git: repo.url }))[0].description).toBe("new");
    expect((await prepare(state, { git: repo.url, ref: old }))[0]).toEqual({ ...before[0], source: { ...before[0].source, ref: old } });
  });

  it("starts without a network from what it has, and says so", async () => {
    const repo = repository({ "SKILL.md": skillMd("a") });
    const commit = repo.head();
    const state = tempDir("state");
    await prepare(state, { git: repo.url });
    await prepare(state, { git: repo.url, ref: commit });
    renameSync(repo.dir, `${repo.dir}-away`);
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(commitOf((await prepare(state, { git: repo.url }))[0])).toBe(commit);
    const said = () => [...warn.mock.calls, ...out.mock.calls].flat().join("\n");
    expect(said()).toMatch(/could not fetch the default branch .* using the copy from an earlier start/);
    warn.mockClear(); out.mockClear();
    // A commit cannot have changed: no attempt, no warning.
    expect(commitOf((await prepare(state, { git: repo.url, ref: commit }))[0])).toBe(commit);
    expect(said()).toBe("");
    // Never fetched: nothing to fall back to.
    await expect(prepare(state, { git: repo.url, ref: "v2" })).rejects.toThrow(/could not fetch "v2" of file:/);
    renameSync(`${repo.dir}-away`, repo.dir);
  });

  it("does not fall back when the repository says the ref is gone", async () => {
    const repo = repository({ "SKILL.md": skillMd("a") });
    git(repo.dir, "branch", "gone");
    const state = tempDir("state");
    await prepare(state, { git: repo.url, ref: "gone" });
    git(repo.dir, "branch", "-D", "gone");
    await expect(prepare(state, { git: repo.url, ref: "gone" })).rejects.toThrow(/"gone" of .* does not exist/);
    await expect(prepare(state, { git: repo.url, ref: repo.head().slice(0, 10) })).rejects.toThrow(/given in full \(40 characters\)/);
  });

  it("two starts at the same time get the same skill", async () => {
    const repo = repository({ "SKILL.md": skillMd("a") });
    const state = tempDir("state");
    const all = await Promise.all(Array.from({ length: 6 }, () => prepare(state, { git: repo.url })));
    expect(new Set(all.map(([skill]) => skill.dir)).size).toBe(1);
  });

  it("can be fetched ahead of time", async () => {
    const repo = repository({ "SKILL.md": skillMd("a") });
    const state = tempDir("state");
    const report = await fetchSkills({ configDir: state, stateDir: state, workspace: { directory: "not-mounted-yet", skills: [{ git: repo.url }] } });
    expect(report).toContain(`a  ${repo.url} at ${repo.head()}`);
    await expect(fetchSkills({ configDir: state, stateDir: state })).resolves.toMatch(/nothing to fetch/);
  });
});

describe("what is passed to git", () => {
  it.each(["https://github.com/a/b", "https://user:token@host/a/b.git", "ssh://git@host/a", "git@github.com:a/b.git", "file:///srv/a"])("accepts %s", (url) => {
    expect(() => parseRepository(url)).not.toThrow();
  });
  it.each(["ext::sh -c id", "--upload-pack=x", "http://host/a", "a/b", "../x", "C:\\x", "https://host/a b", "git@host:-x y"])("refuses the address %s", (url) => {
    expect(() => parseRepository(url)).toThrow(/not a repository URL/);
  });
  it.each(["main", "v1.2.0", "feature/x-1", "0123456789abcdef0123456789abcdef01234567"])("accepts the ref %s", (ref) => {
    expect(() => assertRef(ref)).not.toThrow();
  });
  it.each(["--upload-pack=x", "+main", "main:refs/heads/x", "a b", "a..b", "HEAD^", "x@{1}", ""])("refuses the ref %j", (ref) => {
    expect(() => assertRef(ref)).toThrow(/not a commit, tag or branch/);
  });

  it.each([
    ["https://me:t0ken@host/a", "https://host/a", "me:t0ken"],
    ["https://t0ken@host/a.git", "https://host/a.git", "t0ken:"],
    ["https://me:p%40ss%2Fword@host/a", "https://host/a", "me:p@ss/word"],
  ])("takes the credentials out of %s", (address, url, credentials) => {
    const repository = parseRepository(address);
    expect(repository.url).toBe(url);
    expect(Buffer.from(repository.authorization!.replace("Basic ", ""), "base64").toString()).toBe(credentials);
  });

  it("never shows a password or token, also when the address is wrong", async () => {
    const state = tempDir("state");
    const problem = (address: string) => prepare(state, { git: address }).then(() => "", (e: Error) => e.message);
    expect(await problem("https://me:s3cret@127.0.0.1:1/a/b")).toMatch(/could not fetch the default branch of https:\/\/127\.0\.0\.1:1\/a\/b/);
    for (const address of ["https://me:s3cret@127.0.0.1:1/a/b", "https://s3cret@127.0.0.1:1/a/b", "x-access-token:s3cret@github.com/a/b", "https://me:s3cret/x@host/a", "ssh://me:s3cret@host/a", "http://me:s3cret@host/a"]) {
      expect(await problem(address)).not.toMatch(/s3cret|^$/);
    }
  });

  it("gives git the token in the environment, where other users cannot read it", async () => {
    const env = await accessEnv(parseRepository("https://me:s3cret@host:8443/a"), tempDir());
    const n = Number(env["GIT_CONFIG_COUNT"]) - 1;
    expect(env[`GIT_CONFIG_KEY_${n}`]).toBe("http.https://host:8443/.extraHeader");
    expect(env[`GIT_CONFIG_VALUE_${n}`]).toBe(`Authorization: Basic ${Buffer.from("me:s3cret").toString("base64")}`);
    expect(await accessEnv(parseRepository("https://host/a"), tempDir())).not.toHaveProperty("GIT_CONFIG_COUNT");
  });
});

describe("a cache that is not as it was left", () => {
  it("recovers from a fetch that was killed, and from a repository that is damaged", async () => {
    const repo = repository({ "SKILL.md": skillMd("a", "one") });
    const state = tempDir("state");
    await prepare(state, { git: repo.url });
    const [name] = readdirSync(path.join(state, "git"));
    const cache = path.join(state, "git", name!);
    writeFileSync(path.join(cache, "shallow.lock"), "");
    repo.commit({ "SKILL.md": skillMd("a", "two") });
    expect((await prepare(state, { git: repo.url }))[0].description).toBe("two");
    rmSync(path.join(cache, "objects"), { recursive: true });
    expect((await prepare(state, { git: repo.url }))[0].description).toBe("two");
  });

  it("writes nothing for a commit it has: the folder may be read-only", async () => {
    const repo = repository({ "SKILL.md": skillMd("a") });
    const state = tempDir("state");
    const pinned = { git: repo.url, ref: repo.head() };
    await prepare(state, pinned);
    const [name] = readdirSync(path.join(state, "git"));
    // Somebody else holds the lock, for ever.
    mkdirSync(path.join(state, "git", `${name}.lock`));
    const start = Date.now();
    await prepare(state, pinned);
    expect(Date.now() - start).toBeLessThan(20_000);
  });

  it("replaces environment variables in the path too", async () => {
    const repo = repository({ "skills/a/SKILL.md": skillMd("a"), "skills/b/SKILL.md": skillMd("b") });
    process.env["A2A_TEST_SKILL"] = "a";
    try {
      expect((await prepare(tempDir("state"), { git: repo.url, path: ["skills/${A2A_TEST_SKILL}"] })).map((s) => s.name)).toEqual(["a"]);
    } finally {
      delete process.env["A2A_TEST_SKILL"];
    }
  });
});
