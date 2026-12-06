import { describe, expect, it } from "vitest";
import { ConfigurationError } from "@/lib/errors";
import {
  getEnvironmentStatus,
  parsePublicEnv,
  parseServerEnv,
  requireSupabasePublicEnv,
} from "@/lib/env";

describe("environment validation", () => {
  it("parses valid minimal env with empty optional strings", () => {
    const serverEnv = parseServerEnv({
      NEXT_PUBLIC_SUPABASE_URL: "",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
      NEXT_PUBLIC_APP_URL: "",
      YOUTUBE_DATA_API_KEY: "",
      LOG_LEVEL: "info",
      NODE_ENV: "test",
    });

    expect(serverEnv.NEXT_PUBLIC_SUPABASE_URL).toBeUndefined();
    expect(serverEnv.NEXT_PUBLIC_APP_URL).toBe("http://localhost:3000");
    expect(serverEnv.LOG_LEVEL).toBe("info");
  });

  it("rejects malformed URLs", () => {
    expect(() =>
      parsePublicEnv({
        NEXT_PUBLIC_SUPABASE_URL: "not-a-valid-url",
      }),
    ).toThrowError(ConfigurationError);
  });

  it("requires Supabase public credentials when requested", () => {
    expect(() => requireSupabasePublicEnv({})).toThrowError(ConfigurationError);

    const creds = requireSupabasePublicEnv({
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key-value",
    });
    expect(creds.url).toBe("https://example.supabase.co");
    expect(creds.anonKey).toBe("anon-key-value");
  });

  it("reports accurate missing core and pipeline variables", () => {
    const status = getEnvironmentStatus({
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
      YOUTUBE_DATA_API_KEY: "yt-key",
    });

    expect(status.supabasePublicConfigured).toBe(true);
    expect(status.supabaseAdminConfigured).toBe(false);
    expect(status.youtubeConfigured).toBe(true);
    expect(status.geminiConfigured).toBe(false);
    expect(status.sarvamConfigured).toBe(false);
    expect(status.missingCoreVars).toEqual(["SUPABASE_SERVICE_ROLE_KEY"]);
    expect(status.missingPipelineVars).toContain("GEMINI_API_KEY");
    expect(status.missingPipelineVars).not.toContain("YOUTUBE_DATA_API_KEY");
  });
});

