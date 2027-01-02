# Using Budget from an AI assistant

Budget has an MCP server at **`https://budget.patmac.ca/api/mcp`**. Connect it to Claude, Muse, Gemini or any other app that supports MCP connectors, and your assistant can go through your email for bills, receipts, orders, payment confirmations, e-Transfers and deposits you received, and bank alerts, and record them in Budget for you.

This guide explains how the assistant is meant to use it. The same rules are sent to every assistant automatically when it connects (the server's MCP `instructions`, in `src/mcp/instructions.ts`), so you don't need to paste anything. It's here so you know what to expect, and so you can paste it into an assistant that doesn't pick up server instructions.

## Connecting

1. In your AI app, add a custom connector with the URL `https://budget.patmac.ca/api/mcp`.
2. When it asks, sign in with your Budget account. The assistant only ever sees your own data.
3. Make sure the assistant can read your email too (for Claude, connect Gmail). Budget never reads your email itself; the assistant reads it with its own email tools and tells Budget what it found. Then ask something like *"Go through my email from this month for bills and receipts and add them to Budget."*

If your app can't sign in with OAuth, open **Review** in Budget, choose **Create API key**, choose when it expires (90 days unless you pick 30 days, a year or never), and give the app the URL plus the key. When a key expires the app stops working until you give it a new one. You can revoke a key there at any time.

### Apps that ask for a Client ID

Claude, ChatGPT and Gemini register themselves with Budget's sign-in (Clerk) automatically, so you only give them the URL. Some apps, such as Muse, don't, and show a **Client ID** field next to the server URL instead. For those, create a client for the app once:

1. In the [Clerk dashboard](https://dashboard.clerk.com), open Budget's application, then **Configure → OAuth applications → Add OAuth application**.
2. Name it after the app (e.g. *Muse*), make it a **public** client (no client secret; it uses PKCE), and turn on the `profile` and `email` scopes (plus `offline_access` if offered, so the app stays signed in).
3. Add the app's **redirect / callback URL** as a redirect URI. The app shows it in its connector settings or documentation.
4. Save, copy the **Client ID**, and paste it into the app's Client ID field, with `https://budget.patmac.ca/api/mcp` as the server URL. Leave any client secret field empty.

The app then signs you in to Budget like any other. If it can't do OAuth at all, use an API key as above.

### Which sign-ins Budget accepts

Budget accepts an access token from Clerk only when it was issued for Budget's MCP server: if the token names the resource it's for (its `aud`), that must be `https://budget.patmac.ca/api/mcp` (or on a preview, that preview's `/api/mcp`). A token another app got from the same Clerk instance for its own API is refused.

To go further and accept only some apps, set `MCP_OAUTH_CLIENT_IDS` to a comma-separated list of Clerk OAuth client IDs. Leave it unset if you connect Claude, ChatGPT or Gemini by URL: they register themselves and get a new client ID each time, so a fixed list would lock them out. Refused tokens are logged (client ID and audience, never the token).

A token that names no resource at all (no `aud`, or only its own client ID) is still accepted by default, because Clerk doesn't always set `aud` and some clients don't send a resource indicator. That leaves one gap: a token another app gets from the same Clerk instance without naming a resource would also work here. Two ways to close it:

- **Give Budget its own Clerk instance (recommended).** Don't share Budget's Clerk application with other apps. Then the only OAuth clients that can get a token are the ones that connect to Budget.
- **Require the audience.** Set `MCP_OAUTH_REQUIRE_AUDIENCE=true` (or `1`) to refuse every token that doesn't name this MCP server in its `aud`. Only tokens a client asked for with `resource=https://budget.patmac.ca/api/mcp` (RFC 8707) then work. Before you turn it on, check that every client you use sends `resource`: use each one with Budget, then search the logs (Vercel → Logs) for `MCP: accepted an OAuth access token that names no resource`. Each such line names a client ID whose tokens would be refused. If none appear, it's safe to turn on. If a client stops working afterwards, look for `MCP: an OAuth access token was refused: ... MCP_OAUTH_REQUIRE_AUDIENCE is on`, and unset the variable (or reconnect the client) to restore it. API keys aren't affected.

### Gemini

Gemini's custom apps (gemini.google.com and the Gemini phone app, with a personal Google account) connect with just the URL:

1. On gemini.google.com, open **Settings → Connected Apps** (under **Personal Intelligence** if you don't see it), then **Add a custom app**.
2. Paste `https://budget.patmac.ca/api/mcp` and leave **Advanced features** empty. Gemini registers itself with Budget's sign-in (Clerk's dynamic client registration). Budget tells it which scopes to ask for: `profile email offline_access`. `offline_access` gets Gemini the refresh token Google's account linking needs.
3. Accept Google's notice, choose **Link account**, sign in with your Budget account and select **Allow** on the consent screen.
4. In a chat, type **@** and pick Budget. A Gemini routine can then read your Gmail and send what it finds to **Review**, like any other assistant.

If Gemini asks for credentials under **Advanced features** anyway, it needs an OAuth client created for it in Clerk by Budget's owner (Gemini sends each Google account back to its own redirect URI, `https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-<id>-budget_patmac_ca`, so such a client is set up per person). Enter the **Client ID** and **Client secret** from that client, and:

- **Authorization URL:** `https://clerk.budget.patmac.ca/oauth/authorize`
- **Token URL:** `https://clerk.budget.patmac.ca/oauth/token`
- **Scopes:** `profile email offline_access`

The Review page shows the same steps under **Using Gemini?**, with the URLs of the sign-in server the deployment uses. Google offers custom apps to adults with a personal Google account and Keep Activity on, in English; check [Google's help page](https://support.google.com/gemini/answer/17209137) for where they're available.

## The rules

1. **Look first.** Call `list_categories` once, plus `list_fixed_bills` and `list_expenses` for the dates involved, to suggest a category and spot anything already recorded: an expense, an item waiting for review, or a fixed bill.
2. **Confirm the category with the user.** Say what you found and suggest a category, e.g. *"Shell, $45.67 on Oct 20 — Transportation?"*, and wait for a yes or a different category.
3. **Confirm the account it came out of.** With more than one account (chequing plus a credit card, say), the assistant also asks which one paid, e.g. *"Shell, $45.67 on Oct 20 — Transportation, paid from RBC Visa ••1234 or Chequing?"*, even when the email names the card, and sends that account's `account_id` (from `list_accounts`). Without it, `add_expense` answers `needs_account`, saves nothing and lists your accounts, so a credit card charge is never taken off chequing by mistake. With one account there's nothing to ask.
4. **`add_expense` goes to review.** It doesn't create an expense. The item lands on the user's **Pending Review** list in Budget, and they approve, edit or reject it there. When the email is the bill or receipt, include it as `receipt`, with a copy of the email (see [Receipts](#receipts)). If your bank is linked and already brought the charge in, there's nothing to review: it answers `matched_bank_expense`, and the receipt and the category you confirmed go onto the bank's expense. If the receipt comes first, the item leaves Review by itself once the bank reports the charge.
5. **Ask about duplicates.** If `add_expense` answers `possible_duplicate`, nothing was saved. Show the user the match and ask whether it's the same purchase. Only resubmit with `allow_duplicate: true` if they say it's a separate charge.
6. **One purchase, one expense.** An order confirmation, a shipping notice, a receipt and a card alert are often all the same purchase. Two charges with the same amount on the same day count as one unless the user says otherwise.
7. **Not paid yet stays off the balance.** An order or invoice that hasn't been paid (*"will be processed once payment is confirmed"*) goes in with `unpaid: true`. It counts as spending, but doesn't come off the bank balance. When the payment shows up (a transfer sent, a payment confirmation), call `mark_expense_paid` with the day it was paid.
8. **Fixed bills only when it clearly repeats.** Only `add_fixed_bill` when the email says the charge repeats (a subscription, a monthly plan, an auto-renewal) or the user asks for a fixed bill, and ask first. Anything else is a one-off for `add_expense`. A charge that matches an existing fixed bill is already counted, so don't add it as a separate expense. If its payment is confirmed, `mark_bill_paid` for that month with `paid_on`, so it comes off the bank balance.
9. **Match charges to fixed bills first.** Before adding anything that might repeat, the assistant calls `find_matching_fixed_bill` (`add_expense` checks too, and answers `matches_fixed_bill` without saving). The same amount as a bill is that bill's payment: it sends it with `fixed_bill_id`, and approving it on Review marks the month paid. A different amount, or a bill entered as an estimate, gets a question first (*"Update fixed bill Claude Pro from $30.00 to $29.40 and mark this month paid?"*); on Review you can approve it as that month's payment or **Replace** the bill's amount from that month on. A new subscription goes in with `is_subscription: true`, so approving it creates the fixed bill. Usage charges, API credits and top-ups go in with `is_subscription: false` and stay normal expenses. If unsure, it asks. Either way can be flipped later with `convert_expense_to_fixed_bill` or `unlink_fixed_bill`. When `list_fixed_bills` shows `possible_unlinked_expenses`, the assistant suggests merging them into the bill (`mark_bill_paid` with `expense_id`) instead of keeping both. `mark_bill_paid` with `expense_id` refuses a month another expense already paid, so a month is never counted twice. You can do the same yourself on **Spending**: **Make fixed bill** in an expense's ⋯ menu, or **Find subscriptions** to convert several at once; both use the same conversion as these tools.
10. **A payment that names its bill pays that bill.** An e-Transfer you sent with the message *"rent"* is the Rent bill being paid. The assistant finds it in `list_fixed_bills` and calls `mark_bill_paid` for that month, instead of adding an expense. If the amount differs from the bill, it tells you and offers `edit_fixed_bill`. If you have no Rent bill yet, it asks to add one (`add_fixed_bill`, Housing), then marks it paid. Money you *received* isn't a bill payment.
11. **New price? Ask, then change it from that month.** If a bill email shows a different amount (internet going from $85 to $95, say), tell the user the old and new amounts. Once they agree, call `edit_fixed_bill` with `from_month` set to that bill's month. Earlier months keep the old price.
12. **Bank balance is set, never subtracted.** When an alert states the balance of your main chequing account, the assistant calls `sync_bank_balance` with what the bank reports. When it names another account, it uses `update_account_balance`; for a statement, `record_statement` (see Accounts below). Charges dated before that day are already in the bank's number, so approving them from Review later won't take them off again. Don't also `add_expense` a charge just because a bank alert mentions it: the bill or receipt is what gets added.
13. **Edit and delete only when asked.** `edit_expense`, `delete_expense`, `edit_fixed_bill`, `edit_income` and `delete_income` are only for when the user explicitly asks or agrees to change a specific item. Find its id with `list_expenses`, `list_fixed_bills` or `list_income` and confirm which one first. They're marked destructive, so most apps ask permission before running them. So is every tool that replaces or removes something already saved (a balance, a statement, a receipt, a bill payment or link); only tools that add something new, or send it to Review, are not.
14. **Never invent anything.** Use amounts exactly as written, in dollars (`45.67`), dates as `YYYY-MM-DD` and months as `YYYY-MM`. If the email doesn't say, ask or skip it. Refunds aren't new expenses. Transfers between your own accounts and credit card or line of credit payments aren't expenses either: they're recorded with `record_transfer`.
15. **Say where it came from.** Pass a short `source` (sender and subject) with each `add_expense`, so the user can tell what it was when reviewing.

## Income

Money you received (an Interac e-Transfer someone sent you, a direct deposit or pay stub, a client paying you) is take-home, not spending. The assistant records it the same careful way as a charge:

1. **Look first.** It calls `list_income` for the dates involved, so a payment that's already in Take-home (or waiting on Review) isn't added again. It looks in any folder or label you point it to, not only your inbox (payments from one client are often filed together).
2. **Confirm with you.** *"DRIFT LANDSCAPING LTD sent you $1,450.00 on Oct 14 — add it as income?"* A friend paying you back, or money moved from your own account, isn't income: say so and it skips it (or uses `record_transfer` for your own accounts).
3. **`add_income` goes to review.** It sends who paid (`payer`), `amount`, `date`, an optional `label` for the Take-home page, a `source`, and the email itself as `receipt` (an e-Transfer notice has no attachment, so the email is the copy kept). Nothing counts until you approve it on **Review**.
4. **Approving adds it to Take-home and to your account.** It becomes a take-home entry for its month, with the email saved as its receipt (open or download it on Take-home or in Receipts), deposited into your primary chequing account, or the chequing or savings account the assistant named with `account_id`. Only deposits dated after your balance was last entered or reported change that balance, so adding January's pay in October never throws October's balance off.
5. **Duplicates.** The same amount on the same day, or an email already saved with other income, answers `possible_duplicate` without saving. A *"you have money waiting"* notice and its *"deposited"* confirmation are one payment.

6. **Pay stubs.** A pay stub email is income for its net pay (what was deposited), from your employer, on the pay date, with the pay stub PDF kept as the receipt. The pay stub and the bank's deposit alert for the same pay are one payment. A linked bank adds your regular pay by itself, so the assistant attaches the pay stub to it instead.

Only money that came **in** is income. An e-Transfer you sent is spending (`add_expense`), or a bill's payment (`mark_bill_paid`) when its message names the bill.

## Marking emails as added

Everything is saved the same way as before. In addition, when the assistant can label emails (Gmail labels, for example), it puts the label **Added to Budget** on each email once what it says is in Budget: an expense or income sent to Review, a receipt attached, a statement, a bill payment, a transfer or a balance recorded, or a duplicate you said is already there. It creates the label the first time. Emails it skipped, or that saved nothing, stay unlabelled, so you can see at a glance which emails are done, and a later run leaves labelled emails alone unless you ask. `add_expense` and `add_income` remind it with `email_label: "Added to Budget"` in their answer. Budget itself never reads or changes your email.

## Accounts and statements

Budget can hold several accounts: chequing accounts, credit cards and lines of credit, each with its institution, last four digits and balance. A credit card or line of credit balance is what you owe, so a higher balance means you owe more. You can add, edit, rename and delete them on the **Accounts** page; your old single bank balance became your first chequing account.

- **Leftover spend counts chequing only.** It's what your budget has left this month, held to what's in all your chequing accounts combined. Credit cards and lines of credit don't count, since you may carry a balance on purpose. If your chequing accounts are below zero overall, leftover spend and safe to spend are $0. The Overview, Report, CSV export and `list_accounts` all use the same number.
- **Statements.** For a statement email, the assistant calls `record_statement` with the institution, last four digits, closing date and closing balance (plus minimum payment, due date, credit limit and available credit when shown) and, if the email has it, the statement PDF as `pdf_base64`. The PDF is saved privately, like a receipt, so you can download it from the account on the Accounts page.
- **Matching.** The account is found by institution plus last four digits. If none matches, the assistant proposes a new one (named like *"RBC Credit card ••1234"*), which waits on the **Review** page with its statement until you approve it. Nothing is created before that. If two accounts could match, it asks you which.
- **Statements are snapshots.** A statement's balance is as of its closing date. It never replaces a newer balance (from a later low-balance alert, say), though its statement details are still saved. Recording the same statement twice changes nothing.
- **Balance alerts** that name an account go to `update_account_balance` with the balance, when it was true (`as_of`) and the `source`. An older balance never replaces a newer one.
- **Expenses come off the account that paid.** An expense paid from chequing lowers that account's balance; one on a credit card or line of credit adds to what you owe there. In Budget, **Add expense** asks *Paid from* whenever you have more than one account (nothing is picked for you), and on **Review** an AI item shows the account it was paid from. An item with no account (one sent before this, say) shows *Choose an account*: open **Edit**, pick it, then approve. Expenses saved before accounts existed came off your main chequing account. If the assistant recorded the wrong account, ask it to `edit_expense` with the right `account_id`, or edit the expense yourself.
- **Transfers aren't spending.** A credit card payment from chequing lowers your chequing balance and what you owe on the card. The assistant records it with `record_transfer`, never as an expense, so it's never counted twice. You can delete a transfer on the Accounts page.

## Receipts

Budget keeps a copy of each bill or receipt email, so your receipts live in one place: you can open and download them in Budget instead of digging through your email.

`add_expense` takes an optional `receipt`, and `attach_receipt` adds one to (or replaces the one on) a saved expense (`expense_id`), an item waiting for review (`pending_id`), or a fixed bill's payment for a month (`fixed_bill_id` and `month`; mark the bill paid first). A receipt is:

- **What it says**: `merchant`, `purchased_on`, `subtotal`, `tax`, `total`, `text`.
- **Which email it came from**: `email` with `message_id`, `subject`, `from` and `date`. Always send these.
- **One copy to keep**:
  - The email has a **PDF attachment** (the bill, invoice or receipt): send it as `pdf_base64`, with `pdf_filename`.
  - It has a **JPEG** of the receipt: send it as `image_jpeg_base64`.
  - It has **no attachment**: send the email itself as `email.html` (or `email.text` when it has no HTML). The email's body is only saved when there's no attachment.

Files are 3MB at most, and must be what they say (a PDF starts with `%PDF-`, a JPEG with its own marker). An email's HTML can be up to 1,000,000 characters and its text up to 200,000. Before saving an email, Budget removes scripts, forms, style blocks and remote images (tracking pixels), and shows it in a sandbox where nothing can run or load from the internet.

**Sending the same email twice is safe.** `attach_receipt` recognizes an email it already has (by `message_id`, or by the file's contents) and answers `already_attached` without saving anything. A different email or a new reading replaces the receipt; an item never has two. `add_expense` answers `possible_duplicate` when another expense or pending item already holds that receipt email.

**Other currencies and uploaded files.** A receipt can say which currency it's in (`currency`, e.g. `EUR`); the expense's own amount is always Canadian dollars, so the assistant asks what your card was charged. You can also upload any file as an expense's receipt yourself (⋯ → Add receipt file): Budget reads PDFs, photos and emails and offers the amount for you to confirm, and an assistant can read them later with `read_receipt`.

In Budget, receipts show next to the expense on **Spending**, the item on **Review**, the bill on **Fixed bills** (for the month it was paid) and in **Receipts**, with a link to open it (a paperclip for a photo, a page for a PDF, an envelope for an email) and one to download it. A receipt with details only shows a plain paperclip.

## Tools

| Tool | What it does | Changes data? |
| --- | --- | --- |
| `list_categories` | The categories Budget uses, with examples of what goes in each (`include_examples: false` for just the names) | No |
| `list_expenses` | Saved expenses and items waiting for review between two dates (default: the last 31 days), with their ids, the account each was paid from, and whether each is unpaid or has a receipt. A linked bank's charge with no receipt has the bank's own record (`bank_record`) until a real one is attached | No |
| `list_fixed_bills` | Fixed bills for a month (default: this month), with ids, whether each is marked paid or an estimate, its amount history, when it was last charged, and saved expenses that look like it but aren't linked | No |
| `find_matching_fixed_bill` | Which fixed bills a charge (`merchant`, `description`, `amount`, `date`) could be, with a score, the amount difference and a suggestion to show the user | No |
| `add_expense` | Sends a charge to Pending Review: `amount`, `date`, `merchant`, `category`, optional `description`, `source`, `unpaid`, `receipt`, `allow_duplicate`, `fixed_bill_id` (it's that bill's payment), `is_subscription`, `account_id` (the account it was paid from, confirmed with you; needed when you have more than one, otherwise it answers `needs_account`) | Adds to review only |
| `list_income` | Take-home entries and income waiting for review between two dates (default: the last 31 days), with who paid, the account and whether each has a receipt | No |
| `add_income` | Sends money you received to Pending Review: `amount`, `date`, `payer`, optional `label`, `account_id`, `source`, `receipt`, `allow_duplicate`. Approving makes it take-home and deposits it | Adds to review only |
| `edit_income` | Changes a take-home entry or income waiting for review: `id` (from `list_income`) plus only the fields that change (`amount`, `date`, `label`, `payer`, `account_id`). A new date moves a take-home entry to that month | Yes (destructive) |
| `delete_income` | Deletes a take-home entry the same way deleting it in Budget does, or takes income waiting for review off Review (like rejecting it): `id` | Yes (destructive) |
| `mark_expense_paid` | Marks an unpaid expense (or pending item) paid on `paid_on`, so it comes off the balance | Yes |
| `attach_receipt` | Adds or replaces a receipt on an expense (`expense_id`), pending item (`pending_id`) or fixed bill payment (`fixed_bill_id` + `month`): its details plus a JPEG, the email's PDF, or the email itself. The same email again answers `already_attached` | Yes (destructive) |
| `read_receipt` | What a saved expense's (`expense_id`) or pending item's (`pending_id`) receipt says: merchant, date, amounts, currency and text, including a PDF or file you uploaded in Budget. With `read_file: true` it reads the PDF, photo or email again with AI (one receipt scan; needs a paid plan that includes AI reading). It never changes anything | No |
| `sync_bank_balance` | Sets the bank balance (your primary chequing account) to what the bank reported: `balance` (negative when overdrawn), optional `source` | Yes (destructive) |
| `list_accounts` | Your accounts with ids, institutions, last four digits and balances now, accounts waiting for review (`include_proposed: false` to leave them out), net chequing and this month's leftover spend | No |
| `propose_account` | Proposes a new account (`type`, `institution`, `last_four`, optional `name`, `balance`, `as_of`, credit details). It goes to Pending Review; nothing is created until you approve it | Adds to review only |
| `update_account_balance` | Sets one account's balance (`account_id`, or `institution` plus `last_four`) with `as_of` and `source`. Never replaces a newer balance with an older one | Yes (destructive) |
| `record_statement` | Records a statement (`institution`, `last_four`, `closing_date`, `balance`, optional minimum payment, due date, limit, available credit, `pdf_base64`). Proposes a new account for review when none matches. The same statement twice changes nothing | Yes (destructive) |
| `record_transfer` | Records money moved between two accounts (`from_account_id`, `to_account_id`, `amount`, `date`), like a credit card payment. Never an expense | Yes |
| `add_fixed_bill` | Adds a monthly bill: `name`, `category`, `amount`, optional `due_day`, `start_month`, `merchant`, `match_keywords`, `is_estimate` | Yes |
| `edit_fixed_bill` | Changes a bill from `from_month` on: `amount`, `name`, `category`, `due_day` | Yes (destructive) |
| `mark_bill_paid` | Marks a fixed bill paid for a `month`. With `paid_on` it comes off the balance; with `expense_id` it merges that saved expense into the bill so it counts once (`update_amount: true` also takes its amount) | Yes (destructive) |
| `convert_expense_to_fixed_bill` | Makes a saved expense (`expense_id`) a fixed bill, linked as its first paid month, or marks a pending item (`pending_id`) a subscription | Yes (destructive) |
| `unlink_fixed_bill` | Makes a linked or converted charge a normal expense again; the bill stays | Yes (destructive) |
| `edit_expense` | Changes a saved expense or an item waiting for review: `id` plus only the fields that change (`amount`, `date`, `merchant`, `description`, `category`, `account_id`) | Yes (destructive) |
| `delete_expense` | Deletes a saved expense (the same way deleting it in Budget does) or rejects an item waiting for review: `id` | Yes (destructive) |

## Examples

**A gas receipt.** The assistant finds an email from Shell for $45.67 on October 20. It checks `list_expenses` for Oct 20 (nothing matching), then asks: *"Shell, $45.67 on Oct 20 — Transportation, paid from your RBC Visa or Chequing?"* (it only asks about the account because you have more than one). You say *"Transportation, the Visa"*. It calls `add_expense` with `category: "Transportation"`, the Visa's `account_id`, the receipt's total and text, the email itself as `receipt.email` (Shell's email has no attachment), and `source: "receipts@shell.ca: Your receipt"`, and tells you it's waiting for you on the Review page.

**A bill with a PDF.** Your Rogers bill email has the bill attached as a PDF, and your Internet fixed bill is already marked paid for October. The assistant calls `attach_receipt` with `fixed_bill_id`, `month: "2026-10"`, the bill's amounts, `email` (its message id, subject, sender, date) and `pdf_base64`. The PDF shows next to Internet on Fixed bills, ready to open or download. If it runs again tomorrow and finds the same email, `attach_receipt` answers `already_attached` and nothing changes.

**An Amazon order and its shipping email.** The order confirmation for $62.10 on October 12 goes in as above. Later the assistant finds the "Your order has shipped" email for the same $62.10. `add_expense` answers `possible_duplicate`, matching the item already waiting for review. The assistant asks whether it's the same order; you say yes, and nothing more is added. If you'd bought the same thing twice that day, you'd say so and it would resubmit with `allow_duplicate: true`.

**An order you haven't paid yet.** An email says *"Your order has been received and will be processed once payment is confirmed"* for $250. The assistant adds it with `unpaid: true`. You approve it, and it shows *Not paid yet* without touching your bank balance. A few days later the assistant finds your e-Transfer for it and calls `mark_expense_paid` with that day, and from then on it comes off the balance.

**A subscription and a price change.** A Google Play email says your Google AI Pro subscription *"continues and you've been charged"* $28.34. Nothing in `list_fixed_bills` matches, so the assistant asks: *"Google AI Pro looks monthly. Add it as a fixed bill for $28.34?"* Next month, your internet bill email shows $95.00 where your fixed bill says $85.00. The assistant asks *"Your internet went up from $85.00 to $95.00 — update it from November?"*. On a yes, it calls `edit_fixed_bill` with `from_month: "2026-11"` and `amount: 95`.

**Rent by e-Transfer.** You send your landlord $1,500 by e-Transfer with the message *"rent"*. The assistant finds your Rent fixed bill ($1,500, Housing) and calls `mark_bill_paid` for October, so it's ticked off on Budget's bills. Nothing is added as an expense, because rent is already counted as a fixed bill.

**A client paying you by e-Transfer.** Your *Drift* label holds a year of *"DRIFT LANDSCAPING LTD sent you $…"* emails from Interac. The assistant calls `list_income` for the year, then asks you to confirm the payments it found. For each one you OK, it calls `add_income` with `payer: "DRIFT LANDSCAPING LTD"`, the amount and date from the email, and the email itself as `receipt.email`. They wait on Review; once approved, each is take-home for its month with its email saved as the receipt. If it runs again later, the same emails answer `possible_duplicate` and nothing is added twice.

**A bank low-balance alert.** Your bank emails *"Your chequing balance is $412.08."* The assistant calls `sync_bank_balance` with `balance: 412.08`. Budget's bank balance becomes $412.08, and expenses paid from it dated that day or later come off it as they're added. It doesn't add the charges the alert mentions as new expenses.

**A credit card statement.** An RBC email says your Visa ending in 1234 closed October 15 with a new balance of $842.19, minimum payment $25.00 due November 8, and attaches the PDF. The assistant calls `record_statement`. You have that card, so its balance becomes $842.19 owed as of October 15, the due date and minimum payment show on the Accounts page, and the PDF is there to download. If you didn't have it yet, *"RBC Credit card ••1234"* would wait on the Review page instead. Then it finds your $842.19 payment from chequing on October 30 and calls `record_transfer`: chequing goes down, the card's balance goes down, and nothing is added as spending.

**A delete you asked for.** You say *"Delete the Shell charge from Tuesday."* The assistant calls `list_expenses` for that day, finds the Shell expense, confirms *"The $45.67 Shell expense on Oct 20?"*, and only after you say yes calls `delete_expense` with its id.
