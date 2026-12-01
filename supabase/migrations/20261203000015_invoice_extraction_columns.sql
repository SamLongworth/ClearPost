-- Fields the extraction and checks pipeline writes onto invoices.

alter table public.invoices
  add column po_number         text,
  add column payment_terms     text,
  add column supplier_address  text,
  add column vat_number        text,
  add column company_number    text,
  add column page_count        smallint check (page_count is null or page_count > 0),
  add column supplier_match    jsonb,     -- { method: exact|normalised|vat_number|fuzzy|none, candidate: ... }
  add column coding_source     text check (coding_source is null or coding_source in ('history', 'rule', 'ai', 'manual')),
  add column coding_confidence smallint check (coding_confidence is null or coding_confidence between 0 and 100);

-- Whole pence are too coarse: most invoices cost well under 1p to read.
alter table public.invoices alter column cost_pence type numeric(9,4);
