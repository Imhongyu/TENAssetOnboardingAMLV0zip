import { createServerClient } from '@supabase/ssr';
import { NextRequest, NextResponse } from 'next/server';

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Refresh session — this is the critical call for @supabase/ssr
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;

  // Public auth routes
  const isAuthRoute =
    pathname.startsWith('/login') ||
    pathname.startsWith('/mfa-enroll') ||
    pathname.startsWith('/mfa-verify');

  // API routes handle their own auth — middleware only refreshes session
  if (pathname.startsWith('/api/')) {
    return response;
  }

  // Unauthenticated: send to login (except auth routes)
  if (!user && !isAuthRoute) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }

  // Authenticated user hitting auth pages → check MFA status
  if (user && isAuthRoute) {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel === 'aal2') {
      const url = request.nextUrl.clone();
      url.pathname = '/dashboard';
      return NextResponse.redirect(url);
    }
    // Let them complete MFA flow
    return response;
  }

  // Authenticated user on protected routes — check AAL2
  if (user && !isAuthRoute) {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

    if (!aal) return response;

    const currentLevel = aal.currentLevel;
    const nextLevel = aal.nextLevel;

    if (nextLevel === 'aal2' && currentLevel !== 'aal2') {
      // MFA enrolled but not yet verified in this session
      const url = request.nextUrl.clone();
      url.pathname = '/mfa-verify';
      return NextResponse.redirect(url);
    }

    if (nextLevel === 'aal1' || !nextLevel) {
      // No MFA factors enrolled — require enrollment
      const { data: factors } = await supabase.auth.mfa.listFactors();
      const verifiedFactors = factors?.totp?.filter((f) => f.status === 'verified') ?? [];
      if (verifiedFactors.length === 0) {
        const url = request.nextUrl.clone();
        url.pathname = '/mfa-enroll';
        return NextResponse.redirect(url);
      }
    }
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico
     * - public folder
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
