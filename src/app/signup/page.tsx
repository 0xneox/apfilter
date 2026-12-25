import { getEnvironmentStatus } from "@/lib/env";
import { SignupForm } from "@/components/auth/SignupForm";

export const dynamic = "force-dynamic";

export default function SignupPage() {
  const envStatus = getEnvironmentStatus();

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <SignupForm
        supabaseConfigured={envStatus.supabasePublicConfigured}
        missingCoreVars={envStatus.missingCoreVars}
      />
      <p className="mt-6 text-center text-xs text-slate-500">
        Agency workspaces are self-service. Apfilter analyst accounts are provisioned separately.
      </p>
    </main>
  );
}
