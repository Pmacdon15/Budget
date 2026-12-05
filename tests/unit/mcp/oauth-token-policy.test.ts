import { describe, expect, it, vi } from "vitest";
import {
  acceptedAudiences,
  allowedOAuthClientIds,
  audienceList,
  audienceRequired,
  oauthTokenRejection,
  resourceAudiences,
  type VerifiedOAuthToken,
} from "@/mcp/oauth-token-policy";

const req = (url = "https://budget.patmac.ca/api/mcp") => new Request(url);

const token = (fields: Partial<VerifiedOAuthToken> = {}) => ({
  userId: "user_a",
  clientId: "client_a",
  scopes: [],
  audiences: [],
  ...fields,
});

describe("allowedOAuthClientIds", () => {
  it("is null when MCP_OAUTH_CLIENT_IDS is unset or blank", () => {
    expect(allowedOAuthClientIds(undefined)).toBeNull();
    expect(allowedOAuthClientIds("")).toBeNull();
    expect(allowedOAuthClientIds(" , ")).toBeNull();
  });

  it("splits a comma-separated list and trims it", () => {
    expect(allowedOAuthClientIds(" a ,b,, c")).toEqual(
      new Set(["a", "b", "c"]),
    );
  });
});

describe("audienceRequired", () => {
  it("is on only for true or 1", () => {
    for (const value of ["true", "TRUE", " 1 ", "True"]) {
      expect(audienceRequired(value)).toBe(true);
    }
    for (const value of [undefined, "", "0", "false", "yes", "on"]) {
      expect(audienceRequired(value)).toBe(false);
    }
  });
});

describe("resourceAudiences", () => {
  it("drops the token's own client id", () => {
    expect(
      resourceAudiences(
        token({ audiences: ["client_a", "https://x/api/mcp"] }),
      ),
    ).toEqual(["https://x/api/mcp"]);
    expect(resourceAudiences(token({ audiences: ["client_a"] }))).toEqual([]);
  });
});

describe("audienceList", () => {
  it("normalizes a JWT aud claim to a list of strings", () => {
    expect(audienceList(undefined)).toEqual([]);
    expect(audienceList("x")).toEqual(["x"]);
    expect(audienceList(["x", "", 3, "y"])).toEqual(["x", "y"]);
  });
});

describe("acceptedAudiences", () => {
  it("is the production resource in production, whatever host was used", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "budget.patmac.ca");
    expect(
      acceptedAudiences(req("https://budget-abc123.vercel.app/api/mcp")),
    ).toEqual(["https://budget.patmac.ca/api/mcp", "https://budget.patmac.ca"]);
  });
});

describe("oauthTokenRejection", () => {
  it("accepts a token without an audience, or whose only audience is its client", () => {
    expect(oauthTokenRejection(token(), req(), null)).toBeNull();
    expect(
      oauthTokenRejection(token({ audiences: ["client_a"] }), req(), null),
    ).toBeNull();
  });

  it("accepts a token issued for this MCP server", () => {
    for (const aud of [
      "https://budget.patmac.ca/api/mcp",
      "https://budget.patmac.ca/api/mcp/",
      "https://budget.patmac.ca",
    ]) {
      expect(
        oauthTokenRejection(token({ audiences: [aud] }), req(), null),
      ).toBeNull();
    }
  });

  it("refuses a token issued for another resource", () => {
    for (const aud of [
      "https://other.example/api/mcp",
      "https://budget.patmac.ca.evil.example/api/mcp",
      "https://budget.patmac.ca/api/other",
      "client_b",
    ]) {
      expect(
        oauthTokenRejection(token({ audiences: [aud] }), req(), null),
      ).toContain("audience");
    }
  });

  it("refuses a production-bound token on a preview, and the other way round", () => {
    expect(
      oauthTokenRejection(
        token({ audiences: ["https://budget.patmac.ca/api/mcp"] }),
        req("https://budget-git-branch.vercel.app/api/mcp"),
        null,
      ),
    ).toContain("audience");
  });

  it("refuses a client that isn't on the allowlist, when there is one", () => {
    const allowed = new Set(["client_a"]);
    expect(oauthTokenRejection(token(), req(), allowed)).toBeNull();
    expect(
      oauthTokenRejection(token({ clientId: "client_b" }), req(), allowed),
    ).toContain("MCP_OAUTH_CLIENT_IDS");
  });

  it("reads the allowlist from MCP_OAUTH_CLIENT_IDS by default", () => {
    vi.stubEnv("MCP_OAUTH_CLIENT_IDS", "client_b");
    expect(oauthTokenRejection(token(), req())).toContain(
      "MCP_OAUTH_CLIENT_IDS",
    );
  });

  describe("with MCP_OAUTH_REQUIRE_AUDIENCE on", () => {
    it("refuses a token without an audience, or whose only audience is its client", () => {
      expect(oauthTokenRejection(token(), req(), null, true)).toContain(
        "MCP_OAUTH_REQUIRE_AUDIENCE",
      );
      expect(
        oauthTokenRejection(
          token({ audiences: ["client_a"] }),
          req(),
          null,
          true,
        ),
      ).toContain("MCP_OAUTH_REQUIRE_AUDIENCE");
    });

    it("still accepts a token issued for this MCP server", () => {
      expect(
        oauthTokenRejection(
          token({
            audiences: ["client_a", "https://budget.patmac.ca/api/mcp"],
          }),
          req(),
          null,
          true,
        ),
      ).toBeNull();
    });

    it("still refuses a token issued for another resource", () => {
      expect(
        oauthTokenRejection(
          token({ audiences: ["https://other.example/api/mcp"] }),
          req(),
          null,
          true,
        ),
      ).toContain("audience");
    });

    it("names the client but never the token in its reason", () => {
      const reason = oauthTokenRejection(token(), req(), null, true);
      expect(reason).toContain('"client_a"');
      expect(reason).not.toContain("oat_");
    });

    it("is read from MCP_OAUTH_REQUIRE_AUDIENCE by default", () => {
      vi.stubEnv("MCP_OAUTH_REQUIRE_AUDIENCE", "true");
      expect(oauthTokenRejection(token(), req(), null)).toContain(
        "MCP_OAUTH_REQUIRE_AUDIENCE",
      );
      vi.stubEnv("MCP_OAUTH_REQUIRE_AUDIENCE", "");
      expect(oauthTokenRejection(token(), req(), null)).toBeNull();
    });
  });

  it("accepts a token without an audience by default", () => {
    vi.stubEnv("MCP_OAUTH_REQUIRE_AUDIENCE", "");
    expect(oauthTokenRejection(token(), req(), null)).toBeNull();
  });
});
