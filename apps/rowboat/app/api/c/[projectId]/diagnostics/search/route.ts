/**
 * Diagnostics Search API - Step-by-step retrieval pipeline probe
 * 
 * POST /api/c/[projectId]/diagnostics/search
 * 
 * Runs a query through the full retrieval pipeline and returns
 * detailed step-by-step results showing exactly what was found,
 * how it scored, what was selected for the LLM, and what was filtered out.
 */

import { NextRequest, NextResponse } from "next/server";
import { embedMany } from "ai";
import { embeddingModel } from "@/app/lib/embedding";
import { qdrantClient } from "@/app/lib/qdrant";
import { KNOWLEDGE_COLLECTION } from "@/src/application/lib/knowledge/embedding-service";
import { PrefixLogger } from "@/app/lib/utils";

// Bot detection patterns (same as used in the webhook)
const BOT_CONTENT_PATTERNS = [
    { name: "@PidraxBot mention", pattern: /@?pidraxbot/i },
    { name: "@pidrax mention", pattern: /@pidrax/i },
    { name: "pidrax knowledge bot", pattern: /pidrax knowledge bot/i },
    { name: "bot user mention <@U0ADKQNTY7P>", pattern: /<@U0ADKQNTY7P>/i },
    { name: "sources + view source", test: (c: string) => c.includes("sources:") && c.includes("view source") },
    { name: "**CURRENT STATE:**", pattern: /\*\*CURRENT STATE:\*\*/i },
    { name: "**GOALS & PLANS:**", pattern: /\*\*GOALS.*PLANS:\*\*/i },
    { name: "Jira: <...|View>", pattern: /Jira: <https:\/\/.*\|View>/ },
    { name: "Confluence: <...|View>", pattern: /Confluence: <https:\/\/.*\|View>/ },
    { name: "Slack: <...|View>", pattern: /Slack: <https:\/\/.*\|View>/ },
];

function detectBotContent(content: string): string[] {
    const lower = content.toLowerCase();
    const matched: string[] = [];
    for (const bp of BOT_CONTENT_PATTERNS) {
        if (bp.pattern && bp.pattern.test(content)) {
            matched.push(bp.name);
        } else if (bp.test && bp.test(lower)) {
            matched.push(bp.name);
        }
    }
    return matched;
}

interface ResultItem {
    id: any;
    score: number;
    provider: string;
    sourceType: string;
    documentId: string;
    title: string;
    content: string;
    fullContent?: string;
    chunkIndex?: number;
    totalChunks?: number;
    metadata: Record<string, any>;
    flags: string[];
    botPatterns: string[];
}

function formatPoint(point: any, maxContent = 300): ResultItem {
    const p = point.payload || {};
    const content = p.content || "";
    const botPatterns = detectBotContent(content);
    const flags: string[] = [];
    if (botPatterns.length > 0) flags.push("bot_content");

    return {
        id: point.id,
        score: point.score || 0,
        provider: p.provider || "",
        sourceType: p.sourceType || "",
        documentId: p.documentId || "",
        title: p.title || "",
        content: content.substring(0, maxContent),
        fullContent: p.fullContent || (content.length > maxContent ? content : undefined),
        chunkIndex: p.chunkIndex,
        totalChunks: p.totalChunks,
        metadata: p.metadata || {},
        flags,
        botPatterns,
    };
}

export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;
    const body = await req.json();
    const { query, provider, limit = 15 } = body;

    if (!query) {
        return NextResponse.json({ error: "query is required" }, { status: 400 });
    }

    const logger = new PrefixLogger("diagnostics-search");

    interface Step {
        step: number;
        name: string;
        description: string;
        duration_ms: number;
        type: "info" | "results" | "selection";
        stats?: Record<string, any>;
        results?: ResultItem[];
    }

    const steps: Step[] = [];
    let stepNum = 0;

    try {
        // ── Step 1: Generate query embedding ──
        const t1 = Date.now();
        const { embeddings } = await embedMany({
            model: embeddingModel,
            values: [query],
        });
        steps.push({
            step: ++stepNum,
            name: "Generate Query Embedding",
            description: `Converted query into a ${embeddings[0].length}-dimensional vector using text-embedding-3-small.`,
            duration_ms: Date.now() - t1,
            type: "info",
            stats: {
                dimensions: embeddings[0].length,
                embeddingPreview: [
                    ...embeddings[0].slice(0, 3).map(v => v.toFixed(4)),
                    "...",
                    ...embeddings[0].slice(-2).map(v => v.toFixed(4)),
                ],
            },
        });

        // ── Step 2: Check collection ──
        const t2 = Date.now();
        let collectionExists = false;
        let totalPoints = 0;
        const providerCounts: Record<string, number> = {};
        const sourceTypeCounts: Record<string, number> = {};
        try {
            const collections = await qdrantClient.getCollections();
            collectionExists = collections.collections.some(c => c.name === KNOWLEDGE_COLLECTION);
            if (collectionExists) {
                const projectCount = await qdrantClient.count(KNOWLEDGE_COLLECTION, {
                    filter: { must: [{ key: "projectId", match: { value: projectId } }] },
                    exact: true,
                });
                totalPoints = projectCount.count;
                for (const prov of ["slack", "jira", "confluence", "internal"]) {
                    const c = await qdrantClient.count(KNOWLEDGE_COLLECTION, {
                        filter: {
                            must: [
                                { key: "projectId", match: { value: projectId } },
                                { key: "provider", match: { value: prov } },
                            ],
                        },
                        exact: true,
                    });
                    if (c.count > 0) providerCounts[prov] = c.count;
                }
                for (const st of ["slack_message", "slack_thread", "slack_conversation", "slack_user", "slack_channel", "jira_issue", "jira_comment", "confluence_page", "topic_document"]) {
                    const c = await qdrantClient.count(KNOWLEDGE_COLLECTION, {
                        filter: {
                            must: [
                                { key: "projectId", match: { value: projectId } },
                                { key: "sourceType", match: { value: st } },
                            ],
                        },
                        exact: true,
                    });
                    if (c.count > 0) sourceTypeCounts[st] = c.count;
                }
            }
        } catch (e) {
            logger.log(`Error checking collection: ${e}`);
        }
        steps.push({
            step: ++stepNum,
            name: "Check Knowledge Base",
            description: collectionExists
                ? `Found ${totalPoints} embedding chunks across ${Object.keys(providerCounts).length} providers.`
                : "Knowledge embeddings collection does not exist.",
            duration_ms: Date.now() - t2,
            type: "info",
            stats: { collectionExists, totalPoints, providerCounts, sourceTypeCounts },
        });

        if (!collectionExists || totalPoints === 0) {
            return NextResponse.json({
                query, projectId, steps,
                error: "No embeddings found. Run a sync first.",
            });
        }

        // ── Step 3: Raw vector search ──
        const t3 = Date.now();
        const rawFilter: any[] = [{ key: "projectId", match: { value: projectId } }];
        if (provider) rawFilter.push({ key: "provider", match: { value: provider } });
        const rawResults = await qdrantClient.search(KNOWLEDGE_COLLECTION, {
            vector: embeddings[0],
            limit: Math.min(limit * 2, 30),
            filter: { must: rawFilter },
            with_payload: true,
        });
        const rawFormatted = rawResults.map(p => formatPoint(p, 400));
        const rawBotCount = rawFormatted.filter(r => r.flags.includes("bot_content")).length;

        steps.push({
            step: ++stepNum,
            name: "Raw Vector Search",
            description: `Pure cosine similarity search${provider ? ` (${provider} only)` : ""}. Found ${rawFormatted.length} results, ${rawBotCount} contain bot content.`,
            duration_ms: Date.now() - t3,
            type: "results",
            stats: {
                totalResults: rawFormatted.length,
                botContentCount: rawBotCount,
                scoreRange: rawFormatted.length > 0
                    ? { max: rawFormatted[0].score.toFixed(4), min: rawFormatted[rawFormatted.length - 1].score.toFixed(4) }
                    : null,
                providerDistribution: rawFormatted.reduce((acc, r) => { acc[r.provider] = (acc[r.provider] || 0) + 1; return acc; }, {} as Record<string, number>),
            },
            results: rawFormatted,
        });

        // ── Step 4: Diversified search ──
        const t4 = Date.now();
        const providerList = ["slack", "jira", "confluence", "internal"];
        const perProv = Math.ceil(limit / providerList.length);
        const diversified: ResultItem[] = [];
        for (const prov of providerList) {
            if (provider && prov !== provider) continue;
            try {
                const provResults = await qdrantClient.search(KNOWLEDGE_COLLECTION, {
                    vector: embeddings[0],
                    limit: perProv,
                    filter: {
                        must: [
                            { key: "projectId", match: { value: projectId } },
                            { key: "provider", match: { value: prov } },
                        ],
                    },
                    with_payload: true,
                });
                diversified.push(...provResults.map(p => formatPoint(p, 400)));
            } catch (e) {
                logger.log(`Error searching ${prov}: ${e}`);
            }
        }
        diversified.sort((a, b) => b.score - a.score);
        steps.push({
            step: ++stepNum,
            name: "Diversified Search",
            description: `Searched each provider separately (${perProv} each) to ensure balanced representation. ${diversified.length} results total.`,
            duration_ms: Date.now() - t4,
            type: "results",
            stats: {
                totalResults: diversified.length,
                providerDistribution: diversified.reduce((acc, r) => { acc[r.provider] = (acc[r.provider] || 0) + 1; return acc; }, {} as Record<string, number>),
            },
            results: diversified.slice(0, limit),
        });

        // ── Step 5: Conversation context search ──
        const t5 = Date.now();
        let conversations: ResultItem[] = [];
        try {
            const convSearch = await qdrantClient.search(KNOWLEDGE_COLLECTION, {
                vector: embeddings[0],
                limit: 10,
                filter: {
                    must: [
                        { key: "projectId", match: { value: projectId } },
                        { key: "sourceType", match: { value: "slack_conversation" } },
                    ],
                },
                with_payload: true,
            });
            conversations = convSearch.map(p => formatPoint(p, 600));
        } catch (e) { /* ignore */ }
        steps.push({
            step: ++stepNum,
            name: "Conversation Summaries",
            description: `Found ${conversations.length} conversation summaries related to this query. These provide full thread context.`,
            duration_ms: Date.now() - t5,
            type: "results",
            stats: { count: conversations.length },
            results: conversations,
        });

        // ── Step 6: Topic documents ──
        const t6 = Date.now();
        let topics: ResultItem[] = [];
        try {
            const topicSearch = await qdrantClient.search(KNOWLEDGE_COLLECTION, {
                vector: embeddings[0],
                limit: 5,
                filter: {
                    must: [
                        { key: "projectId", match: { value: projectId } },
                        { key: "sourceType", match: { value: "topic_document" } },
                    ],
                },
                with_payload: true,
            });
            topics = topicSearch.map(p => formatPoint(p, 600));
        } catch (e) { /* ignore */ }
        steps.push({
            step: ++stepNum,
            name: "Topic Documents",
            description: `Found ${topics.length} entity-centric topic documents (aggregated knowledge).`,
            duration_ms: Date.now() - t6,
            type: "results",
            stats: { count: topics.length },
            results: topics,
        });

        // ── Step 7: LLM Selection Simulation ──
        // This simulates exactly what the Slack webhook does:
        // Take all diversified + conversation + topic results, apply bot filter, build LLM context
        const t7 = Date.now();
        const allCandidates = [...diversified.slice(0, limit), ...conversations, ...topics];
        // Deduplicate by documentId+content
        const seen = new Set<string>();
        const deduped = allCandidates.filter(r => {
            const key = `${r.documentId}:${r.content.substring(0, 50)}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });

        // Apply the same bot filter used in the webhook (route.ts lines 210-220)
        const selectedForLLM: (ResultItem & { selectionReason: string })[] = [];
        const filteredOut: (ResultItem & { filterReason: string })[] = [];

        for (const r of deduped) {
            const lower = r.content.toLowerCase();
            let filtered = false;
            let reason = "";

            // Bot content check (same logic as webhook)
            if (lower.includes("pidraxbot") ||
                lower.includes("pidrax bot") ||
                lower.includes("pidrax knowledge bot") ||
                lower.includes("@pidraxbot") ||
                lower.includes("@pidrax") ||
                lower.includes("<@u0adkqnty7p>") ||
                (lower.includes("sources:") && lower.includes("view source")) ||
                lower.includes("**current state:**")) {
                filtered = true;
                reason = "Bot content detected: " + (r.botPatterns.length > 0 ? r.botPatterns.join(", ") : "keyword match");
            }

            if (filtered) {
                r.flags.push("filtered_out");
                filteredOut.push({ ...r, filterReason: reason });
            } else {
                r.flags.push("selected_for_llm");
                selectedForLLM.push({ ...r, selectionReason: `Score ${r.score.toFixed(3)} from ${r.provider}/${r.sourceType}` });
            }
        }

        // Build the simulated LLM prompt context (same format as webhook)
        const simulatedPrompt = selectedForLLM.slice(0, 25).map((r, i) => {
            const url = r.metadata?.url || r.metadata?.webUrl;
            const sourceRef = `[Source #${i + 1}: ${r.provider}/${r.sourceType} - ${r.title}${url ? ` | URL: ${url}` : ""}]`;
            return `${sourceRef}\n${r.content}`;
        }).join("\n\n---\n\n");

        steps.push({
            step: ++stepNum,
            name: "LLM Selection Simulation",
            description: `Simulated the Slack webhook's selection process. ${selectedForLLM.length} results would be sent to the LLM, ${filteredOut.length} would be filtered out.`,
            duration_ms: Date.now() - t7,
            type: "selection",
            stats: {
                totalCandidates: deduped.length,
                selectedCount: selectedForLLM.length,
                filteredOutCount: filteredOut.length,
                promptLength: simulatedPrompt.length,
            },
            results: [...selectedForLLM, ...filteredOut],
        });

        const totalDuration = steps.reduce((sum, s) => sum + s.duration_ms, 0);

        return NextResponse.json({
            query,
            projectId,
            totalDuration_ms: totalDuration,
            steps,
            selection: {
                selectedForLLM: selectedForLLM.slice(0, 25),
                filteredOut,
                simulatedPrompt,
            },
        });
    } catch (error) {
        console.error("[Diagnostics Search] Error:", error);
        return NextResponse.json(
            { error: `Search failed: ${error instanceof Error ? error.message : String(error)}` },
            { status: 500 }
        );
    }
}
