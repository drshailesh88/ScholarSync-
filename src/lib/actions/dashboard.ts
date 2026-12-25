"use server";

import { db } from "@/lib/db";
import {
  users,
  projects,
  synthesisDocuments,
  searchQueries,
  activityLog,
  userReferences,
  conversations,
} from "@/lib/db/schema";
import { eq, and, desc, isNull, count, sql } from "drizzle-orm";
import { getCurrentUserId } from "@/lib/auth";
import { ensureUser } from "@/lib/actions/user";
import { getEntitlement } from "@/lib/billing/orders";

// ---------------------------------------------------------------------------
// Types from Phase 1 (comprehensive dashboard data)
// ---------------------------------------------------------------------------

type DashboardProjectMarks = {
  important?: boolean;
  note?: boolean;
  hasImportantBlocks?: boolean;
  hasNoteBlocks?: boolean;
};

export type DashboardProject = {
  id: number;
  title: string;
  status: string | null;
  project_type: string | null;
  updated_at: Date | null;
  document_type?: string | null;
  marks?: DashboardProjectMarks;
};

export type RecentSearch = {
  id: number;
  original_query: string;
  source: string | null;
  result_count: number | null;
  created_at: Date | null;
};

export type RecentActivity = {
  id: number;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  details: unknown;
  created_at: Date | null;
};

export type DashboardStats = {
  projectCount: number;
  paperCount: number;
  searchCount: number;
  conversationCount: number;
  // Usage stats from Phase 2
  tokensUsed: number;
  tokensLimit: number;
  plagiarismChecksUsed: number;
  exportsUsed: number;
  plan: string;
  totalProjects: number;
  totalSearches: number;
};

export type DashboardData = {
  recentProjects: DashboardProject[];
  stats: DashboardStats;
  recentSearches: RecentSearch[];
  recentActivity: RecentActivity[];
};

export async function getDashboardData(): Promise<DashboardData> {
  const userId = await getCurrentUserId();

  // Ensure user exists in the database
  await ensureUser();

  // Run all queries in parallel for performance
  const [
    recentProjectsResult,
    projectCountResult,
    paperCountResult,
    searchCountResult,
    conversationCountResult,
    recentSearchesResult,
    recentActivityResult,
    userResult,
    { plan },
  ] = await Promise.all([
    // Recent projects (top 4, non-deleted, ordered by last updated)
    db
      .select({
        id: projects.id,
        title: projects.title,
        status: projects.status,
        project_type: projects.project_type,
        updated_at: projects.updated_at,
      })
      .from(projects)
      .where(and(eq(projects.user_id, userId), isNull(projects.deleted_at)))
      .orderBy(desc(projects.updated_at))
      .limit(4),

    // Total project count
    db
      .select({ value: count() })
      .from(projects)
      .where(and(eq(projects.user_id, userId), isNull(projects.deleted_at))),

    // Total papers saved by user (from user_references)
    db
      .select({ value: count() })
      .from(userReferences)
      .where(
        and(
          eq(userReferences.userId, userId),
          isNull(userReferences.deletedAt)
        )
      ),

    // Total search queries by user
    db
      .select({ value: count() })
      .from(searchQueries)
      .where(eq(searchQueries.user_id, userId)),

    // Total conversations by user
    db
      .select({ value: count() })
      .from(conversations)
      .where(eq(conversations.user_id, userId)),

    // Recent searches (last 5)
    db
      .select({
        id: searchQueries.id,
        original_query: searchQueries.original_query,
        source: searchQueries.source,
        result_count: searchQueries.result_count,
        created_at: searchQueries.created_at,
      })
      .from(searchQueries)
      .where(eq(searchQueries.user_id, userId))
      .orderBy(desc(searchQueries.created_at))
      .limit(5),

    // Recent activity (last 8)
    db
      .select({
        id: activityLog.id,
        action: activityLog.action,
        entity_type: activityLog.entityType,
        entity_id: activityLog.entityId,
        details: activityLog.details,
        created_at: activityLog.createdAt,
      })
      .from(activityLog)
      .where(eq(activityLog.userId, userId))
      .orderBy(desc(activityLog.createdAt))
      .limit(8),

    // User data for usage stats
    db.select().from(users).where(eq(users.id, userId)),

    getEntitlement(userId),
  ]);

  const user = userResult[0];
  const projectCount = projectCountResult[0]?.value ?? 0;
  const searchCount = searchCountResult[0]?.value ?? 0;
  const recentProjectIds = recentProjectsResult.map((project) => project.id);
  const latestDocumentsByProject = new Map<
    number,
    { document_type: string | null; marks: DashboardProjectMarks }
  >();

  if (recentProjectIds.length > 0) {
    const recentDocuments = await db
      .select({
        project_id: synthesisDocuments.project_id,
        document_type: synthesisDocuments.document_type,
        marks: synthesisDocuments.marks,
      })
      .from(synthesisDocuments)
      .where(
        and(
          sql`${synthesisDocuments.project_id} IN ${recentProjectIds}`,
          isNull(synthesisDocuments.deleted_at)
        )
      )
      .orderBy(desc(synthesisDocuments.updated_at));

    for (const doc of recentDocuments) {
      if (!latestDocumentsByProject.has(doc.project_id)) {
        latestDocumentsByProject.set(doc.project_id, {
          document_type: doc.document_type,
          marks: (doc.marks ?? {}) as DashboardProjectMarks,
        });
      }
    }
  }

  return {
    recentProjects: recentProjectsResult.map((project) => {
      const latestDocument = latestDocumentsByProject.get(project.id);
      return {
        ...project,
        document_type: latestDocument?.document_type ?? null,
        marks: latestDocument?.marks ?? {},
      };
    }),
    stats: {
      projectCount,
      paperCount: paperCountResult[0]?.value ?? 0,
      searchCount,
      conversationCount: conversationCountResult[0]?.value ?? 0,
      tokensUsed: user?.tokens_used_this_month ?? 0,
      tokensLimit: user?.tokens_limit ?? 10000,
      plagiarismChecksUsed: user?.plagiarism_checks_used ?? 0,
      exportsUsed: user?.exports_used_this_month ?? 0,
      plan,
      totalProjects: projectCount,
      totalSearches: searchCount,
    },
    recentSearches: recentSearchesResult,
    recentActivity: recentActivityResult,
  };
}

// ---------------------------------------------------------------------------
// Phase 2 convenience functions (used by some dashboard UIs)
// ---------------------------------------------------------------------------

export async function getDashboardStats(): Promise<DashboardStats> {
  const data = await getDashboardData();
  return data.stats;
}

export async function getRecentSearches(limit = 5) {
  const userId = await getCurrentUserId();
  return db
    .select({
      id: searchQueries.id,
      query: searchQueries.original_query,
      source: searchQueries.source,
      resultCount: searchQueries.result_count,
      createdAt: searchQueries.created_at,
    })
    .from(searchQueries)
    .where(eq(searchQueries.user_id, userId))
    .orderBy(desc(searchQueries.created_at))
    .limit(limit);
}
