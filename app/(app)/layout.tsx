import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

/**
 * Authenticated app shell layout.
 * Verifies the user is authenticated server-side (defence-in-depth;
 * middleware already handles the primary redirect).
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  return <>{children}</>;
}
