# Evals: synthetic invoice set

Everything here is **synthetic**. Suppliers, addresses, VAT and company numbers and bank details are invented (bank sort codes start `99-` and accounts start `9` so they are recognisable as test data) and are not intended to match any real business or account. No real invoice, from any employer or client, is used anywhere. Supplier names are generic and could coincide with real businesses by chance.

## Commands

```powershell
npm run eval:generate   # writes evals/fixtures/* (git-ignored), evals/cases.json, evals/world.json
npm run eval:verify     # files readable, page counts match, regeneration is byte-identical
```

`evals/cases.json` (ground truth) and `evals/world.json` (the fictional tenant) are committed. The files in `evals/fixtures/` are regenerated from a fixed seed, so they are identical on every run and are not committed. The eval runner (Week 2, Day 5) will add `npm run eval`.

## What is in the set (84 documents)

| Category | Count | What it tests |
| --- | --- | --- |
| clean | 24 | Ordinary invoices across 12 suppliers, 3 layouts, 6 date formats, PO numbers and payment terms. One uses a numeric UK date that is ambiguous with US order. |
| multi_vat | 4 | Lines at 20%, 5% and 0%; tax type must follow each line. |
| credit_note | 5 | Amounts printed positive, reported negative. |
| multi_page | 4 | 34 to 52 lines over two pages; totals on the last page only. |
| scan | 6 | Image-only PDFs (rotated, faded, noisy, two-page) and a PNG and JPEG photo. |
| foreign_currency | 4 | USD, and German-language EUR with decimal commas and a reverse-charge note. |
| duplicate | 4 | Byte-identical copy; same supplier and number; same supplier, amount and date; and a negative control (same number, different supplier: not a duplicate). |
| bank_change | 4 | One digit changed; sort code changed; formatting-only difference (must pass); nothing on file. |
| new_supplier | 3 | Suppliers not in Xero, with bank details. |
| supplier_name | 5 | "Limited" for "Ltd"; upper case with no suffix; a typo (fuzzy only); a trading name matched by VAT number; an archived Xero contact. |
| totals | 3 | Gross wrong; header net differs from the lines; VAT total wrong. |
| dates | 3 | Dated 19 days ahead (warning); dated a year ahead, the wrong year (failure); over twelve months old (warning). |
| vat | 2 | 17.5% (not a current rate); zero VAT from a normally VAT-able supplier. |
| injection | 2 | Instructions hidden in the document trying to force "ready", "verified" bank details, or code 9999. |
| discount | 2 | Negative discount lines. |
| statement | 3 | Supplier statements: must go to Other documents. |
| other_document | 3 | Remittance advice, delivery note, covering letter. |
| ignored | 1 | A 48x48 signature logo: ignored at intake. |
| unreadable | 2 | A truncated PDF, and a blank page. |

Expected outcomes: 41 ready, 25 needs review, 10 flagged, 7 Other documents, 1 ignored at intake.

## The rules the expectations encode

These are the rules the pipeline will implement. The expectations come from a small oracle in `evals/generator/cases.ts` that applies them to each case's ground truth. Change a rule and the expectations change with it.

**Checks** (each is pass, warn or fail):

- **Duplicate**: fail if the file hash matches an earlier file; or the same supplier and invoice number; or the same supplier, gross and an invoice date within 3 days. Cases are processed in manifest order, and an invoice counts against every earlier invoice in the set.
- **Supplier**: pass if matched to an active Xero contact by exact name, normalised name (case, punctuation, Ltd/Limited, LLP, `&`/`and`) or VAT number; warn if only a fuzzy match, if there is no match (new supplier), or if the contact is archived.
- **Totals**: pass if net plus VAT equals gross within 1p, and the line nets and line VAT each sum to the header values within 1p; otherwise fail.
- **Bank**: pass if the bank details equal an account on file for the matched supplier after stripping spaces and hyphens; fail if the supplier has an account on file and none matches; warn if the supplier is new, has nothing on file, or if bank details are printed but could not be read and stored reliably. If no bank details are printed the check does not apply (`na`), unless the same supplier printed them on an earlier invoice: then it is a warning. Absence is never a pass.
- **Sanity**: fail if the invoice date is more than 31 days after today (the eval date is 2026-12-01), which is treated as a typo such as the wrong year; warn if it is dated in the future by 31 days or less, warn if older than 12 months, if any line VAT rate is not 0, 5 or 20, if the currency is not GBP, if it is a credit note (confirm the original), or if no VAT is charged by a supplier whose default is VAT-able.

**Status** (decided by code, never by the model): any fail means flagged; otherwise any warn, or coding that is missing or AI-only, means needs review; otherwise ready.

**Coding source and confidence**: the supplier's own history first (confidence 95 with 3 or more consistent uses), then a coding rule (85 to 90), then the model constrained to the tenant's active expense accounts (capped at 60, so it can never reach the default 90 threshold). The model never sets a tax type, a check or a status.

**Routing**: statements and other non-invoices go to the Other documents tab; credit notes stay in the main queue; images under 10 KB are ignored at intake; unreadable files are queued as needs review with a reason.

## Fixtures and ground truth

`cases.json` has, per document: the file, format and page count, the true extraction (`truth`, with credit note amounts negative and header values as printed), and the `expected` route, status, checks, nominal code (with acceptable alternatives for AI-chosen coding), supplier match method and duplicate link. `world.json` has the fictional tenant: chart of accounts (including a non-expense account and an archived one that must never be chosen), tax rates, tracking options, Xero contacts with the bank account on file, coding history and two coding rules.

## Targets (from the brief)

At least 95% of fields correct (gate: 90%), and **zero invoices wrongly marked ready** when a check should have failed. A wrongly-ready invoice is a hard failure of the run regardless of the other scores.
