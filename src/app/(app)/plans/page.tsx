import { PricingTable } from "@clerk/nextjs";
import { PageHeader } from "@/components/page-header";

export const metadata = { title: "Plans" };

/*
 * Clerk draws the plans, the current one marked, and handles checkout. What
 * each plan costs and includes is set in the Clerk dashboard; linked banks
 * come with a plan that has the feature banks_1, banks_3 or banks_5, and AI
 * receipt reading with ai_receipts.
 */
export default function PlansPage() {
  return (
    <>
      <PageHeader
        title="Plans"
        description="Everything you enter yourself is free. Paid plans add linked banks and AI receipt reading. Cancel any time and keep what was imported."
      />
      <PricingTable newSubscriptionRedirectUrl="/accounts" />
    </>
  );
}
