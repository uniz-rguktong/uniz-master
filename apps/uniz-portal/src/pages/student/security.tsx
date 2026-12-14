import { AccountSecurity } from "@/components/security/AccountSecurity";
import { PageHeader } from "@/components/ui/page-header";

export default function SecurityPage() {
  return (
    <div className="mx-auto w-full max-w-[900px] px-4 py-8 min-[821px]:px-8">
      <PageHeader
        title="Security"
        meta="Your signed-in devices and optional passkeys."
      />
      <div className="mt-6">
        <AccountSecurity />
      </div>
    </div>
  );
}
