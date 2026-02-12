/**
 * Diagnostics Bot Check API - Detect bot message contamination
 * 
 * GET /api/c/[projectId]/diagnostics/bot-check
 *   Scans ALL document types (messages, conversations, topics) and Qdrant embeddings
 *   for bot content. Returns per-document audit trail showing what was tested and found.
 * 
 * POST /api/c/[projectId]/diagnostics/bot-check  (free-text search)
 *   Body: { search: "pidrax" }
 *   Searches all documents and Qdrant for arbitrary text to find bot-related content.
 * 
 * DELETE /api/c/[projectId]/diagnostics/bot-check
 *   Removes detected bot-contaminated documents from MongoDB and Qdrant.
 */

import { NextRequest, NextResponse } from "next/server";
import { MongoDBKnowledgeDocumentsRepository } from "@/src/infrastructure/repositories/mongodb.knowledge-documents.repository";
import { qdrantClient } from "@/app/lib/qdrant";
import { KNOWLEDGE_COLLECTION, deleteDocumentEmbeddings } from "@/src/application/lib/knowledge/embedding-service";
import { PrefixLogger } from "@/app/lib/utils";

const knowledgeDocumentsRepository = new MongoDBKnowledgeDocumentsRepository();
const logger = new PrefixLogger("diagnostics-bot-check");

// Known bot user IDs
const BOT_USER_IDS = [
    "U0ADKQNTY7P", // @PidraxBot (formerly Pidrax Knowledge Bot)
];

// Named patterns with human-readable descriptions
const NAMED_PATTERNS = [
    { name: "Bot User ID", description: "Message authored by known bot user ID (U0ADKQNTY7P)", check: "userId" as const },
    { name: "Bot mention <@U0ADKQNTY7P>", description: "Contains Slack bot mention tag <@U0ADKQNTY7P>", pattern: /<@U0ADKQNTY7P>/i },
    { name: "@PidraxBot mention", description: "Contains '@pidraxbot' text (current bot name)", pattern: /@?pidraxbot/i },
    { name: "@pidrax mention", description: "Contains '@pidrax' text", pattern: /@pidrax/i },
    { name: "Pidrax Knowledge Bot mention", description: "Contains 'pidrax knowledge bot' (old bot name)", pattern: /pidrax knowledge bot/i },
    { name: "CURRENT STATE header", description: "Contains **CURRENT STATE:** — bot response format", pattern: /\*\*CURRENT STATE:\*\*/i },
    { name: "GOALS & PLANS header", description: "Contains **GOALS & PLANS:** — bot response format", pattern: /\*\*GOALS.*PLANS:\*\*/i },
    { name: "Sources footer", description: "Contains standalone 'Sources:' line — bot appends sources", pattern: /^\*?Sources:\*?\s*$/im },
    { name: "Jira View link", description: "Contains 'Jira: <https://...|View>' — bot source link format", pattern: /Jira: <https:\/\/.*\|View>/ },
    { name: "Confluence View link", description: "Contains 'Confluence: <https://...|View>' — bot source link format", pattern: /Confluence: <https:\/\/.*\|View>/ },
    { name: "Slack View link", description: "Contains 'Slack: <https://...|View>' — bot source link format", pattern: /Slack: <https:\/\/.*\|View>/ },
    { name: "sources + view source combo", description: "Contains both 'sources:' and 'view source' — bot footer pattern", pattern: /sources:.*view source|view source.*sources:/is },
];

interface ScannedDocument {
    id: string;
    provider: string;
    sourceType: string;
    sourceId: string;
    title: string;
    content: string;
    metadata: Record<string, any>;
    syncedAt: string;
    category: "flagged" | "suspicious" | "clean";
    matchedPatterns: string[];
    suspiciousPatterns: string[];
    allChecks: Array<{ pattern: string; result: "match" | "no_match" | "suspicious" }>;
}

function checkDocumentForBot(doc: any): ScannedDocument {
    const content = doc.content || "";
    const contentLower = content.toLowerCase();
    const matchedPatterns: string[] = [];
    const suspiciousPatterns: string[] = [];
    const allChecks: Array<{ pattern: string; result: "match" | "no_match" | "suspicious" }> = [];

    // Check bot user ID
    const isBotUser = doc.metadata?.userId && BOT_USER_IDS.includes(doc.metadata.userId);
    allChecks.push({
        pattern: "Bot User ID",
        result: isBotUser ? "match" : "no_match",
    });
    if (isBotUser) matchedPatterns.push("Bot User ID");

    // Check each regex pattern
    for (const np of NAMED_PATTERNS) {
        if (np.check === "userId") continue; // Already handled above
        const matches = np.pattern!.test(content);
        allChecks.push({
            pattern: np.name,
            result: matches ? "match" : "no_match",
        });
        if (matches) matchedPatterns.push(np.name);
    }

    // Suspicious checks: bot-related content inside conversation summaries or topics
    // These might not be direct bot messages but contain bot responses baked in
    if (doc.sourceType === "slack_conversation" || doc.sourceType === "topic_document") {
        const suspiciousKeywords = [
            { keyword: "pidraxbot", label: "Contains 'pidraxbot' keyword" },
            { keyword: "pidrax bot", label: "Contains 'pidrax bot' keyword" },
            { keyword: "pidrax knowledge bot", label: "Contains 'pidrax knowledge bot' keyword" },
            { keyword: "@pidrax", label: "Contains '@pidrax' keyword" },
            { keyword: "**current state:**", label: "Contains '**CURRENT STATE:**' in conversation" },
            { keyword: "sources:\nslack:", label: "Contains bot-style 'Sources:' block" },
            { keyword: "sources:\njira:", label: "Contains bot-style 'Sources:' block" },
        ];
        for (const sk of suspiciousKeywords) {
            if (contentLower.includes(sk.keyword)) {
                suspiciousPatterns.push(sk.label);
                const existingCheck = allChecks.find(c => c.pattern === sk.label);
                if (!existingCheck) {
                    allChecks.push({ pattern: `[Suspicious] ${sk.label}`, result: "suspicious" });
                }
            }
        }
    }

    const category: "flagged" | "suspicious" | "clean" =
        matchedPatterns.length > 0 ? "flagged"
        : suspiciousPatterns.length > 0 ? "suspicious"
        : "clean";

    return {
        id: doc.id,
        provider: doc.provider,
        sourceType: doc.sourceType,
        sourceId: doc.sourceId,
        title: doc.title,
        content: content.substring(0, 800),
        metadata: doc.metadata || {},
        syncedAt: doc.syncedAt,
        category,
        matchedPatterns,
        suspiciousPatterns,
        allChecks,
    };
}

export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;

    try {
        logger.log(`Running comprehensive bot contamination check for project ${projectId}`);

        // Scan ALL providers, not just Slack
        const providers = ["slack", "jira", "confluence", "internal"];
        let allDocs: any[] = [];
        for (const prov of providers) {
            try {
                const { items } = await knowledgeDocumentsRepository.findByProjectAndProvider(projectId, prov);
                allDocs.push(...items);
            } catch (e) {
                logger.log(`Error fetching ${prov} docs: ${e}`);
            }
        }
        // Also get any without provider
        try {
            const { items } = await knowledgeDocumentsRepository.findByProjectId(projectId, { limit: 10000 });
            // Add any docs not already in allDocs
            const existingIds = new Set(allDocs.map(d => d.id));
            for (const item of items) {
                if (!existingIds.has(item.id)) allDocs.push(item);
            }
        } catch (e) { /* ignore */ }

        // Scan each document
        const flagged: ScannedDocument[] = [];
        const suspicious: ScannedDocument[] = [];
        const clean: ScannedDocument[] = [];

        const patternMatchCounts: Record<string, number> = {};
        for (const np of NAMED_PATTERNS) {
            patternMatchCounts[np.name] = 0;
        }

        for (const doc of allDocs) {
            const result = checkDocumentForBot(doc);
            for (const mp of result.matchedPatterns) {
                patternMatchCounts[mp] = (patternMatchCounts[mp] || 0) + 1;
            }
            if (result.category === "flagged") flagged.push(result);
            else if (result.category === "suspicious") suspicious.push(result);
            else clean.push(result);
        }

        // Scan Qdrant embeddings directly for bot content
        let qdrantBotChunks: Array<{ id: any; content: string; documentId: string; matchedPattern: string }> = [];
        let qdrantTotalScanned = 0;
        try {
            const collections = await qdrantClient.getCollections();
            if (collections.collections.some(c => c.name === KNOWLEDGE_COLLECTION)) {
                // Scroll through all embeddings for this project
                let offset: any = undefined;
                let batchCount = 0;
                const maxBatches = 10; // Cap at ~1000 points
                while (batchCount < maxBatches) {
                    const scrollResult = await qdrantClient.scroll(KNOWLEDGE_COLLECTION, {
                        filter: {
                            must: [{ key: "projectId", match: { value: projectId } }],
                        },
                        limit: 100,
                        with_payload: true,
                        ...(offset ? { offset } : {}),
                    });
                    qdrantTotalScanned += scrollResult.points.length;
                    for (const point of scrollResult.points) {
                        const content = ((point.payload as any)?.content || "").toLowerCase();
                        // Check for bot content in embeddings
                        for (const np of NAMED_PATTERNS) {
                            if (np.check === "userId") continue;
                            if (np.pattern!.test((point.payload as any)?.content || "")) {
                                qdrantBotChunks.push({
                                    id: point.id,
                                    content: ((point.payload as any)?.content || "").substring(0, 300),
                                    documentId: (point.payload as any)?.documentId || "",
                                    matchedPattern: np.name,
                                });
                                break; // One match per chunk is enough
                            }
                        }
                        // Also check for bot-specific keyword presence
                        // Note: "pidrax" alone is NOT flagged since it's the company name
                        // Only flag actual bot identifiers
                        if (content.includes("pidraxbot") || 
                            content.includes("pidrax bot") || 
                            content.includes("pidrax knowledge bot") || 
                            content.includes("@pidraxbot") ||
                            content.includes("@pidrax ") ||
                            content.includes("<@u0adkqnty7p>")) {
                            const alreadyFound = qdrantBotChunks.some(c => c.id === point.id);
                            if (!alreadyFound) {
                                qdrantBotChunks.push({
                                    id: point.id,
                                    content: ((point.payload as any)?.content || "").substring(0, 300),
                                    documentId: (point.payload as any)?.documentId || "",
                                    matchedPattern: "Bot keyword in embedding",
                                });
                            }
                        }
                    }
                    if (!scrollResult.next_page_offset) break;
                    offset = scrollResult.next_page_offset;
                    batchCount++;
                }
            }
        } catch (e) {
            logger.log(`Error scanning Qdrant: ${e}`);
        }

        // Build pattern audit
        const patternAudit = NAMED_PATTERNS.map(np => ({
            name: np.name,
            description: np.description,
            documentsScanned: allDocs.length,
            matchCount: patternMatchCounts[np.name] || 0,
        }));

        // Clean sample (show first 5 clean docs so user can verify)
        const cleanSample = clean.slice(0, 5);

        return NextResponse.json({
            projectId,
            totalDocumentsScanned: allDocs.length,
            patternAudit,
            flagged: {
                count: flagged.length,
                documents: flagged,
            },
            suspicious: {
                count: suspicious.length,
                documents: suspicious,
            },
            cleanSample: {
                totalClean: clean.length,
                sample: cleanSample,
            },
            qdrantScan: {
                totalChunksScanned: qdrantTotalScanned,
                botChunksFound: qdrantBotChunks.length,
                chunks: qdrantBotChunks.slice(0, 50),
            },
            summary: {
                totalFlagged: flagged.length,
                totalSuspicious: suspicious.length,
                totalClean: clean.length,
                qdrantBotChunks: qdrantBotChunks.length,
                hasBotContent: flagged.length > 0 || suspicious.length > 0 || qdrantBotChunks.length > 0,
            },
        });
    } catch (error) {
        console.error("[Diagnostics Bot Check] Error:", error);
        return NextResponse.json(
            { error: `Bot check failed: ${error instanceof Error ? error.message : String(error)}` },
            { status: 500 }
        );
    }
}

/**
 * POST: Free-text search for bot content across all documents and embeddings
 */
export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;
    const body = await req.json();
    const { search } = body;

    if (!search || search.trim().length === 0) {
        return NextResponse.json({ error: "search is required" }, { status: 400 });
    }

    const searchLower = search.toLowerCase().trim();

    try {
        // Search MongoDB documents
        const { items: allDocs } = await knowledgeDocumentsRepository.findByProjectId(projectId, { limit: 10000 });
        const mongoMatches = allDocs.filter(doc => {
            const content = (doc.content || "").toLowerCase();
            const title = (doc.title || "").toLowerCase();
            return content.includes(searchLower) || title.includes(searchLower);
        }).map(doc => ({
            id: doc.id,
            provider: doc.provider,
            sourceType: doc.sourceType,
            title: doc.title,
            // Show content around the match
            contentSnippet: getSnippetAroundMatch(doc.content || "", searchLower, 200),
            fullContentLength: (doc.content || "").length,
            metadata: doc.metadata,
            syncedAt: doc.syncedAt,
        }));

        // Search Qdrant embeddings
        const qdrantMatches: any[] = [];
        try {
            const collections = await qdrantClient.getCollections();
            if (collections.collections.some(c => c.name === KNOWLEDGE_COLLECTION)) {
                let offset: any = undefined;
                let batchCount = 0;
                while (batchCount < 10) {
                    const scrollResult = await qdrantClient.scroll(KNOWLEDGE_COLLECTION, {
                        filter: {
                            must: [{ key: "projectId", match: { value: projectId } }],
                        },
                        limit: 100,
                        with_payload: true,
                        ...(offset ? { offset } : {}),
                    });
                    for (const point of scrollResult.points) {
                        const content = ((point.payload as any)?.content || "").toLowerCase();
                        if (content.includes(searchLower)) {
                            qdrantMatches.push({
                                pointId: point.id,
                                documentId: (point.payload as any)?.documentId,
                                title: (point.payload as any)?.title,
                                provider: (point.payload as any)?.provider,
                                sourceType: (point.payload as any)?.sourceType,
                                contentSnippet: getSnippetAroundMatch((point.payload as any)?.content || "", searchLower, 200),
                            });
                        }
                    }
                    if (!scrollResult.next_page_offset) break;
                    offset = scrollResult.next_page_offset;
                    batchCount++;
                }
            }
        } catch (e) {
            logger.log(`Error searching Qdrant: ${e}`);
        }

        return NextResponse.json({
            projectId,
            search,
            mongoDocuments: {
                count: mongoMatches.length,
                matches: mongoMatches,
            },
            qdrantEmbeddings: {
                count: qdrantMatches.length,
                matches: qdrantMatches.slice(0, 50),
            },
        });
    } catch (error) {
        console.error("[Diagnostics Bot Search] Error:", error);
        return NextResponse.json(
            { error: `Search failed: ${error instanceof Error ? error.message : String(error)}` },
            { status: 500 }
        );
    }
}

/**
 * DELETE: Remove all flagged bot documents
 */
export async function DELETE(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;

    try {
        logger.log(`Removing bot-contaminated documents for project ${projectId}`);

        // Get ALL documents (not just Slack)
        const { items: allDocs } = await knowledgeDocumentsRepository.findByProjectId(projectId, { limit: 10000 });

        let deletedCount = 0;

        for (const doc of allDocs) {
            const result = checkDocumentForBot(doc);
            if (result.category === "flagged") {
                await knowledgeDocumentsRepository.delete(doc.id);
                try {
                    await deleteDocumentEmbeddings(doc.id, logger);
                } catch (e) {
                    logger.log(`Error deleting embeddings for ${doc.id}: ${e}`);
                }
                deletedCount++;
                logger.log(`Deleted bot document: ${doc.id} (${doc.title})`);
            }
        }

        return NextResponse.json({
            success: true,
            deletedCount,
            message: deletedCount > 0
                ? `Removed ${deletedCount} bot-contaminated documents from the knowledge base.`
                : "No bot-contaminated documents found to remove.",
        });
    } catch (error) {
        console.error("[Diagnostics Bot Check] Delete error:", error);
        return NextResponse.json(
            { error: `Cleanup failed: ${error instanceof Error ? error.message : String(error)}` },
            { status: 500 }
        );
    }
}

/** Extract a snippet around a search match */
function getSnippetAroundMatch(content: string, search: string, contextChars: number): string {
    const lower = content.toLowerCase();
    const idx = lower.indexOf(search);
    if (idx === -1) return content.substring(0, contextChars);
    const start = Math.max(0, idx - contextChars / 2);
    const end = Math.min(content.length, idx + search.length + contextChars / 2);
    let snippet = content.substring(start, end);
    if (start > 0) snippet = "..." + snippet;
    if (end < content.length) snippet = snippet + "...";
    return snippet;
}
