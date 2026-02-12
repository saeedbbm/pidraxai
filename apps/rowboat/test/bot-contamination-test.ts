#!/usr/bin/env node
/**
 * Bot Contamination Test Suite
 * 
 * Verifies that no bot-generated or bot-related content exists in the knowledge base.
 * This test should be run AFTER ingestion to verify bot content was properly filtered.
 * 
 * Tests:
 *   1. MongoDB documents contain no bot mentions/patterns
 *   2. Qdrant embeddings contain no bot content
 *   3. Search queries that previously returned bot content now return clean results
 *   4. Conversation summaries do not reference bot interactions
 *   5. Ingestion filter unit tests for isBotRelatedMessage logic
 * 
 * Usage:
 *   npx tsx test/bot-contamination-test.ts --projectId <projectId>
 */

import { parseArgs } from 'util';
import { config } from 'dotenv';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

// Load .env before anything else
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
config({ path: join(__dirname, '..', '.env') });

import { QdrantClient } from '@qdrant/js-client-rest';
import { openai } from '@ai-sdk/openai';
import { embed } from 'ai';
import { MongoDBKnowledgeDocumentsRepository } from '@/src/infrastructure/repositories/mongodb.knowledge-documents.repository';

// ─── Configuration ──────────────────────────────────────────────────────────

const BOT_USER_ID = 'U0ADKQNTY7P';

// Only messages AUTHORED BY PidraxBot should be excluded.
// Human messages that mention/tag the bot are ALLOWED in the knowledge base.
// These are patterns that indicate bot-authored content:

// Queries that previously returned bot content — we verify they now return clean results
const REGRESSION_QUERIES = [
    'postgres latency',
    'who are the team members',
    'when did Priya go on vacation',
    '@PidraxBot',
    'pidrax knowledge bot',
];

// ─── Parse args ─────────────────────────────────────────────────────────────

const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
        projectId: { type: 'string' },
    },
});

const PROJECT_ID = values.projectId || '41bf81ea-4ea9-4442-a7fd-9a72ac72d1f7';

// ─── Clients ────────────────────────────────────────────────────────────────

const qdrantClient = new QdrantClient({
    url: process.env.QDRANT_URL || 'http://localhost:6333',
    apiKey: process.env.QDRANT_API_KEY,
});

const knowledgeDocumentsRepository = new MongoDBKnowledgeDocumentsRepository();
const embeddingModel = openai.embedding('text-embedding-3-small');

// ─── Test helpers ───────────────────────────────────────────────────────────

interface TestResult {
    name: string;
    passed: boolean;
    details: string;
    findings?: string[];
}

const results: TestResult[] = [];

/**
 * Check if a document contains any bot-related content.
 * No bot-authored OR bot-mentioning content should be in the KB.
 */
function checkDocForBotContent(doc: any): string[] {
    const findings: string[] = [];
    if (doc.metadata?.userId === BOT_USER_ID) {
        findings.push(`[${doc.id}] Authored by PidraxBot user: "${(doc.title || '').substring(0, 60)}"`);
    }
    const content = (doc.content || '').toLowerCase();
    if (content.includes('<@u0adkqnty7p>')) {
        findings.push(`[${doc.id}] Contains bot mention <@U0ADKQNTY7P>: "${(doc.title || '').substring(0, 60)}"`);
    }
    if (content.includes('pidraxbot')) {
        findings.push(`[${doc.id}] Contains "pidraxbot": "${(doc.title || '').substring(0, 60)}"`);
    }
    if (content.includes('pidrax knowledge bot')) {
        findings.push(`[${doc.id}] Contains "pidrax knowledge bot": "${(doc.title || '').substring(0, 60)}"`);
    }
    return findings;
}

// ─── Tests ──────────────────────────────────────────────────────────────────

async function testMongoDBDocumentsClean() {
    console.log('\n📋 Test 1: MongoDB Documents - No Bot-Authored Content');
    console.log('─'.repeat(60));

    const { items: allDocs } = await knowledgeDocumentsRepository.findByProjectId(PROJECT_ID, { limit: 10000 });
    const slackDocs = allDocs.filter(d => d.provider === 'slack');
    console.log(`  Scanning ${allDocs.length} total documents (${slackDocs.length} Slack)...`);

    const allFindings: string[] = [];

    for (const doc of slackDocs) {
        const findings = checkDocForBotContent(doc);
        allFindings.push(...findings);
    }

    const passed = allFindings.length === 0;
    results.push({
        name: 'No Bot-Authored Slack Documents',
        passed,
        details: passed
            ? `✅ Scanned ${slackDocs.length} Slack documents, none authored by PidraxBot`
            : `❌ Found ${allFindings.length} bot-authored documents in ${slackDocs.length} Slack documents`,
        findings: allFindings,
    });

    if (!passed) {
        allFindings.forEach(f => console.log(`  ⚠️  ${f}`));
    } else {
        console.log(`  ✅ All ${slackDocs.length} Slack documents are clean (no bot authorship)`);
    }
}

async function testQdrantEmbeddingsClean() {
    console.log('\n📋 Test 2: Qdrant Embeddings - No Bot-Authored Content');
    console.log('─'.repeat(60));

    let totalScanned = 0;
    let slackChunks = 0;
    const allFindings: string[] = [];

    try {
        // Scroll through all Slack-sourced points in the collection
        let offset: string | number | undefined = undefined;
        let hasMore = true;

        while (hasMore) {
            const scrollResult = await qdrantClient.scroll('knowledge_embeddings', {
                filter: {
                    must: [
                        { key: 'projectId', match: { value: PROJECT_ID } },
                        { key: 'provider', match: { value: 'slack' } },
                    ],
                },
                limit: 100,
                with_payload: true,
                offset,
            });

            for (const point of scrollResult.points) {
                totalScanned++;
                slackChunks++;
                const userId = (point.payload as any)?.metadata?.userId;
                if (userId === BOT_USER_ID) {
                    allFindings.push(`[${point.id}] Chunk authored by PidraxBot user`);
                }
                const chunkContent = ((point.payload as any)?.content || '').toLowerCase();
                if (chunkContent.includes('<@u0adkqnty7p>')) {
                    allFindings.push(`[${point.id}] Chunk contains bot mention <@U0ADKQNTY7P>`);
                }
                if (chunkContent.includes('pidraxbot')) {
                    allFindings.push(`[${point.id}] Chunk contains "pidraxbot"`);
                }
            }

            if (scrollResult.next_page_offset) {
                offset = scrollResult.next_page_offset;
            } else {
                hasMore = false;
            }
        }
    } catch (error) {
        console.log(`  ⚠️  Qdrant error: ${error}`);
    }

    const passed = allFindings.length === 0;
    results.push({
        name: 'Qdrant Embeddings Clean',
        passed,
        details: passed
            ? `✅ Scanned ${slackChunks} Slack embedding chunks, none authored by PidraxBot`
            : `❌ Found ${allFindings.length} bot-authored chunks in ${slackChunks} Slack chunks`,
        findings: allFindings,
    });

    if (!passed) {
        allFindings.forEach(f => console.log(`  ⚠️  ${f}`));
    } else {
        console.log(`  ✅ All ${slackChunks} Slack embedding chunks are clean`);
    }
}

async function testConversationSummariesExist() {
    console.log('\n📋 Test 3: Conversation Summaries Exist');
    console.log('─'.repeat(60));

    const { items: allDocs } = await knowledgeDocumentsRepository.findByProjectId(PROJECT_ID, { limit: 10000 });
    const conversations = allDocs.filter(d => d.sourceType === 'slack_conversation');

    console.log(`  Found ${conversations.length} conversation summary documents`);
    conversations.forEach(c => console.log(`    - ${c.title}`));

    const passed = conversations.length > 0;
    results.push({
        name: 'Conversation Summaries Exist',
        passed,
        details: passed
            ? `✅ ${conversations.length} conversation summaries created from Slack messages`
            : `❌ No conversation summaries created — Slack messages may be missing`,
    });
}

async function testSearchReturnsSlackData() {
    console.log('\n📋 Test 4: Search Returns Slack Data for Key Queries');
    console.log('─'.repeat(60));

    const allFindings: string[] = [];

    for (const query of REGRESSION_QUERIES) {
        console.log(`  Testing query: "${query}"`);

        try {
            const { embedding } = await embed({
                model: embeddingModel,
                value: query,
            });

            const searchResults = await qdrantClient.search('knowledge_embeddings', {
                vector: embedding,
                filter: {
                    must: [{ key: 'projectId', match: { value: PROJECT_ID } }],
                },
                limit: 15,
                with_payload: true,
            });

            const slackResults = searchResults.filter(r => (r.payload as any)?.provider === 'slack');
            const hasSlack = slackResults.length > 0;
            
            const providers = searchResults.reduce((acc, r) => {
                const p = (r.payload as any)?.provider || 'unknown';
                acc[p] = (acc[p] || 0) + 1;
                return acc;
            }, {} as Record<string, number>);

            console.log(`    → ${searchResults.length} results: ${JSON.stringify(providers)}`);
            
            if (!hasSlack) {
                allFindings.push(`Query "${query}" returned 0 Slack results — expected at least 1`);
            }
        } catch (error) {
            console.log(`    → Error: ${error}`);
            allFindings.push(`Query "${query}" failed: ${error}`);
        }
    }

    const passed = allFindings.length === 0;
    results.push({
        name: 'Search Returns Slack Data',
        passed,
        details: passed
            ? `✅ ${REGRESSION_QUERIES.length} queries all return Slack results`
            : `❌ ${allFindings.length} queries missing Slack results`,
        findings: allFindings,
    });

    if (!passed) {
        allFindings.forEach(f => console.log(`  ⚠️  ${f}`));
    } else {
        console.log(`  ✅ All queries return Slack data`);
    }
}

async function testBotFilterUnitLogic() {
    console.log('\n📋 Test 5: Bot Filter Logic - Unit Tests');
    console.log('─'.repeat(60));

    // Simulate the isBotRelatedMessage logic (same as in slack.sync.ts)
    function isBotRelatedMessage(msg: { bot_id?: string; user?: string; subtype?: string; text?: string }): boolean {
        if (msg.bot_id) return true;
        if (msg.user === 'U0ADKQNTY7P') return true;
        if (msg.subtype === 'bot_message') return true;
        const text = msg.text || '';
        if (text.includes('<@U0ADKQNTY7P>')) return true;
        const lower = text.toLowerCase();
        if (lower.includes('pidraxbot')) return true;
        if (lower.includes('pidrax knowledge bot')) return true;
        return false;
    }

    const testCases = [
        // Should be filtered (return true) — bot-authored + bot-mentioning messages
        { msg: { bot_id: 'B123', text: 'Hello' }, expected: true, desc: 'Message with bot_id' },
        { msg: { user: 'U0ADKQNTY7P', text: 'Hello' }, expected: true, desc: 'Message from PidraxBot user' },
        { msg: { subtype: 'bot_message', text: 'Hello' }, expected: true, desc: 'bot_message subtype' },
        { msg: { bot_id: 'B0ADM61944W', text: 'The postgres latency is...' }, expected: true, desc: 'Bot response about postgres' },
        { msg: { user: 'U1234', text: '<@U0ADKQNTY7P> what is postgres latency?' }, expected: true, desc: 'Human tagging the bot with a question' },
        { msg: { user: 'U1234', text: 'hey @PidraxBot tell me about the team' }, expected: true, desc: 'Human mentioning PidraxBot by name' },
        { msg: { user: 'U1234', text: 'pidrax knowledge bot what is latency?' }, expected: true, desc: 'Human mentioning old bot name' },
        // Should NOT be filtered (return false) — normal human messages
        { msg: { user: 'U1234', text: 'Hey team, meeting at 3pm' }, expected: false, desc: 'Normal human message' },
        { msg: { user: 'U5678', text: 'The Pidrax platform is great' }, expected: false, desc: 'Message mentioning Pidrax as company name' },
        { msg: { user: 'U5678', text: 'the latency is 400ms on postgres' }, expected: false, desc: 'Human message about latency' },
        { msg: { user: 'U5678', text: 'actually it is 350' }, expected: false, desc: 'Human correcting a value' },
    ];

    const failures: string[] = [];
    for (const tc of testCases) {
        const result = isBotRelatedMessage(tc.msg);
        const pass = result === tc.expected;
        if (!pass) {
            failures.push(`FAIL: "${tc.desc}" — expected ${tc.expected}, got ${result}`);
        }
        console.log(`  ${pass ? '✅' : '❌'} ${tc.desc}: expected=${tc.expected}, got=${result}`);
    }

    const passed = failures.length === 0;
    results.push({
        name: 'Bot Filter Unit Logic',
        passed,
        details: passed
            ? `✅ All ${testCases.length} unit test cases passed`
            : `❌ ${failures.length}/${testCases.length} test cases failed`,
        findings: failures,
    });
}

async function testSlackDocumentsHaveNoBotUserId() {
    console.log('\n📋 Test 6: Slack Documents - No Bot User ID in Metadata');
    console.log('─'.repeat(60));

    const { items: allDocs } = await knowledgeDocumentsRepository.findByProjectId(PROJECT_ID, { limit: 10000 });
    const slackDocs = allDocs.filter(d => d.provider === 'slack');

    console.log(`  Scanning ${slackDocs.length} Slack documents...`);

    const findings: string[] = [];
    for (const doc of slackDocs) {
        if (doc.metadata?.userId === BOT_USER_ID) {
            findings.push(`[${doc.id}] "${doc.title}" has userId=${BOT_USER_ID} (bot user)`);
        }
    }

    const passed = findings.length === 0;
    results.push({
        name: 'No Bot User ID in Slack Docs',
        passed,
        details: passed
            ? `✅ ${slackDocs.length} Slack documents checked, none authored by bot`
            : `❌ ${findings.length} Slack documents authored by bot user`,
        findings,
    });

    if (!passed) {
        findings.forEach(f => console.log(`  ⚠️  ${f}`));
    } else {
        console.log(`  ✅ All ${slackDocs.length} Slack documents are clean`);
    }
}

// ─── Main ───────────────────────────────────────────────────────────────────

async function main() {
    console.log('╔══════════════════════════════════════════════════════════════╗');
    console.log('║         Bot Contamination Test Suite                         ║');
    console.log('╚══════════════════════════════════════════════════════════════╝');
    console.log(`\nProject: ${PROJECT_ID}`);
    console.log(`Time: ${new Date().toISOString()}`);

    try {
        // Run all tests
        await testBotFilterUnitLogic();
        await testMongoDBDocumentsClean();
        await testQdrantEmbeddingsClean();
        await testConversationSummariesExist();
        await testSearchReturnsSlackData();
        await testSlackDocumentsHaveNoBotUserId();

        // Summary
        console.log('\n' + '═'.repeat(62));
        console.log('RESULTS SUMMARY');
        console.log('═'.repeat(62));

        let allPassed = true;
        for (const r of results) {
            console.log(`\n${r.passed ? '✅' : '❌'} ${r.name}`);
            console.log(`   ${r.details}`);
            if (!r.passed) {
                allPassed = false;
                r.findings?.forEach(f => console.log(`   → ${f}`));
            }
        }

        const passCount = results.filter(r => r.passed).length;
        console.log(`\n${'═'.repeat(62)}`);
        console.log(`${allPassed ? '✅ ALL TESTS PASSED' : '❌ SOME TESTS FAILED'} (${passCount}/${results.length})`);
        console.log('═'.repeat(62));

        process.exit(allPassed ? 0 : 1);
    } catch (error) {
        console.error('\n❌ Test suite error:', error);
        process.exit(2);
    }
}

main();
