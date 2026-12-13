import { siteOrigin } from "@/lib/site";

/*
 * What the public /mcp page says about the MCP connector. The tool lists are
 * each tool's title as the server registers it (src/mcp/server.ts), split by
 * its readOnlyHint. tests/unit/app/mcp-docs.test.ts keeps them in step.
 */

/** The address an AI app connects to. */
export function mcpServerUrl(): string {
  return `${siteOrigin()}/api/mcp`;
}

export type McpToolDoc = { name: string; title: string };

/** Tools marked read-only: they look things up and change nothing. */
export const MCP_READ_TOOLS: readonly McpToolDoc[] = [
  { name: "list_categories", title: "List categories" },
  { name: "list_expenses", title: "List expenses" },
  { name: "read_receipt", title: "Read a saved receipt" },
  { name: "list_fixed_bills", title: "List fixed bills" },
  {
    name: "find_matching_fixed_bill",
    title: "Find the fixed bill a charge matches",
  },
  { name: "list_income", title: "List income" },
  { name: "list_accounts", title: "List accounts" },
];

/** Tools that add, change or remove something in Budget. */
export const MCP_WRITE_TOOLS: readonly McpToolDoc[] = [
  { name: "add_expense", title: "Add expense for review" },
  { name: "sync_bank_balance", title: "Set bank balance" },
  { name: "edit_expense", title: "Edit a saved expense" },
  { name: "delete_expense", title: "Delete a saved expense" },
  { name: "mark_expense_paid", title: "Mark an expense paid" },
  { name: "attach_receipt", title: "Attach a receipt" },
  { name: "add_fixed_bill", title: "Add a fixed bill" },
  { name: "edit_fixed_bill", title: "Edit a fixed bill" },
  { name: "mark_bill_paid", title: "Mark a fixed bill paid" },
  {
    name: "convert_expense_to_fixed_bill",
    title: "Turn an expense into a fixed bill",
  },
  { name: "unlink_fixed_bill", title: "Make a charge a normal expense again" },
  { name: "add_income", title: "Add income for review" },
  { name: "edit_income", title: "Edit income" },
  { name: "delete_income", title: "Delete income" },
  { name: "propose_account", title: "Propose a new account for review" },
  { name: "update_account_balance", title: "Update an account's balance" },
  { name: "record_statement", title: "Record a statement" },
  { name: "record_transfer", title: "Record a transfer between accounts" },
];
