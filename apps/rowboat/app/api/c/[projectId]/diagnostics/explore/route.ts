/**
 * Diagnostics Knowledge Explorer API
 * 
 * POST /api/c/[projectId]/diagnostics/explore
 * 
 * Semantic + keyword hybrid search that returns EVERYTHING the knowledge base
 * knows about a topic/person/concept, organized by source type.
 */

import { NextRequest, NextResponse } from "next/server";
import { embedMany } from "ai";
import { embeddingModel } from "@/app/lib/embedding";
import { qdrantClient } from "@/app/lib/qdrant";
import { KNOWLEDGE_COLLECTION } from "@/src/application/lib/knowledge/embedding-service";
import { MongoDBKnowledgeDocumentsRepository } from "@/src/infrastructure/repositories/mongodb.knowledge-documents.repository";
import { MongoDBKnowledgeEntitiesRepository } from "@/src/infrastructure/repositories/mongodb.knowledge-entities.repository";
import { PrefixLogger } from "@/app/lib/utils";

const knowledgeDocumentsRepository = new MongoDBKnowledgeDocumentsRepository();
const knowledgeEntitiesRepository = new MongoDBKnowledgeEntitiesRepository();
const logger = new PrefixLogger("diagnostics-explore");

// Bot detection
const BOT_KEYWORDS = ["pidraxbot", "pidrax bot", "pidrax knowledge bot", "@pidraxbot", "@pidrax", "<@u0adkqnty7p>", "**current state:**", "**goals"];

function hasBotContent(content: string): boolean {
    const lower = content.toLowerCase();
    return BOT_KEYWORDS.some(kw => lower.includes(kw));
}

interface ExploreDocument {
    id: string;
    provider: string;
    sourceType: string;
    title: string;
    content: string;
    score: number;
    source: "semantic" | "keyword" | "both";
    hasBotContent: boolean;
    metadata: Record<string, any>;
    syncedAt?: string;
    sourceCreatedAt?: string;
}

export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;
    const body = await req.json();
    const { query } = body;

    if (!query || query.trim().length === 0) {
        return NextResponse.json({ error: "query is required" }, { status: 400 });
    }

    try {
        // ── 1. Entity search ──
        const entities = await knowledgeEntitiesRepository.searchByName(projectId, query, { limit: 10 });
        const entityResults = entities.map(e => ({
            id: e.id,
            type: e.type,
            name: e.name,
            aliases: e.aliases,
            metadata: e.metadata,
            sources: e.sources,
        }));

        // ── 2. Semantic search across ALL source types ──
        const { embeddings } = await embedMany({
            model: embeddingModel,
            values: [query],
        });

        const sourceTypes = [
            "slack_message", "slack_thread", "slack_conversation",
            "slack_user", "slack_channel",
            "jira_issue", "jira_comment",
            "confluence_page", "confluence_space",
            "topic_document",
        ];

        const semanticByType: Record<string, ExploreDocument[]> = {};
        for (const st of sourceTypes) {
            try {
                const results = await qdrantClient.search(KNOWLEDGE_COLLECTION, {
                    vector: embeddings[0],
                    limit: 10,
                    filter: {
                        must: [
                            { key: "projectId", match: { value: projectId } },
                            { key: "sourceType", match: { value: st } },
                        ],
                    },
                    with_payload: true,
                });
                if (results.length > 0) {
                    semanticByType[st] = results.map((point: any) => {
                        const p = point.payload || {};
                        const content = p.fullContent || p.content || "";
                        return {
                            id: p.documentId || String(point.id),
                            provider: p.provider || "",
                            sourceType: p.sourceType || st,
                            title: p.title || "",
                            content: content.substring(0, 600),
                            score: point.score || 0,
                            source: "semantic" as const,
                            hasBotContent: hasBotContent(content),
                            metadata: p.metadata || {},
                            syncedAt: p.syncedAt,
                            sourceCreatedAt: p.sourceCreatedAt,
                        };
                    });
                }
            } catch (e) {
                // Skip failed source types
            }
        }

        // ── 3. Keyword search in MongoDB ──
        const { items: allDocs } = await knowledgeDocumentsRepository.findByProjectId(projectId, { limit: 10000 });
        const queryLower = query.toLowerCase();
        const keywordMatches = allDocs.filter(doc => {
            const content = (doc.content || "").toLowerCase();
            const title = (doc.title || "").toLowerCase();
            return content.includes(queryLower) || title.includes(queryLower);
        });

        const keywordByType: Record<string, ExploreDocument[]> = {};
        for (const doc of keywordMatches) {
            const st = doc.sourceType;
            if (!keywordByType[st]) keywordByType[st] = [];
            keywordByType[st].push({
                id: doc.id,
                provider: doc.provider,
                sourceType: doc.sourceType,
                title: doc.title,
                content: (doc.content || "").substring(0, 600),
                score: 0, // keyword match, no semantic score
                source: "keyword",
                hasBotContent: hasBotContent(doc.content || ""),
                metadata: doc.metadata || {},
                syncedAt: doc.syncedAt,
                sourceCreatedAt: doc.sourceCreatedAt,
            });
        }

        // ── 4. Merge semantic and keyword results ──
        const allTypes = new Set([...Object.keys(semanticByType), ...Object.keys(keywordByType)]);
        const sections: Record<string, {
            sourceType: string;
            displayName: string;
            documents: ExploreDocument[];
            totalCount: number;
            botContentCount: number;
        }> = {};

        const displayNames: Record<string, string> = {
            slack_message: "Slack Messages",
            slack_thread: "Slack Thread Replies",
            slack_conversation: "Conversation Summaries",
            slack_user: "Slack Users",
            slack_channel: "Slack Channels",
            jira_issue: "Jira Issues",
            jira_comment: "Jira Comments",
            confluence_page: "Confluence Pages",
            confluence_space: "Confluence Spaces",
            topic_document: "Topic Documents",
        };

        for (const st of allTypes) {
            const semanticDocs = semanticByType[st] || [];
            const keywordDocs = keywordByType[st] || [];

            // Merge: prefer semantic result if same documentId, mark as "both"
            const merged = new Map<string, ExploreDocument>();
            for (const doc of semanticDocs) {
                merged.set(doc.id, doc);
            }
            for (const doc of keywordDocs) {
                if (merged.has(doc.id)) {
                    merged.get(doc.id)!.source = "both";
                } else {
                    merged.set(doc.id, doc);
                }
            }

            const docs = Array.from(merged.values());
            // Sort: semantic matches first (by score), then keyword-only
            docs.sort((a, b) => b.score - a.score);

            sections[st] = {
                sourceType: st,
                displayName: displayNames[st] || st,
                documents: docs.slice(0, 15), // Cap at 15 per section
                totalCount: docs.length,
                botContentCount: docs.filter(d => d.hasBotContent).length,
            };
        }

        // ── 5. Summary stats ──
        let totalDocs = 0;
        let totalBotDocs = 0;
        let sourceCount = 0;
        for (const section of Object.values(sections)) {
            totalDocs += section.totalCount;
            totalBotDocs += section.botContentCount;
            if (section.totalCount > 0) sourceCount++;
        }

        return NextResponse.json({
            query,
            projectId,
            summary: {
                totalDocuments: totalDocs,
                sourcesWithResults: sourceCount,
                entitiesFound: entityResults.length,
                botContentDocuments: totalBotDocs,
            },
            entities: entityResults,
            sections: Object.values(sections).filter(s => s.totalCount > 0),
        });
    } catch (error) {
        console.error("[Diagnostics Explore] Error:", error);
        return NextResponse.json(
            { error: `Explore failed: ${error instanceof Error ? error.message : String(error)}` },
            { status: 500 }
        );
    }
}
