import { ButtonLink } from "@/components/ui/Button";
import { StatusScreen } from "@/components/ui/StatusScreen";

export default function PortalNotFound() {
  return (
    <StatusScreen title="Request not found" actions={<ButtonLink href="/portal" variant="primary">Your approval requests</ButtonLink>}>
      <p className="m-0">This request does not exist, was withdrawn, or was not sent to you.</p>
    </StatusScreen>
  );
}
