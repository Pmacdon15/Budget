/**
 * Downloads one month of a linked bank account as a PDF: `?month=2026-11`.
 * The DAL looks the account up for the signed-in user only, so someone else's
 * reads as missing.
 */

import { getBankStatement } from "@/dal/bank-feed";
import { UnauthorizedError } from "@/dal/errors";
import { buildBankStatementPdf } from "@/lib/exports/bank-statement";
import { isMonth } from "@/lib/month";
import { contentDisposition } from "@/lib/receipt-file-response";
import { idSchema } from "@/lib/schemas";

const notFound = () => new Response("Not found", { status: 404 });

export async function GET(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const id = idSchema.safeParse((await ctx.params).id);
  const month = new URL(request.url).searchParams.get("month");
  if (!id.success || !isMonth(month)) return notFound();

  try {
    const statement = await getBankStatement(id.data, month);
    if (!statement) return notFound();
    const pdf = await buildBankStatementPdf(statement);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": contentDisposition(
          "attachment",
          `${statement.institutionName} ${statement.name} ${month}.pdf`,
        ),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return new Response("Unauthorized", { status: 401 });
    }
    throw error;
  }
}
