import { ButtonLink } from "@/components/ui/Button";
import { StatusScreen } from "@/components/ui/StatusScreen";

// Inside the app: a page or invoice that does not exist, or that this organisation cannot see. It never says which.
export default function NotFound() {
  return (
    <StatusScreen title="Page not found" actions={<ButtonLink href="/review-queue" variant="primary">Go to the review queue</ButtonLink>}>
      <p className="m-0">This page does not exist, or it belongs to another organisation. Check the address, or go back to the review queue.</p>
    </StatusScreen>
  );
}
