/**
 * Diagnostics Test API - Run golden answer tests via HTTP
 * 
 * POST /api/c/[projectId]/diagnostics/test
 * 
 * Runs the golden answer test suite against the knowledge_embeddings
 * collection and returns full results with coverage data.
 * 
 * Body (optional):
 *   - questionIds: string[] - run only specific question IDs
 */

import { NextRequest, NextResponse } from "next/server";
import { embedMany } from "ai";
import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";
import { embeddingModel } from "@/app/lib/embedding";
import { qdrantClient } from "@/app/lib/qdrant";
import { KNOWLEDGE_COLLECTION } from "@/src/application/lib/knowledge/embedding-service";
import { MongoDBKnowledgeEntitiesRepository } from "@/src/infrastructure/repositories/mongodb.knowledge-entities.repository";
import goldenAnswersData from "@/test/golden-answers.json";

const knowledgeEntitiesRepository = new MongoDBKnowledgeEntitiesRepository();

interface GoldenAnswer {
    id: string;
    question: string;
    expectedEntities: string[];
    expectedSources: string[];
    expectedAnswer: {
        contains?: string[];
        notContains?: string[];
        matchAlias?: boolean;
    };
    category?: string;
    note?: string;
}

interface TestResult {
    questionId: string;
    question: string;
    category: string;
    // Retrieval results
    retrievedDocuments: Array<{
        provider: string;
        sourceType: string;
        sourceId: string;
        documentId: string;
        title: string;
        contentPreview: string;
        score: number;
    }>;
    // Entity results
    retrievedEntities: Array<{
        id: string;
        type: string;
        name: string;
        aliases: string[];
    }>;
    // Generated answer
    generatedAnswer: string;
    // Validation
    validation: {
        passed: boolean;
        containsExpected: string[];
        missingExpected: string[];
        containsUnexpected: string[];
    };
    // Coverage
    coverage: {
        expectedSources: string[];
        foundSources: string[];
        missedSources: string[];
        sourceCoverage: number;
        expectedEntities: string[];
        foundEntities: string[];
        missedEntities: string[];
        entityCoverage: number;
        overallCoverage: number;
    };
    duration_ms: number;
}

async function searchKnowledge(projectId: string, query: string) {
    const { embeddings } = await embedMany({
        model: embeddingModel,
        values: [query],
    });

    const results = await qdrantClient.search(KNOWLEDGE_COLLECTION, {
        vector: embeddings[0],
        limit: 10,
        filter: {
            must: [{ key: "projectId", match: { value: projectId } }],
        },
        with_payload: true,
    });

    return results.map((point: any) => ({
        provider: point.payload?.provider || "",
        sourceType: point.payload?.sourceType || "",
        sourceId: point.payload?.sourceId || "",
        documentId: point.payload?.documentId || "",
        title: point.payload?.title || "",
        content: point.payload?.content || "",
        score: point.score || 0,
        metadata: point.payload?.metadata || {},
    }));
}

export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;
    const body = await req.json().catch(() => ({}));
    const questionIds: string[] | undefined = body.questionIds;

    try {
        const goldenAnswers: GoldenAnswer[] = goldenAnswersData.questions;

        // Filter to specific questions if requested
        const questionsToTest = questionIds
            ? goldenAnswers.filter(q => questionIds.includes(q.id))
            : goldenAnswers;

        if (questionsToTest.length === 0) {
            return NextResponse.json({
                error: "No questions to test",
                availableIds: goldenAnswers.map(q => q.id),
            }, { status: 400 });
        }

        const results: TestResult[] = [];

        for (const golden of questionsToTest) {
            const t0 = Date.now();

            // Search knowledge base
            const searchResults = await searchKnowledge(projectId, golden.question);

            // Search entities
            const entityResults = await knowledgeEntitiesRepository.searchByName(
                projectId, golden.question, { limit: 5 }
            );

            // Build context for answer generation
            const context = searchResults
                .map(r => `[${r.title}]\n${r.content}`)
                .join("\n\n---\n\n");
            const entitiesContext = entityResults
                .map(e => {
                    const meta = e.metadata as Record<string, any>;
                    return `${e.type}: ${e.name} (${e.aliases.join(", ")})\n  ${JSON.stringify(meta)}`;
                })
                .join("\n");

            // Generate answer
            let generatedAnswer = "";
            try {
                const { text } = await generateText({
                    model: openai("gpt-4o-mini"),
                    system: `You are a helpful AI assistant answering questions about a company.\nUse the provided context and entity information to answer accurately.\n\n${context ? `## Knowledge Base Context\n${context}\n` : ""}${entitiesContext ? `## Entity Information\n${entitiesContext}\n` : ""}\n\nBe concise and accurate.`,
                    prompt: golden.question,
                    maxTokens: 300,
                });
                generatedAnswer = text;
            } catch (e) {
                generatedAnswer = `[Error generating answer: ${e}]`;
            }

            // Validate answer
            const lowerAnswer = generatedAnswer.toLowerCase();
            const containsExpected: string[] = [];
            const missingExpected: string[] = [];
            if (golden.expectedAnswer.contains) {
                for (const term of golden.expectedAnswer.contains) {
                    if (lowerAnswer.includes(term.toLowerCase())) {
                        containsExpected.push(term);
                    } else {
                        missingExpected.push(term);
                    }
                }
            }
            const containsUnexpected: string[] = [];
            if (golden.expectedAnswer.notContains) {
                for (const term of golden.expectedAnswer.notContains) {
                    if (lowerAnswer.includes(term.toLowerCase())) {
                        containsUnexpected.push(term);
                    }
                }
            }
            const passed = missingExpected.length === 0 && containsUnexpected.length === 0;

            // Calculate coverage
            const foundSourceIds = new Set(
                searchResults.map(s => `${s.provider}:${s.sourceId}`)
            );
            const missedSources = golden.expectedSources.filter(s => !foundSourceIds.has(s));
            const sourceCoverage = golden.expectedSources.length > 0
                ? (golden.expectedSources.length - missedSources.length) / golden.expectedSources.length
                : 1;

            const foundEntityIds = entityResults.map(e => `${e.type}:${e.name.toLowerCase().replace(/\s+/g, "-")}`);
            const missedEntities = golden.expectedEntities.filter(e => {
                return !foundEntityIds.some(f => f.includes(e.split(":")[1] || ""));
            });
            const entityCoverage = golden.expectedEntities.length > 0
                ? (golden.expectedEntities.length - missedEntities.length) / golden.expectedEntities.length
                : 1;

            const overallCoverage = (sourceCoverage * 0.5) + (entityCoverage * 0.5);

            results.push({
                questionId: golden.id,
                question: golden.question,
                category: golden.category || "uncategorized",
                retrievedDocuments: searchResults.map(r => ({
                    provider: r.provider,
                    sourceType: r.sourceType,
                    sourceId: r.sourceId,
                    documentId: r.documentId,
                    title: r.title,
                    contentPreview: r.content.substring(0, 200),
                    score: r.score,
                })),
                retrievedEntities: entityResults.map(e => ({
                    id: e.id,
                    type: e.type,
                    name: e.name,
                    aliases: e.aliases,
                })),
                generatedAnswer,
                validation: {
                    passed,
                    containsExpected,
                    missingExpected,
                    containsUnexpected,
                },
                coverage: {
                    expectedSources: golden.expectedSources,
                    foundSources: Array.from(foundSourceIds),
                    missedSources,
                    sourceCoverage,
                    expectedEntities: golden.expectedEntities,
                    foundEntities: foundEntityIds,
                    missedEntities,
                    entityCoverage,
                    overallCoverage,
                },
                duration_ms: Date.now() - t0,
            });
        }

        // Calculate summary
        const totalPassed = results.filter(r => r.validation.passed).length;
        const avgSourceCoverage = results.reduce((s, r) => s + r.coverage.sourceCoverage, 0) / results.length;
        const avgEntityCoverage = results.reduce((s, r) => s + r.coverage.entityCoverage, 0) / results.length;
        const avgOverallCoverage = results.reduce((s, r) => s + r.coverage.overallCoverage, 0) / results.length;
        const totalDuration = results.reduce((s, r) => s + r.duration_ms, 0);

        // Group by category
        const byCategory: Record<string, { passed: number; failed: number; total: number }> = {};
        for (const r of results) {
            if (!byCategory[r.category]) byCategory[r.category] = { passed: 0, failed: 0, total: 0 };
            byCategory[r.category].total++;
            if (r.validation.passed) byCategory[r.category].passed++;
            else byCategory[r.category].failed++;
        }

        return NextResponse.json({
            projectId,
            collection: KNOWLEDGE_COLLECTION,
            timestamp: new Date().toISOString(),
            totalDuration_ms: totalDuration,
            summary: {
                totalQuestions: results.length,
                passed: totalPassed,
                failed: results.length - totalPassed,
                passRate: ((totalPassed / results.length) * 100).toFixed(1) + "%",
                averageSourceCoverage: (avgSourceCoverage * 100).toFixed(1) + "%",
                averageEntityCoverage: (avgEntityCoverage * 100).toFixed(1) + "%",
                averageOverallCoverage: (avgOverallCoverage * 100).toFixed(1) + "%",
                byCategory,
            },
            results,
        });
    } catch (error) {
        console.error("[Diagnostics Test] Error:", error);
        return NextResponse.json(
            { error: `Test failed: ${error instanceof Error ? error.message : String(error)}` },
            { status: 500 }
        );
    }
}
