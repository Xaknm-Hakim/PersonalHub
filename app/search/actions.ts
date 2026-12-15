"use server";

import { requireOwnerAction } from "@/lib/auth/web-session";
import { dateOnly, todayDateOnly } from "@/lib/domain/dates";
import { workbenchEnabled } from "@/lib/workbench";
import { searchWorkspace } from "@/features/search/service";
import { normalizeSearchQuery, type SearchResponse } from "@/lib/search";

/**
 * Palette search. Authenticated like every mutation, bounded per type and in
 * total, and unavailable with the Workbench flag off. A failure returns a
 * message instead of throwing, so the palette can show an error state.
 */
export async function searchWorkspaceAction(
  input: unknown
): Promise<SearchResponse> {
  await requireOwnerAction();
  if (!workbenchEnabled())
    return { ok: false, message: "Search is not available." };
  const query = normalizeSearchQuery(input);
  if (!query) return { ok: true, query: "", results: [], today: today() };
  try {
    return {
      ok: true,
      query,
      results: await searchWorkspace(query),
      today: today()
    };
  } catch {
    return { ok: false, message: "Search failed. Try again." };
  }
}

const today = () => dateOnly(todayDateOnly())!;
