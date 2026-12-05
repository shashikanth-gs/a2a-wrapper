import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fallbackApiKey } from "../codex/client-factory.js";

describe("fallbackApiKey: OPENAI_API_KEY is used only when Codex has no other credentials", () => {
  let home: string;
  const env = (extra: Record<string, string> = {}) => ({ CODEX_HOME: home, OPENAI_API_KEY: "sk-test", ...extra });

  beforeEach(() => { home = mkdtempSync(join(tmpdir(), "codex-home-")); });
  afterEach(() => { rmSync(home, { recursive: true, force: true }); });

  it("uses OPENAI_API_KEY when there is no saved login", () => {
    expect(fallbackApiKey(env())).toBe("sk-test");
  });

  it("leaves a saved login alone, so a subscription is not switched to API billing", () => {
    writeFileSync(join(home, "auth.json"), "{}");
    expect(fallbackApiKey(env())).toBeUndefined();
  });

  it("leaves CODEX_API_KEY in charge", () => {
    expect(fallbackApiKey(env({ CODEX_API_KEY: "sk-codex" }))).toBeUndefined();
  });

  it.each(["keyring", "auto"])("does not guess when the login may be in the OS credential store (%s)", (store) => {
    writeFileSync(join(home, "config.toml"), `model = "x"\ncli_auth_credentials_store = "${store}"\n`);
    expect(fallbackApiKey(env())).toBeUndefined();
  });

  it("does nothing without OPENAI_API_KEY", () => {
    expect(fallbackApiKey({ CODEX_HOME: home, OPENAI_API_KEY: "  " })).toBeUndefined();
  });
});
