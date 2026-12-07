import { flagOn } from "@/lib/marketing/site";

// Three steps on white, hairlines between the columns (docs/LANDING_REDESIGN.md section 2). Step 1 mentions
// forwarding emails only once live email intake is on (MARKETING_LIVE_INTAKE).
function steps(email: boolean) {
  return [
    {
      n: "01",
      title: "Invoices arrive.",
      body: email
        ? "Forward supplier emails to your Clearpost address, or upload files. PDFs and photos both work."
        : "Upload supplier invoices as PDFs or photos (PNG or JPEG), one at a time or several together.",
    },
    { n: "02", title: "Read and checked.", body: "Clearpost reads the supplier, dates, lines and totals, suggests the nominal code from your own history and runs five checks." },
    { n: "03", title: "Approved and posted.", body: "A named approver reviews anything flagged and signs off. Clearpost then creates a draft bill in Xero with the PDF attached." },
  ];
}

export function HowItWorks() {
  return (
    <section id="how-it-works" className="mk-section" aria-labelledby="how-title">
      <div className="mk-container">
        <h2 id="how-title">From inbox to Xero in three steps.</h2>
        <ol className="mk-steps">
          {steps(flagOn("MARKETING_LIVE_INTAKE")).map((s) => (
            <li key={s.n} className="mk-step">
              <span className="mk-step-n">{s.n}</span>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
