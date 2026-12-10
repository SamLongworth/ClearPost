import type { Metadata } from "next";
import Link from "next/link";
import { Chip } from "@/components/ui/Chip";
import { Table, TableScroll, Td, Th } from "@/components/ui/Table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { createClient } from "@/lib/supabase/server";
import { requireModule } from "@/lib/tenancy/entitlements";

export const metadata: Metadata = { title: "Suppliers" };

const LIMIT = 2000;

function Status({ value }: { value: string | boolean }) {
  const active = value === true || value === "ACTIVE";
  return <Chip tone={active ? "ready" : "neutral"}>{active ? "Active" : value === false ? "Archived" : String(value).charAt(0) + String(value).slice(1).toLowerCase()}</Chip>;
}

function Empty({ cols }: { cols: number }) {
  return (
    <tr>
      <td colSpan={cols} className="px-4 py-6 text-muted">
        Nothing synced yet. <Link href="/payables">Connect Xero</Link> from Overview, then the first sync fills this list.
      </td>
    </tr>
  );
}

export default async function SuppliersPage() {
  const ctx = await requireModule("ap");
  const supabase = await createClient();

  const [suppliers, accounts, taxRates, tracking] = await Promise.all([
    supabase
      .from("suppliers")
      .select("id, name, is_supplier, is_customer, default_nominal, default_tax_type, active")
      .eq("tenant_id", ctx.tenant.id)
      .or("is_supplier.eq.true,is_customer.eq.false")
      .order("name")
      .limit(LIMIT),
    supabase
      .from("nominal_accounts")
      .select("id, code, name, type, tax_type, status")
      .eq("tenant_id", ctx.tenant.id)
      .order("code", { nullsFirst: false })
      .limit(LIMIT),
    supabase.from("tax_rates").select("id, name, tax_type, effective_rate, status").eq("tenant_id", ctx.tenant.id).order("name"),
    supabase
      .from("tracking_options")
      .select("id, category_name, option_name, option_status")
      .eq("tenant_id", ctx.tenant.id)
      .order("category_name")
      .order("option_name"),
  ]);

  const s = suppliers.data ?? [];
  const a = accounts.data ?? [];
  const t = taxRates.data ?? [];
  const o = tracking.data ?? [];

  return (
    <div className="flex flex-col gap-5 px-8 py-6">
      <div>
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">Suppliers</h1>
        <p className="mb-0 mt-1 text-muted">Suppliers, nominal codes, tax rates and tracking synced from Xero. Edit them in Xero.</p>
      </div>
      <div className="overflow-hidden rounded-panel border border-line bg-surface">
        <Tabs defaultValue="suppliers">
          <TabsList label="Reference data">
            <TabsTrigger value="suppliers" count={s.length}>
              Suppliers
            </TabsTrigger>
            <TabsTrigger value="nominal" count={a.length}>
              Nominal codes
            </TabsTrigger>
            <TabsTrigger value="tax" count={t.length}>
              Tax rates
            </TabsTrigger>
            <TabsTrigger value="tracking" count={o.length}>
              Tracking
            </TabsTrigger>
          </TabsList>

          <TabsContent value="suppliers">
            <TableScroll>
              <Table minWidth={720}>
                <thead>
                  <tr>
                    <Th>Supplier</Th>
                    <Th>Default nominal</Th>
                    <Th>Default tax</Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {s.length === 0 ? <Empty cols={4} /> : null}
                  {s.map((r) => (
                    <tr key={r.id}>
                      <Td className="font-medium">{r.name}</Td>
                      <Td mono>{r.default_nominal ?? ""}</Td>
                      <Td mono>{r.default_tax_type ?? ""}</Td>
                      <Td>
                        <Status value={r.active} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </TableScroll>
          </TabsContent>

          <TabsContent value="nominal">
            <TableScroll>
              <Table minWidth={720}>
                <thead>
                  <tr>
                    <Th>Code</Th>
                    <Th>Name</Th>
                    <Th>Type</Th>
                    <Th>Tax type</Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {a.length === 0 ? <Empty cols={5} /> : null}
                  {a.map((r) => (
                    <tr key={r.id}>
                      <Td mono>{r.code ?? ""}</Td>
                      <Td>{r.name}</Td>
                      <Td className="text-ink-secondary">{r.type ?? ""}</Td>
                      <Td mono>{r.tax_type ?? ""}</Td>
                      <Td>
                        <Status value={r.status} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </TableScroll>
          </TabsContent>

          <TabsContent value="tax">
            <TableScroll>
              <Table minWidth={600}>
                <thead>
                  <tr>
                    <Th>Name</Th>
                    <Th>Tax type</Th>
                    <Th numeric>Rate</Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {t.length === 0 ? <Empty cols={4} /> : null}
                  {t.map((r) => (
                    <tr key={r.id}>
                      <Td>{r.name}</Td>
                      <Td mono>{r.tax_type}</Td>
                      <Td numeric>{r.effective_rate === null ? "" : `${Number(r.effective_rate).toFixed(2)}%`}</Td>
                      <Td>
                        <Status value={r.status} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </TableScroll>
          </TabsContent>

          <TabsContent value="tracking">
            <TableScroll>
              <Table minWidth={600}>
                <thead>
                  <tr>
                    <Th>Category</Th>
                    <Th>Option</Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {o.length === 0 ? <Empty cols={3} /> : null}
                  {o.map((r) => (
                    <tr key={r.id}>
                      <Td className="text-ink-secondary">{r.category_name}</Td>
                      <Td>{r.option_name}</Td>
                      <Td>
                        <Status value={r.option_status} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </TableScroll>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
