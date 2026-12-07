"use client";

import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { CheckIndicator } from "@/components/ui/CheckIndicator";
import { Chip } from "@/components/ui/Chip";
import { Table, TableScroll, Td, Th, TotalTd } from "@/components/ui/Table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { formatAmount, formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { totals, type QueueRow } from "../queue";
import { DEPARTMENT_FILTERS, type DepartmentFilter } from "@/modules/approvals/labels";
import { UploadInvoiceDialog } from "./UploadInvoiceDialog";
import { STATUS_DISPLAY } from "../status";

const TABS = [
  { value: "all", label: "All", match: () => true },
  { value: "needs_review", label: "Needs review", match: (r: QueueRow) => r.status === "needs_review" },
  { value: "ready", label: "Ready to post", match: (r: QueueRow) => r.status === "ready" },
  { value: "flagged", label: "Flagged", match: (r: QueueRow) => r.status === "flagged" },
  { value: "failed", label: "Failed", match: (r: QueueRow) => r.status === "failed" },
  { value: "posted", label: "Posted", match: (r: QueueRow) => r.status === "posted" },
  // Only search results can include rejected invoices; the tab appears when there are some.
  { value: "rejected", label: "Rejected", match: (r: QueueRow) => r.status === "rejected" },
] as const;

type SortKey = "supplier" | "ref";
type Sort = { key: SortKey; dir: "asc" | "desc" } | null;
const collator = new Intl.Collator("en-GB", { numeric: true, sensitivity: "base" });

const features = tableFeatures({});
const helper = createColumnHelper<typeof features, QueueRow>();

const NUMERIC = new Set(["net", "vat", "gross", "conf"]);

export function ReviewQueue({ rows, subtitle, kpis, canUpload, query }: { rows: QueueRow[]; subtitle: string; kpis: ReactNode; canUpload: boolean; query: string | null }) {
  const [tab, setTab] = useState<string>("all");
  const [sort, setSort] = useState<Sort>(null);
  const [dept, setDept] = useState<"all" | DepartmentFilter>("all");
  const [selected, setSelected] = useState<Set<string>>(() => new Set(rows.filter((r) => r.status === "ready").map((r) => r.id)));

  const visible = useMemo(() => {
    const shown = rows.filter(TABS.find((t) => t.value === tab)!.match).filter((r) => dept === "all" || r.department?.filter === dept);
    if (!sort) return shown; // newest first, as loaded
    const value = (r: QueueRow) => (sort.key === "supplier" ? r.supplier : r.ref);
    const sign = sort.dir === "asc" ? 1 : -1;
    return [...shown].sort((a, b) => sign * collator.compare(value(a), value(b)));
  }, [rows, tab, dept, sort]);

  // Click a sortable header: A to Z, then Z to A, then back to newest first.
  const cycleSort = (key: SortKey) => setSort((prev) => (prev?.key !== key ? { key, dir: "asc" } : prev.dir === "asc" ? { key, dir: "desc" } : null));
  const sortHeader = (key: SortKey, label: string) => (
    <button type="button" onClick={() => cycleSort(key)} className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 font-medium text-inherit">
      {label}
      <span aria-hidden="true" className="text-[10px] text-on-frame-muted">
        {sort?.key === key ? (sort.dir === "asc" ? "▲" : "▼") : "↕"}
      </span>
    </button>
  );
  const ariaSort = (id: string) => (sort?.key === id ? (sort.dir === "asc" ? "ascending" : "descending") : id === "supplier" || id === "ref" ? "none" : undefined);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const columns = useMemo(
    () =>
      helper.columns([
        helper.display({
          id: "select",
          header: () => <span className="sr-only">Select</span>,
          cell: ({ row }) => (
            <input
              type="checkbox"
              checked={selected.has(row.original.id)}
              onChange={() => toggle(row.original.id)}
              aria-label={`Select ${row.original.ref || "invoice"} from ${row.original.supplier}`}
              className="m-0 accent-accent"
            />
          ),
        }),
        helper.display({
          id: "supplier",
          header: () => sortHeader("supplier", "Supplier"),
          cell: ({ row }) => (
            <Link href={`/review-queue/${row.original.id}`} className="font-medium text-ink hover:text-accent">
              {row.original.supplier}
            </Link>
          ),
        }),
        helper.display({ id: "ref", header: () => sortHeader("ref", "Invoice"), cell: ({ row }) => row.original.ref }),
        helper.display({ id: "received", header: "Received", cell: ({ row }) => formatDateTime(row.original.receivedAt) }),
        helper.display({ id: "due", header: "Due", cell: ({ row }) => (row.original.dueDate ? formatDate(row.original.dueDate) : "-") }),
        helper.display({ id: "net", header: "Net", cell: ({ row }) => formatAmount(row.original.net) }),
        helper.display({ id: "vat", header: "VAT", cell: ({ row }) => formatAmount(row.original.vat) }),
        helper.display({ id: "gross", header: "Gross", cell: ({ row }) => formatAmount(row.original.gross) }),
        helper.display({ id: "nominal", header: "Nominal", cell: ({ row }) => row.original.nominal ?? "" }),
        helper.display({
          id: "checks",
          header: "Checks",
          cell: ({ row }) =>
            row.original.checks.length ? (
              <CheckIndicator results={row.original.checks} label={row.original.checkLabel ?? `${row.original.checks.filter((c) => c === "pass").length} of ${row.original.checks.length} passed`} />
            ) : (
              <span className="text-[12px] text-muted">Not checked yet</span>
            ),
        }),
        helper.display({ id: "conf", header: "Conf.", cell: ({ row }) => (row.original.confidence === null ? "" : `${row.original.confidence}%`) }),
        helper.display({
          id: "approver",
          header: "Approver",
          cell: ({ row }) =>
            row.original.department ? (
              <span className="flex flex-col items-start gap-0.5">
                <Chip tone={row.original.department.tone}>{row.original.department.text}</Chip>
                {row.original.approver ? <span>{row.original.approver}</span> : null}
              </span>
            ) : (
              (row.original.approver ?? "-")
            ),
        }),
        helper.display({
          id: "status",
          header: "Status",
          cell: ({ row }) => {
            const s = STATUS_DISPLAY[row.original.status];
            return <Chip tone={s.tone}>{s.label}</Chip>;
          },
        }),
      ]),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sortHeader reads `sort`, listed here
    [selected, sort],
  );

  const table = useTable({ features, columns, data: visible });

  const t = totals(visible);
  const selectedReady = rows.filter((r) => selected.has(r.id) && r.status === "ready");
  const selectedGross = totals(selectedReady).gross;
  const count = (match: (r: QueueRow) => boolean) => rows.filter(match).length;

  const cellClass = (id: string) =>
    id === "ref" || id === "received" || id === "nominal"
      ? "font-mono text-[12px] text-ink-secondary whitespace-nowrap"
      : id === "due" || id === "approver"
        ? "text-ink-secondary whitespace-nowrap"
        : id === "vat" || id === "conf"
          ? "text-muted"
          : id === "gross"
            ? "font-medium"
            : id === "select"
              ? "w-5"
              : id === "supplier"
                ? "whitespace-nowrap"
                : "";

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">Review queue</h1>
          <p className="mb-0 mt-1 text-muted">{subtitle}</p>
        </div>
        <div className="flex gap-2">
          <UploadInvoiceDialog disabled={!canUpload} disabledReason="Viewers cannot upload invoices." />
          <Button variant="primary" disabled title="Posting to Xero is not available yet.">
            Post {selectedReady.length} to Xero
          </Button>
        </div>
      </div>

      {kpis}

      <div className="overflow-hidden rounded-panel border border-line bg-surface">
        <Tabs value={tab} onValueChange={setTab}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pr-4">
            <TabsList label="Invoice status" bordered={false}>
              {TABS.filter((tb) => tb.value !== "rejected" || count(tb.match) > 0).map((tb) => (
                <TabsTrigger key={tb.value} value={tb.value} count={count(tb.match)}>
                  {tb.label}
                </TabsTrigger>
              ))}
            </TabsList>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-1.5 pl-4">
            <form role="search" aria-label="Find invoices" method="get" action="/review-queue" className="flex items-center gap-2">
              <label className="sr-only" htmlFor="queue-search">
                Supplier or invoice number
              </label>
              <input
                id="queue-search"
                type="search"
                name="q"
                defaultValue={query ?? ""}
                maxLength={100}
                placeholder="Supplier or invoice number"
                className="h-(--h-button-sm) w-[240px] max-w-full rounded-control border border-line-strong bg-surface px-2 text-ink placeholder:text-muted"
              />
              <Button type="submit" size="sm">
                Search
              </Button>
              {query ? (
                <Link href="/review-queue" className="whitespace-nowrap text-[12px]">
                  Clear search
                </Link>
              ) : null}
            </form>
            <label className="flex items-center gap-2 text-[12px] text-muted">
              Department approval
              <select
                value={dept}
                onChange={(e) => setDept(e.target.value as "all" | DepartmentFilter)}
                className="h-(--h-select) rounded-control border border-line-strong bg-surface px-1.5 font-medium text-ink"
              >
                {DEPARTMENT_FILTERS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            </div>
          </div>
          <TabsContent value={tab}>
            <TableScroll>
              <Table minWidth={1240}>
                <thead>
                  {table.getHeaderGroups().map((group) => (
                    <tr key={group.id}>
                      {group.headers.map((header) => (
                        <Th key={header.id} tone="dark" aria-sort={ariaSort(header.column.id)} numeric={NUMERIC.has(header.column.id)} className={header.column.id === "select" ? "w-5" : ""}>
                          {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                        </Th>
                      ))}
                    </tr>
                  ))}
                </thead>
                <tbody>
                  {visible.length === 0 ? (
                    <tr>
                      <td colSpan={13} className="px-4 py-6 text-muted">
                        {query ? `No invoices match "${query}" in this view.` : "No invoices in this view."}
                      </td>
                    </tr>
                  ) : null}
                  {table.getRowModel().rows.map((row) => (
                    <tr key={row.original.id} className="hover:bg-page">
                      {row.getAllCells().map((cell) => (
                        <Td key={cell.id} comfortable numeric={NUMERIC.has(cell.column.id)} className={cellClass(cell.column.id)}>
                          <table.FlexRender cell={cell} />
                        </Td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <TotalTd colSpan={5}>Total, {visible.length} invoices shown</TotalTd>
                    <TotalTd numeric>{formatAmount(t.net)}</TotalTd>
                    <TotalTd numeric>{formatAmount(t.vat)}</TotalTd>
                    <TotalTd numeric>{formatAmount(t.gross)}</TotalTd>
                    <TotalTd colSpan={5} />
                  </tr>
                </tfoot>
              </Table>
            </TableScroll>
          </TabsContent>
        </Tabs>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-subtle px-4 py-3 text-muted">
          <span>
            {selectedReady.length
              ? `${selectedReady.length} ready ${selectedReady.length === 1 ? "invoice" : "invoices"} selected. ${formatMoney(selectedGross)} gross, posts as draft bills. `
              : "No ready invoices selected. "}
            Preparer and approver are logged to the second.
          </span>
          <span>
            Showing {visible.length} of {rows.length}
          </span>
        </div>
      </div>
    </>
  );
}
