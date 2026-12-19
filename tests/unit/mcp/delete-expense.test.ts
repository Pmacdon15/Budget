import { beforeEach, describe, expect, it, vi } from "vitest";
import { deleteExpenseWithUndoFor } from "@/dal/undo";
import { deleteExpenseRow, selectExpenseById } from "@/db/expenses";
import {
  deletePendingExpense,
  selectPendingExpense,
} from "@/db/pending-expenses";
import { deleteReceiptImage } from "@/lib/receipt-store";
import { deleteExpense, type McpCaller } from "@/mcp/tools";

/*
 * delete_expense takes the web UI's undoable delete, never the hard delete
 * that removes the receipt's file at once. The SQL is covered by
 * tests/integration/mcp/tools.test.ts.
 */

vi.mock("@/db/client", () => ({ db: vi.fn() }));
vi.mock("@/dal/undo", () => ({ deleteExpenseWithUndoFor: vi.fn() }));
vi.mock("@/db/expenses", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/db/expenses")>()),
  selectExpenseById: vi.fn(),
  deleteExpenseRow: vi.fn(),
}));
vi.mock("@/db/pending-expenses", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/db/pending-expenses")>()),
  selectPendingExpense: vi.fn(),
  deletePendingExpense: vi.fn(),
}));
vi.mock("@/lib/receipt-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/receipt-store")>()),
  deleteReceiptImage: vi.fn(),
  deleteReceiptImages: vi.fn(),
}));

const A: McpCaller = { userId: "user_a", client: "Claude" };
const ID = "6f1c1c8e-3b1a-4c55-9a51-2f3c0f6a9d10";
const UNDO_ID = "2b7e1c2a-9f2d-4c1e-8a3b-1d2e3f4a5b6c";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(selectExpenseById).mockResolvedValue({
    id: ID,
    description: "Shell",
    amountCents: 4567,
    spentOn: "2026-10-20",
  } as never);
  vi.mocked(selectPendingExpense).mockResolvedValue(null);
  vi.mocked(deletePendingExpense).mockResolvedValue(null);
});

describe("delete_expense", () => {
  it("deletes through the undoable path, for the caller only", async () => {
    vi.mocked(deleteExpenseWithUndoFor).mockResolvedValue(UNDO_ID);

    const result = await deleteExpense(A, { id: ID });

    expect(deleteExpenseWithUndoFor).toHaveBeenCalledWith("user_a", ID);
    expect(deleteExpenseRow).not.toHaveBeenCalled();
    // The receipt's file stays until the undo window has passed.
    expect(deleteReceiptImage).not.toHaveBeenCalled();
    expect(result.isError).toBeUndefined();
    expect(result.data).toEqual({ id: ID, deleted: true });
    expect(result.summary).toMatch(
      /Deleted: Shell, \$45\.67 on 2026-10-20\. Tell the user exactly what you deleted/,
    );
  });

  it("is an error when nothing was deleted", async () => {
    vi.mocked(deleteExpenseWithUndoFor).mockResolvedValue(null);
    expect((await deleteExpense(A, { id: ID })).isError).toBe(true);
  });

  it("doesn't try to delete an expense it can't find", async () => {
    vi.mocked(selectExpenseById).mockResolvedValue(null as never);
    expect((await deleteExpense(A, { id: ID })).isError).toBe(true);
    expect(deleteExpenseWithUndoFor).not.toHaveBeenCalled();
    expect(deletePendingExpense).not.toHaveBeenCalled();
  });

  it("removes a pending review item and discards its stored receipt files", async () => {
    vi.mocked(selectExpenseById).mockResolvedValue(null as never);
    vi.mocked(selectPendingExpense).mockResolvedValue({
      id: ID,
      description: "Shell",
      amountCents: 4567,
      spentOn: "2026-10-20",
    } as never);
    vi.mocked(deletePendingExpense).mockResolvedValue({
      imagePathname: "receipts/user_a/photo.jpg",
      filePathname: "receipts/user_a/receipt.pdf",
    });

    const result = await deleteExpense(A, { id: ID });

    expect(deleteExpenseWithUndoFor).not.toHaveBeenCalled();
    expect(deletePendingExpense).toHaveBeenCalledWith("user_a", ID);
    expect(deleteReceiptImage).toHaveBeenCalledWith(
      "receipts/user_a/photo.jpg",
    );
    expect(deleteReceiptImage).toHaveBeenCalledWith(
      "receipts/user_a/receipt.pdf",
    );
    expect(result.isError).toBeUndefined();
    expect(result.data).toEqual({ id: ID, kind: "pending", deleted: true });
    expect(result.summary).toMatch(/Taken off Pending Review: Shell/);
  });
});
