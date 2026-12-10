import { securityLine } from "@/lib/marketing/security";

/** One short line, every clause backed in docs/landing-claims.md. */
export function SecurityLine() {
  return (
    <section className="mk-security-line" aria-label="Security">
      <div className="mk-container">
        <p>
          <strong>Security.</strong> {securityLine()}
        </p>
      </div>
    </section>
  );
}
