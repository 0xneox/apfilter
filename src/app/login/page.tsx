import { getEnvironmentStatus } from "@/lib/env";
import { LoginForm } from "@/components/auth/LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string; next?: string }>;
}) {
  const params = await searchParams;
  const envStatus = getEnvironmentStatus();

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <LoginForm
        supabaseConfigured={envStatus.supabasePublicConfigured}
        missingCoreVars={envStatus.missingCoreVars}
        reason={params.reason}
        nextPath={params.next}
      />
      <p className="mt-6 text-center text-xs text-slate-500">
        Agency customers and provisioned Apfilter analysts sign in here.
      </p>
    </main>
  );
}

