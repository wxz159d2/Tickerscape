import { describe, expect, it } from "vitest";
import { isApiKeySaved, parseApiKeyErrorCode } from "./api-key.ts";

describe("api-key helpers", () => {
  it("recognizes all fixed API key IPC error codes", () => {
    expect(parseApiKeyErrorCode("empty_key")).toBe("empty_key");
    expect(parseApiKeyErrorCode("key_not_needed")).toBe("key_not_needed");
    expect(parseApiKeyErrorCode(new Error("keychain_unavailable"))).toBe("keychain_unavailable");
    expect(parseApiKeyErrorCode("unexpected network error")).toBeNull();
  });

  it("treats only ok result as saved", () => {
    expect(isApiKeySaved({ state: "ok", realtime: true })).toBe(true);
    expect(isApiKeySaved({ state: "invalidKey" })).toBe(false);
    expect(isApiKeySaved({ state: "unreachable" })).toBe(false);
  });
});
