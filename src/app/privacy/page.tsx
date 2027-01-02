import type { Metadata } from "next";
import Link from "next/link";
import {
  DOC_LINK,
  DOC_LIST,
  DocPage,
  DocSection,
} from "@/components/home/doc-page";

const SUPPORT_EMAIL = "patrick@patmac.ca";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "What Budget keeps about you, why, who helps run it, and how to have your data deleted. Budget never sells your data or uses it to train AI models.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return (
    <DocPage
      title="Privacy Policy"
      intro={
        <>
          <p className="text-sm">Last updated: January 2, 2027</p>
          <p>
            Budget is a personal budgeting app at budget.patmac.ca. Your data is
            used only to run Budget for you. We don’t sell your data, and we
            don’t use it to train AI models.
          </p>
        </>
      }
    >
      <DocSection title="Data we collect">
        <ul className={DOC_LIST}>
          <li>
            <strong>Account details.</strong> Sign-in is handled by Clerk, which
            keeps your name, email address and sign-in details. Budget itself
            stores only the account ID Clerk gives it, to keep your data apart
            from everyone else’s.
          </li>
          <li>
            <strong>The budget data you enter.</strong> Fixed bills (including
            bills you split with someone), take-home pay and repeating
            paycheques, expenses (including what others sent back for them),
            category budgets, savings goals, and your accounts (chequing, credit
            cards and lines of credit) with their institution, last four digits,
            balances and transfers.
          </li>
          <li>
            <strong>Receipts and statements.</strong> Receipt photos and files
            you scan or upload, copies of bill and receipt emails (with scripts
            and remote images removed), the details read from them, and
            statement PDFs saved with your accounts.
          </li>
          <li>
            <strong>Bank data, if you link a bank.</strong> The accounts you
            pick, with their names, last digits, balances and limits, and up to
            two years of their transactions, and your cards’ statement balances
            and due dates. Your bank password goes to Plaid, never to Budget.
            Budget keeps a key from Plaid that can only read those accounts,
            encrypted.
          </li>
          <li>
            <strong>API keys.</strong> If you create one for an AI app, we keep
            its name, a scrambled (hashed) copy of the key, when it expires and
            when it was last used.
          </li>
          <li>
            <strong>Error reports.</strong> When something breaks, a report of
            the error goes to Sentry so it can be fixed. Reporting is set up not
            to collect personal data such as cookies or IP addresses.
          </li>
        </ul>
        <p>
          Budget has no ads and no analytics. Its only cookies are the ones
          Clerk needs to keep you signed in, and your browser remembers whether
          you chose the light or dark theme.
        </p>
      </DocSection>

      <DocSection title="How we use it">
        <p>
          Only to run Budget for you: to show your month, your reports and your
          receipts, to suggest a category from the ones you picked before, and
          to read a receipt when you ask. Your data isn’t sold, shared for
          advertising, or used to train AI models.
        </p>
      </DocSection>

      <DocSection title="AI assistants and the MCP connector">
        <p>
          You can connect an AI app, such as Claude, to Budget (see{" "}
          <Link href="/mcp" className={DOC_LINK}>
            Connect Budget to your AI assistant
          </Link>
          ). It can read and change your Budget data only after you sign in with
          your Budget account and approve it, or give it an API key you created,
          and it only ever sees your own data.
        </p>
        <ul className={DOC_LIST}>
          <li>
            Data you send through it is stored the same way as data you enter
            yourself. Expenses, income and new accounts it adds wait on your
            Review list until you approve them, or until your linked bank
            reports the same charge or pay.
          </li>
          <li>
            Budget never reads your email. If your assistant reads it to find
            receipts, that happens in the assistant’s app, under its own privacy
            policy, as does anything it does with what it reads from Budget.
          </li>
          <li>
            You can disconnect at any time: remove Budget from your AI app’s
            connectors, or revoke the API key on Budget’s Review page.
          </li>
        </ul>
      </DocSection>

      <DocSection title="Service providers">
        <p>Budget runs on these services:</p>
        <ul className={DOC_LIST}>
          <li>
            <strong>Clerk</strong> for sign-in and accounts, including the
            sign-in AI apps use.
          </li>
          <li>
            <strong>Neon</strong> for the database that holds your budget data.
          </li>
          <li>
            <strong>Vercel</strong> for hosting, and Vercel Blob for private
            storage of receipt files and statements.
          </li>
          <li>
            <strong>Anthropic (Claude)</strong>, reached directly or through
            Vercel’s AI Gateway, to read a receipt when you scan or upload one,
            or when your assistant asks Budget to read a saved receipt’s file.
            Budget sends a receipt only to read details such as its merchant,
            date and amounts.
          </li>
          <li>
            <strong>Plaid</strong>, only if you link a bank, to sign you in to
            it and pass Budget your balances and transactions, under{" "}
            <a
              href="https://plaid.com/legal/#end-user-privacy-policy"
              className={DOC_LINK}
            >
              Plaid’s End User Privacy Policy
            </a>
            . Budget gives Plaid your account ID, not your name or email.
          </li>
          <li>
            <strong>Stripe</strong>, through Clerk, for payments if you choose a
            paid plan. Budget never sees your card number.
          </li>
          <li>
            <strong>Sentry</strong> for error reports.
          </li>
        </ul>
      </DocSection>

      <DocSection title="Data retention and deletion">
        <ul className={DOC_LIST}>
          <li>Your data is kept for as long as your account exists.</li>
          <li>
            You can edit or delete what you’ve entered at any time. Receipt
            photos you scan but never save with an expense are deleted
            automatically after a day.
          </li>
          <li>
            Disconnecting a bank on the Accounts page stops Budget’s access and
            deletes its key. What was already imported stays until you delete
            it. Ending the plan that includes it only pauses it: Budget stops
            importing but keeps the key, so it can carry on if you come back.
            Disconnect it to end the access.
          </li>
          <li>
            To have your account and all of its data deleted, email{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} className={DOC_LINK}>
              {SUPPORT_EMAIL}
            </a>{" "}
            from the address on your account.
          </li>
        </ul>
      </DocSection>

      <DocSection title="Security">
        <p>
          Everything travels over an encrypted connection (HTTPS). Every read
          and change is limited to the signed-in account, so only you can see
          your data. Receipt files and statements are stored privately: they
          can’t be opened by URL, and Budget checks they’re yours before serving
          them.
        </p>
      </DocSection>

      <DocSection title="Contact">
        <p>
          Questions about your data or this policy? Email{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`} className={DOC_LINK}>
            {SUPPORT_EMAIL}
          </a>
          .
        </p>
      </DocSection>
    </DocPage>
  );
}
