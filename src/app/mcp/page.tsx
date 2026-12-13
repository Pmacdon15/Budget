import type { Metadata } from "next";
import Link from "next/link";
import {
  DOC_LINK,
  DOC_LIST,
  DocPage,
  DocSection,
} from "@/components/home/doc-page";
import {
  MCP_READ_TOOLS,
  MCP_WRITE_TOOLS,
  type McpToolDoc,
  mcpServerUrl,
} from "@/lib/mcp-docs";

const SUPPORT_EMAIL = "patrick@patmac.ca";

export const metadata: Metadata = {
  title: "AI connector",
  description:
    "Connect Budget to Claude or another AI assistant with its MCP server, so it can record the bills, receipts and income it finds for you.",
  alternates: { canonical: "/mcp" },
};

const TOOL_GROUPS = [
  { title: "Reads your data", tools: MCP_READ_TOOLS },
  { title: "Makes changes", tools: MCP_WRITE_TOOLS },
] as const;

function ToolList({ tools }: { tools: readonly McpToolDoc[] }) {
  return (
    <ul className={DOC_LIST}>
      {tools.map((tool) => (
        <li key={tool.name}>
          {tool.title}{" "}
          <code className="text-muted-foreground text-xs">{tool.name}</code>
        </li>
      ))}
    </ul>
  );
}

export default function McpPage() {
  return (
    <DocPage
      title="Connect Budget to your AI assistant"
      intro={
        <p>
          Budget has an MCP server, so an AI assistant such as Claude can record
          the bills, receipts and income it finds for you and keep your accounts
          up to date, while you approve what it adds.
        </p>
      }
    >
      <DocSection title="What it does">
        <p>
          Your assistant reads your email with its own email tools (receipts,
          bills, order and payment confirmations, e-Transfers and deposits you
          received, bank alerts) and records what it finds in Budget. Budget
          never reads your email itself.
        </p>
        <ul className={DOC_LIST}>
          <li>
            <strong>Spending.</strong> It suggests a category, checks it with
            you (and which account paid), then sends the charge to your Review
            list, with a copy of the bill or receipt.
          </li>
          <li>
            <strong>Income.</strong> e-Transfers, deposits and pay stubs go to
            Review as take-home.
          </li>
          <li>
            <strong>Fixed bills.</strong> It matches a charge to the bill it
            pays and marks that month paid, and asks before adding a bill or
            changing its amount.
          </li>
          <li>
            <strong>Accounts.</strong> It keeps the balances of your chequing,
            credit cards and lines of credit current from statements and balance
            alerts, and records transfers between them.
          </li>
          <li>
            <strong>Edits and deletes</strong> happen only when you ask for that
            change.
          </li>
        </ul>
      </DocSection>

      <DocSection title="Server URL">
        <p>
          <code className="break-all rounded-md bg-muted px-2 py-1.5 text-sm">
            {mcpServerUrl()}
          </code>
        </p>
      </DocSection>

      <DocSection title="Connect in Claude">
        <ol className="grid list-decimal gap-2 pl-5">
          <li>
            In Claude, open <strong>Settings &gt; Connectors</strong>.
          </li>
          <li>
            Choose <strong>Add custom connector</strong> and paste the server
            URL.
          </li>
          <li>
            Choose <strong>Connect</strong>, then sign in with your Budget
            account and approve access.
          </li>
        </ol>
        <p>
          Any MCP client that supports remote servers with OAuth sign-in, such
          as Google Antigravity or ChatGPT in developer mode, can connect with
          the same URL. If your app can’t sign in that way, create an API key on
          Budget’s Review page and give the app the URL and the key.
        </p>
      </DocSection>

      <DocSection title="What your assistant can do">
        {TOOL_GROUPS.map((group) => (
          <div key={group.title} className="grid gap-2">
            <h3 className="font-semibold text-lg">{group.title}</h3>
            <ToolList tools={group.tools} />
          </div>
        ))}
        <p>
          Expenses, income and new accounts your assistant adds go to your
          Review list in Budget, and count only once you approve them. Edits,
          deletes and anything that replaces saved data are marked as such, so
          most apps ask you before running them.
        </p>
      </DocSection>

      <DocSection title="Your data">
        <p>
          Your assistant only ever sees your own Budget data, and you can
          disconnect it at any time. The{" "}
          <Link href="/privacy" className={DOC_LINK}>
            Privacy Policy
          </Link>{" "}
          explains what Budget keeps and who helps run it.
        </p>
      </DocSection>

      <DocSection title="Support">
        <p>
          Questions or problems? Email{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`} className={DOC_LINK}>
            {SUPPORT_EMAIL}
          </a>
          .
        </p>
      </DocSection>
    </DocPage>
  );
}
