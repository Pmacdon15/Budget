import "server-only";
import { PDFDocument, StandardFonts } from "pdf-lib";
import type { BankStatement } from "@/lib/bank-statement";
import { MARGIN, MUTED, PAGE, pdfText, Writer } from "@/lib/exports/expenses";
import { formatMoney } from "@/lib/money";
import { monthLabel } from "@/lib/month";

/** A month of a linked account as a PDF. */
export async function buildBankStatementPdf(
  s: BankStatement,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const account = `${s.name}${s.mask ? ` (ending ${s.mask})` : ""}`;
  doc.setTitle(pdfText(`${account} - ${monthLabel(s.month)}`));
  doc.setCreator("Budget");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const w = new Writer(doc, font, bold);
  const width = PAGE.width - 2 * MARGIN;

  w.text(monthLabel(s.month), MARGIN, { size: 20, font: bold });
  w.y -= 20;
  w.text(`${s.institutionName} · ${account}`, MARGIN, { size: 11, width });
  w.y -= 14;
  w.text(
    "Made by Budget from your bank's transactions. Not an official bank statement.",
    MARGIN,
    { size: 9, color: MUTED, width },
  );
  if (s.startsOn) {
    w.y -= 12;
    w.text(`The bank's history starts on ${s.startsOn}.`, MARGIN, {
      size: 9,
      color: MUTED,
    });
  }
  w.y -= 26;

  const summary: [string, number | null][] = [
    [s.debt ? "Owed at the start" : "Balance at the start", s.openingCents],
    [s.debt ? "Charges" : "Money out", s.outCents],
    [s.debt ? "Payments and credits" : "Money in", s.inCents],
    [s.debt ? "Owed at the end" : "Balance at the end", s.closingCents],
  ];
  for (const [label, cents] of summary) {
    if (cents === null) continue;
    w.row(
      [
        { label: "", width: 200 },
        { label: "", width: 110, align: "right" },
      ],
      [label, formatMoney(cents)],
    );
  }
  w.y -= 14;

  if (s.transactions.length === 0) {
    w.text("No transactions this month.", MARGIN, { color: MUTED });
  } else {
    w.table(
      [
        { label: "Date", width: 76 },
        { label: "Description", width: 260 },
        { label: s.debt ? "Charge" : "Out", width: 90, align: "right" },
        { label: s.debt ? "Payment" : "In", width: 90, align: "right" },
      ],
      s.transactions.map((t) => [
        t.date,
        t.name,
        t.amountCents > 0 ? formatMoney(t.amountCents) : "",
        t.amountCents < 0 ? formatMoney(-t.amountCents) : "",
      ]),
    );
  }
  return doc.save();
}
