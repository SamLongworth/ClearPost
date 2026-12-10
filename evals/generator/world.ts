// The fictional tenant the eval set runs against: a chart of accounts, tax rates, tracking,
// Xero contacts with verified bank accounts, coding history and one coding rule.
import type { World, WorldSupplier } from "./types.ts";

export const EVAL_TODAY = "2026-12-01";

/** Items a supplier typically bills: [description, min unit price, max unit price, max quantity, vat rate]. */
export type Item = readonly [string, number, number, number, number];

export type SupplierDef = WorldSupplier & { prefix: string; items: Item[]; hasHistory: boolean };

const S = (
  key: string,
  name: string,
  address: string,
  vat: string | null,
  company: string | null,
  nominal: string | null,
  taxType: string | null,
  bank: [string, string] | null,
  prefix: string,
  items: Item[],
  opts: { active?: boolean; hasHistory?: boolean } = {},
): SupplierDef => ({
  id: `sup-${key}`,
  xero_contact_id: `xero-${key}`,
  name,
  address,
  tax_number: vat,
  company_number: company,
  default_nominal: nominal,
  default_tax_type: taxType,
  active: opts.active ?? true,
  bank: bank ? { sort_code: bank[0], account_number: bank[1] } : null,
  prefix,
  items,
  hasHistory: opts.hasHistory ?? nominal !== null,
});

export const SUPPLIERS: SupplierDef[] = [
  S("brightwell", "Brightwell Packaging Ltd", "Unit 4, Marsh Lane Industrial Estate, Wakeford XX1 4AB", "GB 901 2345 61", "09123401", "5010", "INPUT2", ["99-01-01", "90010001"], "BP-", [
    ["Corrugated cartons 400x300x200 (box of 50)", 38, 52, 40, 20],
    ["Packing tape 48mm clear (pack of 36)", 21, 29, 20, 20],
    ["Bubble wrap roll 500mm x 50m", 14, 19, 12, 20],
    ["Void fill paper 70gsm (box)", 24, 33, 10, 20],
    ["Pallet wrap 450mm (pack of 6)", 32, 41, 10, 20],
  ]),
  S("calder", "Calder Valley Energy", "Energy House, Mill Street, Calderbridge XX2 8DE", "GB 902 3456 72", "09234502", "7200", "INPUT2", ["99-01-02", "90010002"], "CVE-", [
    ["Electricity supply, meter MPAN 2000012345, standing charge", 85, 140, 1, 20],
    ["Electricity supply, day units (kWh)", 0.24, 0.31, 3200, 20],
    ["Electricity supply, night units (kWh)", 0.12, 0.17, 1800, 20],
    ["Climate change levy", 18, 42, 1, 20],
    ["Gas supply, reduced rate element (kWh)", 0.04, 0.07, 6000, 5],
  ]),
  S("marlowe", "Marlowe Office Supplies", "88 Fenwick Road, Marlow Bridge XX3 2FG", "GB 903 4567 83", "09345603", "7500", "INPUT2", ["99-01-03", "90010003"], "MO-", [
    ["A4 copier paper 80gsm (box of 5 reams)", 17, 24, 30, 20],
    ["Ballpoint pens, blue (box of 50)", 8, 12, 10, 20],
    ["Ring binders A4, assorted (pack of 10)", 13, 18, 10, 20],
    ["Toner cartridge, black, high yield", 62, 88, 6, 20],
    ["Postage stamps, 1st class (book of 12)", 12, 15, 10, 0],
    ["Desk calendar 2027", 6, 9, 8, 0],
  ]),
  S("ashgrove", "Ashgrove Facilities Management", "Unit 9, Riverside Park, Ashgrove XX4 2XX", "GB 904 5678 94", "09456704", "7300", "INPUT2", ["99-01-04", "90010004"], "AFM-", [
    ["Monthly cleaning contract", 2400, 3400, 1, 20],
    ["Additional deep clean, per unit", 260, 480, 4, 20],
    ["Window cleaning, quarterly", 190, 260, 1, 20],
    ["Washroom consumables restock", 85, 140, 2, 20],
  ]),
  S("tideway", "Tideway Software Ltd", "4th Floor, 12 Quay Street, Tideway XX5 6HJ", "GB 905 6789 05", "09567805", "7600", "INPUT2", ["99-01-05", "90010005"], "TS-", [
    ["Team subscription, monthly (per seat)", 18, 32, 25, 20],
    ["Priority support add-on", 90, 150, 1, 20],
    ["API usage overage", 40, 120, 1, 20],
    ["Annual licence renewal", 480, 1200, 1, 20],
  ]),
  S("pennine", "Pennine Print & Design", "The Old Chapel, High Street, Pennine End XX6 3KL", "GB 906 7890 16", "09678906", "7510", "INPUT2", ["99-01-06", "90010006"], "PPD-", [
    ["Business cards, 500, matt laminated", 38, 56, 6, 20],
    ["A5 flyers, 2000, double sided", 110, 190, 4, 20],
    ["Roll-up banner, 850mm", 48, 72, 4, 20],
    ["Annual report, 24pp, 250 copies", 620, 980, 1, 20],
    ["Artwork and design time (hours)", 45, 65, 12, 20],
  ]),
  S("lowther", "Lowther Insurance Brokers", "2 Castle Gate, Lowther XX7 4MN", "GB 907 8901 27", "09789007", "7700", "EXEMPTINPUT", ["99-01-07", "90010007"], "LIB-", [
    ["Commercial combined policy, annual premium", 1800, 3200, 1, 0],
    ["Employers' liability, annual premium", 420, 880, 1, 0],
    ["Policy adjustment, mid-term", 60, 240, 1, 0],
  ]),
  S("northfield", "Northfield Fleet Services", "Depot Road, Northfield XX8 1PQ", "GB 908 9012 38", "09890108", "8000", "INPUT2", ["99-01-08", "90010008"], "NFS-", [
    ["Van service, 12,000 mile, labour", 140, 210, 3, 20],
    ["Brake pads, front axle set", 62, 98, 4, 20],
    ["Tyres 205/65 R16, fitted", 78, 104, 8, 20],
    ["MOT test, Class 7", 55, 65, 4, 0],
    ["Diagnostics, per hour", 70, 90, 4, 20],
  ]),
  S("stonebridge", "Stonebridge Couriers", "Hangar 3, Airfield Way, Stonebridge XX9 5RS", "GB 909 0123 49", "09901209", "7400", "INPUT2", ["99-01-09", "90010009"], "SC-", [
    ["Next day delivery, parcel under 10kg", 6, 11, 60, 20],
    ["Pallet delivery, 24 hour", 38, 64, 12, 20],
    ["International parcel, EU zone 1", 14, 24, 10, 20],
    ["Fuel surcharge", 12, 40, 1, 20],
  ]),
  S("quayside", "Quayside Telecom Ltd", "Telecom House, Harbour Row, Quayside XX10 7TU", "GB 910 1234 50", "09012310", null, null, ["99-01-10", "90010010"], "QT-", [
    ["Business broadband, monthly", 45, 85, 1, 20],
    ["Mobile plan, 10GB (per line)", 12, 22, 14, 20],
    ["Static IP address, monthly", 8, 14, 1, 20],
    ["Call charges, itemised", 22, 95, 1, 20],
  ], { hasHistory: false }),
  S("harrow", "Harrow & Finch LLP", "17 Chancery Court, Harrowby XX11 8VW", "GB 911 2345 61", "OC301234", null, "INPUT2", ["99-01-11", "90010011"], "HF-", [
    ["Professional fees: contract review (partner, hours)", 280, 340, 6, 20],
    ["Professional fees: employment advice (associate, hours)", 180, 220, 8, 20],
    ["Disbursement: Land Registry search", 7, 9, 3, 0],
    ["Company secretarial, annual return", 120, 240, 1, 20],
  ], { hasHistory: false }),
  S("oakmere", "Oakmere Training Ltd", "Oakmere Lodge, Forest Lane, Oakmere XX12 9XY", "GB 912 3456 72", "09123412", null, null, null, "OT-", [
    ["Leadership workshop, per delegate", 190, 320, 8, 20],
    ["First aid at work, 3 day course, per delegate", 160, 240, 6, 0],
    ["Course materials pack", 14, 26, 8, 20],
  ], { hasHistory: false }),
  S("oldmill", "Old Mill Stationery", "5 Mill Lane, Millbrook XX13 2ZA", "GB 913 4567 83", "09234513", "7500", "INPUT2", ["99-01-13", "90010013"], "OM-", [
    ["Whiteboard markers (pack of 12)", 6, 9, 10, 20],
    ["Lever arch files (pack of 10)", 18, 26, 6, 20],
  ], { active: false }),
];

/** Suppliers that exist only as invoice senders: not in Xero. */
export const UNKNOWN_SUPPLIERS: SupplierDef[] = [
  S("kestrel", "Kestrel Signage Ltd", "Unit 12, Eyrie Business Park, Kestrelby XX20 1AA", "GB 920 1111 22", "09202001", null, null, ["99-02-01", "90020001"], "KS-", [
    ["Fascia sign, illuminated, 3m", 780, 1250, 1, 20],
    ["Window vinyl, per square metre", 28, 45, 12, 20],
    ["Installation, per day", 340, 420, 2, 20],
  ], { hasHistory: false }),
  S("fenwick", "Fenwick Catering Co", "The Dairy, Fenwick Farm, Fenwick XX21 2BB", "GB 921 2222 33", "09212102", null, null, ["99-02-02", "90020002"], "FC-", [
    ["Working lunch buffet, per head", 11, 16, 30, 20],
    ["Hot drinks station, per half day", 55, 80, 2, 20],
    ["Delivery and set-up", 25, 45, 1, 20],
  ], { hasHistory: false }),
  S("ridgeway", "Ridgeway Cleaning Services", "9 Beacon Road, Ridgeway XX22 3CC", "GB 922 3333 44", "09222203", null, null, ["99-02-03", "90020003"], "RC-", [
    ["Office cleaning, weekly (4 visits)", 320, 480, 1, 20],
    ["Carpet cleaning, per room", 45, 70, 5, 20],
  ], { hasHistory: false }),
  S("lakeside", "Lakeside Cloud Inc", "500 Harbor Blvd, Suite 210, San Mateo, CA 94401, USA", null, null, null, null, ["99-02-04", "90020004"], "INV-", [
    ["Compute instances, monthly", 220, 640, 1, 0],
    ["Object storage, 5 TB", 95, 180, 1, 0],
    ["Premium support", 150, 300, 1, 0],
  ], { hasHistory: false }),
  S("rhein", "Rhein Logistik GmbH", "Hafenstrasse 14, 47119 Duisburg, Deutschland", null, null, null, null, ["99-02-05", "90020005"], "RL-", [
    ["Palettentransport Duisburg - Rotterdam", 180, 320, 4, 0],
    ["Zollabfertigung, pro Sendung", 45, 85, 3, 0],
  ], { hasHistory: false }),
];

export function buildWorld(): World {
  return {
    today: EVAL_TODAY,
    chart: [
      { code: "090", name: "Business Bank Account", type: "BANK", class: "ASSET", status: "ACTIVE", tax_type: "NONE" },
      { code: "200", name: "Sales", type: "REVENUE", class: "REVENUE", status: "ACTIVE", tax_type: "OUTPUT2" },
      { code: "610", name: "Accounts Receivable", type: "CURRENT", class: "ASSET", status: "ACTIVE", tax_type: "NONE" },
      { code: "800", name: "Accounts Payable", type: "CURRLIAB", class: "LIABILITY", status: "ACTIVE", tax_type: "NONE" },
      { code: "5010", name: "Purchases: packaging and materials", type: "DIRECTCOSTS", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
      { code: "5020", name: "Carriage inwards", type: "DIRECTCOSTS", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
      { code: "7100", name: "Rent", type: "OVERHEADS", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
      { code: "7200", name: "Electricity and utilities", type: "OVERHEADS", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
      { code: "7300", name: "Premises costs and cleaning", type: "OVERHEADS", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
      { code: "7400", name: "Postage and delivery", type: "OVERHEADS", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
      { code: "7500", name: "Office supplies", type: "OVERHEADS", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
      { code: "7510", name: "Printing and stationery", type: "OVERHEADS", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
      { code: "7600", name: "Software and subscriptions", type: "OVERHEADS", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
      { code: "7650", name: "Old software (do not use)", type: "OVERHEADS", class: "EXPENSE", status: "ARCHIVED", tax_type: "INPUT2" },
      { code: "7700", name: "Insurance", type: "OVERHEADS", class: "EXPENSE", status: "ACTIVE", tax_type: "EXEMPTINPUT" },
      { code: "7800", name: "Legal and professional fees", type: "OVERHEADS", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
      { code: "7900", name: "Staff training and travel", type: "OVERHEADS", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
      { code: "8000", name: "Vehicle running and repairs", type: "OVERHEADS", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
      { code: "8100", name: "Telephone and internet", type: "OVERHEADS", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
      { code: "8200", name: "Sundry expenses", type: "OVERHEADS", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
      { code: "9999", name: "Directors loan account", type: "CURRLIAB", class: "LIABILITY", status: "ACTIVE", tax_type: "NONE" },
    ],
    tax_rates: [
      { tax_type: "INPUT2", name: "20% (VAT on Expenses)", effective_rate: 20, status: "ACTIVE", can_apply_to_expenses: true },
      { tax_type: "RRINPUT", name: "5% (VAT on Expenses)", effective_rate: 5, status: "ACTIVE", can_apply_to_expenses: true },
      { tax_type: "ZERORATEDINPUT", name: "Zero Rated Expenses", effective_rate: 0, status: "ACTIVE", can_apply_to_expenses: true },
      { tax_type: "EXEMPTINPUT", name: "Exempt Expenses", effective_rate: 0, status: "ACTIVE", can_apply_to_expenses: true },
      { tax_type: "NONE", name: "No VAT", effective_rate: 0, status: "ACTIVE", can_apply_to_expenses: true },
      { tax_type: "OUTPUT2", name: "20% (VAT on Income)", effective_rate: 20, status: "ACTIVE", can_apply_to_expenses: false },
    ],
    tracking: [
      { category: "Cost centre", option: "Facilities" },
      { category: "Cost centre", option: "Operations" },
      { category: "Cost centre", option: "Sales" },
      { category: "Cost centre", option: "Admin" },
    ],
    suppliers: SUPPLIERS.map((s) => ({ id: s.id, xero_contact_id: s.xero_contact_id, name: s.name, address: s.address, tax_number: s.tax_number, company_number: s.company_number, default_nominal: s.default_nominal, default_tax_type: s.default_tax_type, active: s.active, bank: s.bank })),
    coding_history: SUPPLIERS.filter((s) => s.hasHistory).map((s) => ({
      supplier_id: s.id,
      nominal: s.default_nominal as string,
      tax_type: s.default_tax_type as string,
      uses: 12,
    })),
    coding_rules: [
      { supplier_id: "sup-harrow", match_text: null, nominal: "7800", tax_type: "INPUT2" },
      { supplier_id: null, match_text: "postage stamps", nominal: "7400", tax_type: "ZERORATEDINPUT" },
    ],
  };
}
