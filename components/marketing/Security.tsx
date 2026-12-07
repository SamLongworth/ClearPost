import { securityFacts } from "@/lib/marketing/security";

/** A plain list of what is enforced, each fact backed in docs/landing-claims.md. */
export function Security() {
  return (
    <section id="security" className="mk-section" aria-labelledby="security-title">
      <div className="mk-container">
        <h2 id="security-title">Built to be audited.</h2>
        <ul className="mk-security">
          {securityFacts().map((f) => (
            <li key={f.title}>
              <h3>{f.title}</h3>
              <p>{f.body}</p>
            </li>
          ))}
        </ul>
        <p className="mk-fine">Invoices are read by a sub-processor, listed in our privacy policy.</p>
      </div>
    </section>
  );
}
