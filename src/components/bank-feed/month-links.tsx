import type { LinkedBankAccount } from "@/lib/bank-feed";
import { monthLabel } from "@/lib/month";

/** A linked account's monthly statements, each a PDF made from its history. */
export function MonthLinks({
  bank,
  months,
}: {
  bank: Pick<LinkedBankAccount, "id" | "name">;
  months: string[];
}) {
  return (
    <ul className="flex max-h-40 flex-wrap gap-x-3 gap-y-1 overflow-y-auto py-1">
      {months.map((m) => (
        <li key={m}>
          <a
            href={`/api/bank-statements/${bank.id}?month=${m}`}
            download
            aria-label={`${bank.name} statement for ${monthLabel(m)}, PDF`}
            className="underline underline-offset-4"
          >
            {monthLabel(m, "short")}
          </a>
        </li>
      ))}
    </ul>
  );
}
