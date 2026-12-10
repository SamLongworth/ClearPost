import Link from "next/link";
import { Wordmark } from "@/components/brand/Wordmark";

// Served at / (for signed-out visitors) while MARKETING_PUBLISHED is not "true". Existing users keep a way in.
export function HoldingPage() {
  return (
    <main id="main" className="mk-holding">
      <Wordmark height={32} />
      <h1>Clearpost is coming soon.</h1>
      <p className="mk-lead">Supplier invoice automation for Xero.</p>
      <p>
        <Link href="/login" className="mk-link-arrow">
          Log in
        </Link>
      </p>
    </main>
  );
}
