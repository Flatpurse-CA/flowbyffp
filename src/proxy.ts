import { createServerClient } from "@supabase/ssr";
import { type NextFetchEvent, type NextRequest, NextResponse } from "next/server";
import { aiCrawler, logCrawlerVisit } from "@/lib/aiCrawlers";

export async function proxy(request: NextRequest, event: NextFetchEvent) {
  // Counted after the response, for the Monday email (src/lib/aiCrawlers.ts).
  const bot = request.method === "GET" ? aiCrawler(request.headers.get("user-agent")) : null;
  if (bot) event.waitUntil(logCrawlerVisit(bot, request.nextUrl.pathname));

  // Lets server layouts know the current path (team 2-step gate).
  request.headers.set("x-pathname", request.nextUrl.pathname);
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Refreshes the session if expired - required for Server Components,
  // which can't write cookies themselves.
  await supabase.auth.getUser();

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|ingest|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
