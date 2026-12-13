import { describe, expect, it, vi } from "vitest";
import { MCP_READ_TOOLS, MCP_WRITE_TOOLS } from "@/lib/mcp-docs";
import { registerBudgetTools } from "@/mcp/server";

// Only the tools' titles and annotations matter here.
vi.mock("@/mcp/account-tools", () => ({
  listAccounts: vi.fn(),
  proposeAccount: vi.fn(),
  recordStatement: vi.fn(),
  recordTransfer: vi.fn(),
  updateAccountBalance: vi.fn(),
}));
vi.mock("@/mcp/tools", () => ({
  addExpense: vi.fn(),
  addFixedBill: vi.fn(),
  attachReceipt: vi.fn(),
  convertExpenseToFixedBill: vi.fn(),
  deleteExpense: vi.fn(),
  editExpense: vi.fn(),
  editFixedBill: vi.fn(),
  findMatchingFixedBill: vi.fn(),
  listCategories: vi.fn(),
  listExpenses: vi.fn(),
  listFixedBills: vi.fn(),
  markBillPaid: vi.fn(),
  markExpensePaid: vi.fn(),
  syncBankBalance: vi.fn(),
  unlinkFixedBill: vi.fn(),
}));

type Config = { title?: string; annotations?: Record<string, boolean> };

function registered() {
  const tools: { name: string; config: Config }[] = [];
  const server = {
    registerTool: (name: string, config: Config) => {
      tools.push({ name, config });
    },
    server: { getClientVersion: () => undefined },
  };
  registerBudgetTools(server as never);
  return tools;
}

const tools = registered();
const sortByName = (list: readonly { name: string; title: string }[]) =>
  [...list].sort((a, b) => a.name.localeCompare(b.name));
const docOf = (list: { name: string; config: Config }[]) =>
  sortByName(
    list.map(({ name, config }) => ({ name, title: config.title ?? "" })),
  );

describe("the /mcp page's tool lists", () => {
  it("lists every read-only tool under what it reads", () => {
    const reads = tools.filter((t) => t.config.annotations?.readOnlyHint);
    expect(sortByName(MCP_READ_TOOLS)).toEqual(docOf(reads));
  });

  it("lists every other tool under the changes it makes", () => {
    const writes = tools.filter((t) => !t.config.annotations?.readOnlyHint);
    expect(sortByName(MCP_WRITE_TOOLS)).toEqual(docOf(writes));
  });
});
