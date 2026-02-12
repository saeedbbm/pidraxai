#!/usr/bin/env node
/**
 * Integration Test Script
 * 
 * Runs the golden answers test suite against the knowledge base
 * and generates a coverage report.
 * 
 * Usage:
 *   npm run test:integration -- --projectId <projectId>
 */

import { parseArgs } from 'util';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { openai } from '@ai-sdk/openai';
import { generateText, embed } from 'ai';
import { QdrantClient } from '@qdrant/js-client-rest';
import { MongoDBKnowledgeDocumentsRepository } from '@/src/infrastructure/repositories/mongodb.knowledge-documents.repository';
import { MongoDBKnowledgeEntitiesRepository } from '@/src/infrastructure/repositories/mongodb.knowledge-entities.repository';
import { CoverageTracker, GoldenAnswer } from '@/src/application/lib/validation/coverage-tracker';

interface GoldenAnswersFile {
    version: string;
    description: string;
    questions: GoldenAnswer[];
    entities: Record<string, any>;
}

// Initialize
const knowledgeDocumentsRepository = new MongoDBKnowledgeDocumentsRepository();
const knowledgeEntitiesRepository = new MongoDBKnowledgeEntitiesRepository();
const coverageTracker = new CoverageTracker(knowledgeDocumentsRepository, knowledgeEntitiesRepository);

const qdrantClient = new QdrantClient({
    url: process.env.QDRANT_URL || 'http://localhost:6333',
    apiKey: process.env.QDRANT_API_KEY,
});

const embeddingModel = openai.embedding('text-embedding-3-small');

async function searchKnowledgeBase(projectId: string, query: string): Promise<Array<{
    sourceId: string;
    provider: string;
    sourceType: string;
    title: string;
    content: string;
    score: number;
    documentId: string;
    metadata: Record<string, any>;
}>> {
    try {
        const { embedding } = await embed({
            model: embeddingModel,
            value: query,
        });

        // Search the knowledge_embeddings collection (NOT the legacy 'embeddings' collection)
        const searchResults = await qdrantClient.search('knowledge_embeddings', {
            vector: embedding,
            filter: {
                must: [
                    { key: 'projectId', match: { value: projectId } },
                ],
            },
            limit: 10,
            with_payload: true,
        });

        return searchResults.map((point: any) => ({
            sourceId: point.payload?.sourceId || '',
            provider: point.payload?.provider || '',
            sourceType: point.payload?.sourceType || '',
            title: point.payload?.title || '',
            content: point.payload?.content || '',
            score: point.score || 0,
            documentId: point.payload?.documentId || '',
            metadata: point.payload?.metadata || {},
        }));
    } catch (error) {
        console.error('RAG search error:', error);
        return [];
    }
}

async function searchEntities(projectId: string, query: string) {
    return knowledgeEntitiesRepository.searchByName(projectId, query, { limit: 5 });
}

async function generateAnswer(question: string, context: string, entities: string): Promise<string> {
    const { text } = await generateText({
        model: openai('gpt-4o-mini'),
        system: `You are a helpful AI assistant answering questions about a company.
Use the provided context and entity information to answer accurately.

${context ? `## Knowledge Base Context\n${context}\n` : ''}
${entities ? `## Entity Information\n${entities}\n` : ''}

Be concise and accurate.`,
        prompt: question,
    });
    return text;
}

async function runTest(projectId: string, goldenAnswers: GoldenAnswer[]): Promise<void> {
    const results: any[] = [];
    
    console.log('\n=== STARTING INTEGRATION TESTS ===\n');
    console.log(`Testing ${goldenAnswers.length} questions against project ${projectId}\n`);

    for (const golden of goldenAnswers) {
        console.log(`\n--- Question ${golden.id}: "${golden.question}" ---`);
        
        // Start tracking
        coverageTracker.startQuery(golden.id, golden.question);
        
        // Search knowledge base
        const ragResults = await searchKnowledgeBase(projectId, golden.question);
        console.log(`  RAG results: ${ragResults.length} documents`);
        
        for (const result of ragResults) {
            coverageTracker.addSourceConsulted(
                result.provider,
                result.sourceId || result.documentId,
                result.sourceType,
                result.title,
                result.score
            );
            console.log(`    ${result.provider}/${result.sourceType}: "${result.title?.substring(0, 50)}" (score: ${result.score.toFixed(3)})`);
        }

        // Search entities
        const entityResults = await searchEntities(projectId, golden.question);
        console.log(`  Entity results: ${entityResults.length} entities`);
        
        for (const entity of entityResults) {
            coverageTracker.addEntityFound(
                entity.id,
                entity.type,
                entity.name,
                ['name', 'aliases'],
                1.0
            );
        }

        // Build context
        const context = ragResults.map(r => `[${r.title}]\n${r.content}`).join('\n\n---\n\n');
        const entitiesContext = entityResults.map(e => {
            const meta = e.metadata as Record<string, any>;
            return `${e.type}: ${e.name} (${e.aliases.join(', ')})\n  ${JSON.stringify(meta)}`;
        }).join('\n');

        // Generate answer
        const answer = await generateAnswer(golden.question, context, entitiesContext);
        console.log(`  Generated answer: "${answer.substring(0, 100)}..."`);

        // Validate answer
        const validation = coverageTracker.validateAnswer(answer, golden);
        console.log(`  Validation: ${validation.isCorrect ? '✓ PASS' : '✗ FAIL'}`);
        
        if (!validation.isCorrect) {
            if (validation.missingExpected.length > 0) {
                console.log(`    Missing: ${validation.missingExpected.join(', ')}`);
            }
            if (validation.containsUnexpected.length > 0) {
                console.log(`    Unexpected: ${validation.containsUnexpected.join(', ')}`);
            }
        }

        // End tracking
        const coverage = coverageTracker.endQuery(
            golden.expectedSources,
            golden.expectedEntities
        );
        
        results.push({
            golden,
            answer,
            validation,
            coverage,
        });
    }

    // Generate report
    const report = coverageTracker.generateReport(results.map(r => r.coverage));
    console.log('\n' + coverageTracker.formatReport(report));

    // Summary
    console.log('\n=== TEST SUMMARY ===\n');
    const passed = results.filter(r => r.validation.isCorrect).length;
    const failed = results.length - passed;
    console.log(`Total: ${results.length}`);
    console.log(`Passed: ${passed} (${((passed / results.length) * 100).toFixed(1)}%)`);
    console.log(`Failed: ${failed}`);
    console.log(`Average Coverage: ${(report.averageOverallCoverage * 100).toFixed(1)}%`);
    
    if (failed > 0) {
        console.log('\nFailed questions:');
        for (const r of results.filter(r => !r.validation.isCorrect)) {
            console.log(`  - ${r.golden.id}: ${r.golden.question}`);
        }
    }
}

async function main(): Promise<void> {
    const { values } = parseArgs({
        args: process.argv.slice(2),
        options: {
            projectId: { type: 'string' },
            goldenFile: { type: 'string' },
        },
    });

    const { projectId, goldenFile } = values;

    if (!projectId) {
        console.error('Error: --projectId is required');
        process.exit(1);
    }

    // Load golden answers
    const goldenFilePath = goldenFile || join(__dirname, 'golden-answers.json');
    console.log(`Loading golden answers from ${goldenFilePath}`);
    
    const goldenContent = await readFile(goldenFilePath, 'utf-8');
    const goldenData: GoldenAnswersFile = JSON.parse(goldenContent);
    
    console.log(`Loaded ${goldenData.questions.length} test questions`);

    await runTest(projectId, goldenData.questions);
    
    process.exit(0);
}

main().catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
});
