import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import McpPage, { metadata as mcpMetadata } from "@/app/mcp/page";
import PrivacyPage, { metadata as privacyMetadata } from "@/app/privacy/page";
import { MCP_READ_TOOLS, MCP_WRITE_TOOLS, mcpServerUrl } from "@/lib/mcp-docs";
import { siteOrigin } from "@/lib/site";

const hrefs = () =>
  screen.getAllByRole("link").map((link) => link.getAttribute("href"));

describe("privacy policy page", () => {
  it("has its own title and canonical URL", () => {
    expect(privacyMetadata.title).toBe("Privacy Policy");
    expect(privacyMetadata.alternates?.canonical).toBe("/privacy");
  });

  it("leads with a single headline and the date it was updated", () => {
    render(<PrivacyPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole("heading", { level: 1, name: "Privacy Policy" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Last updated: December 13, 2026"),
    ).toBeInTheDocument();
  });

  it("says data isn't sold or used to train AI models", () => {
    render(<PrivacyPage />);
    expect(
      screen.getByText(/We don’t sell your data, and we don’t use it to train/),
    ).toBeInTheDocument();
  });

  it("covers each part of the policy", () => {
    render(<PrivacyPage />);
    const sections = screen
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent);
    expect(sections).toEqual([
      "Data we collect",
      "How we use it",
      "AI assistants and the MCP connector",
      "Service providers",
      "Data retention and deletion",
      "Security",
      "Contact",
    ]);
  });

  it("names the services Budget runs on", () => {
    render(<PrivacyPage />);
    const providers = screen
      .getByRole("heading", { name: "Service providers" })
      .closest("section");
    expect(providers).not.toBeNull();
    const text = providers?.textContent ?? "";
    for (const name of ["Clerk", "Neon", "Vercel", "Anthropic", "Sentry"]) {
      expect(text).toContain(name);
    }
  });

  it("gives the support email and links the AI connector guide", () => {
    render(<PrivacyPage />);
    expect(hrefs()).toContain("mailto:patrick@patmac.ca");
    expect(hrefs()).toContain("/mcp");
  });
});

describe("AI connector page", () => {
  it("has its own title and canonical URL", () => {
    expect(mcpMetadata.title).toBe("AI connector");
    expect(mcpMetadata.alternates?.canonical).toBe("/mcp");
  });

  it("leads with a single headline", () => {
    render(<McpPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Connect Budget to your AI assistant",
      }),
    ).toBeInTheDocument();
  });

  it("shows the server URL", () => {
    render(<McpPage />);
    expect(mcpServerUrl()).toBe(`${siteOrigin()}/api/mcp`);
    expect(screen.getByText(mcpServerUrl()).tagName).toBe("CODE");
  });

  it("explains how to connect in Claude", () => {
    render(<McpPage />);
    const section = screen
      .getByRole("heading", { name: "Connect in Claude" })
      .closest("section");
    expect(section).not.toBeNull();
    const steps = within(section as HTMLElement).getAllByRole("listitem");
    expect(steps.map((step) => step.textContent)).toEqual([
      "In Claude, open Settings > Connectors.",
      "Choose Add custom connector and paste the server URL.",
      "Choose Connect, then sign in with your Budget account and approve access.",
    ]);
  });

  it("lists every tool under what it reads or changes", () => {
    render(<McpPage />);
    for (const [heading, tools] of [
      ["Reads your data", MCP_READ_TOOLS],
      ["Makes changes", MCP_WRITE_TOOLS],
    ] as const) {
      const group = screen.getByRole("heading", { level: 3, name: heading })
        .parentElement as HTMLElement;
      const items = within(group).getAllByRole("listitem");
      expect(items.map((item) => item.textContent)).toEqual(
        tools.map((tool) => `${tool.title} ${tool.name}`),
      );
    }
  });

  it("says added expenses wait on the Review list", () => {
    render(<McpPage />);
    expect(
      screen.getByText(/Expenses, income and new accounts your assistant adds/),
    ).toHaveTextContent("count only once you approve them");
  });

  it("links the privacy policy and the support email", () => {
    render(<McpPage />);
    expect(hrefs()).toContain("/privacy");
    expect(hrefs()).toContain("mailto:patrick@patmac.ca");
  });
});
