/**
 * Diagnostics Documents API - Browse and inspect knowledge base documents
 * 
 * GET /api/c/[projectId]/diagnostics/documents
 * 
 * Query params:
 *   - provider: filter by provider (slack, jira, confluence, internal)
 *   - sourceType: filter by source type (slack_message, slack_conversation, etc.)
 *   - search: text search in content
 *   - limit: max results (default 50)
 *   - offset: pagination offset (default 0)
 */

import { NextRequest, NextResponse } from "next/server";
import { MongoDBKnowledgeDocumentsRepository } from "@/src/infrastructure/repositories/mongodb.knowledge-documents.repository";
import { MongoDBKnowledgeEntitiesRepository } from "@/src/infrastructure/repositories/mongodb.knowledge-entities.repository";
import { qdrantClient } from "@/app/lib/qdrant";
import { KNOWLEDGE_COLLECTION } from "@/src/application/lib/knowledge/embedding-service";

const knowledgeDocumentsRepository = new MongoDBKnowledgeDocumentsRepository();
const knowledgeEntitiesRepository = new MongoDBKnowledgeEntitiesRepository();

export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;
    const url = new URL(req.url);
    const provider = url.searchParams.get("provider") || undefined;
    const sourceType = url.searchParams.get("sourceType") || undefined;
    const search = url.searchParams.get("search") || undefined;
    const limit = Math.min(parseInt(url.searchParams.get("limit") || "50"), 200);
    const offset = parseInt(url.searchParams.get("offset") || "0");

    try {
        // Get documents with filters
        let allDocs;
        if (provider) {
            const result = await knowledgeDocumentsRepository.findByProjectAndProvider(projectId, provider);
            allDocs = result.items;
        } else {
            const result = await knowledgeDocumentsRepository.findByProjectId(projectId, { limit: 10000 });
            allDocs = result.items;
        }

        // Apply sourceType filter
        if (sourceType) {
            allDocs = allDocs.filter(doc => doc.sourceType === sourceType);
        }

        // Apply text search
        if (search) {
            const searchLower = search.toLowerCase();
            allDocs = allDocs.filter(doc =>
                (doc.content || "").toLowerCase().includes(searchLower) ||
                (doc.title || "").toLowerCase().includes(searchLower)
            );
        }

        // Calculate stats before pagination
        const totalCount = allDocs.length;
        const sourceTypeCounts: Record<string, number> = {};
        const providerCounts: Record<string, number> = {};
        for (const doc of allDocs) {
            sourceTypeCounts[doc.sourceType] = (sourceTypeCounts[doc.sourceType] || 0) + 1;
            providerCounts[doc.provider] = (providerCounts[doc.provider] || 0) + 1;
        }

        // Sort by most recent first
        allDocs.sort((a, b) => {
            const aDate = new Date(a.sourceCreatedAt || a.syncedAt).getTime();
            const bDate = new Date(b.sourceCreatedAt || b.syncedAt).getTime();
            return bDate - aDate;
        });

        // Paginate
        const paginatedDocs = allDocs.slice(offset, offset + limit);

        // Format documents
        const documents = paginatedDocs.map(doc => ({
            id: doc.id,
            provider: doc.provider,
            sourceType: doc.sourceType,
            sourceId: doc.sourceId,
            title: doc.title,
            content: doc.content?.substring(0, 1000),
            fullContentLength: doc.content?.length || 0,
            metadata: doc.metadata,
            entityRefs: doc.entityRefs,
            embeddingStatus: doc.embeddingStatus,
            syncedAt: doc.syncedAt,
            sourceCreatedAt: doc.sourceCreatedAt,
            sourceUpdatedAt: doc.sourceUpdatedAt,
            parentId: doc.parentId,
        }));

        // Get entities for this project
        const entitiesResult = await knowledgeEntitiesRepository.findByProjectId(projectId, { limit: 1000 });
        const entityCounts: Record<string, number> = {};
        for (const entity of entitiesResult.items) {
            entityCounts[entity.type] = (entityCounts[entity.type] || 0) + 1;
        }

        // Get Qdrant embedding count
        let embeddingCount = 0;
        try {
            const collections = await qdrantClient.getCollections();
            if (collections.collections.some(c => c.name === KNOWLEDGE_COLLECTION)) {
                const count = await qdrantClient.count(KNOWLEDGE_COLLECTION, {
                    filter: {
                        must: [{ key: "projectId", match: { value: projectId } }],
                    },
                    exact: true,
                });
                embeddingCount = count.count;
            }
        } catch (e) {
            // ignore
        }

        return NextResponse.json({
            projectId,
            totalDocuments: totalCount,
            embeddingCount,
            offset,
            limit,
            hasMore: offset + limit < totalCount,
            filters: {
                provider: provider || "all",
                sourceType: sourceType || "all",
                search: search || null,
            },
            stats: {
                bySourceType: sourceTypeCounts,
                byProvider: providerCounts,
                entities: entityCounts,
            },
            documents,
        });
    } catch (error) {
        console.error("[Diagnostics Documents] Error:", error);
        return NextResponse.json(
            { error: `Failed to fetch documents: ${error instanceof Error ? error.message : String(error)}` },
            { status: 500 }
        );
    }
}
