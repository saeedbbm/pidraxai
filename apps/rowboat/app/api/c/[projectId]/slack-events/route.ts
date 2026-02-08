import { NextRequest } from "next/server";
import { openai } from "@ai-sdk/openai";
import { generateText, embed } from "ai";
import { QdrantClient } from "@qdrant/js-client-rest";
import { verifySlackSignature, SlackClient } from "@/src/application/lib/integrations/slack";
import { MongoDBOAuthTokensRepository } from "@/src/infrastructure/repositories/mongodb.oauth-tokens.repository";
import { MongoDBKnowledgeDocumentsRepository } from "@/src/infrastructure/repositories/mongodb.knowledge-documents.repository";
import { MongoDBKnowledgeEntitiesRepository } from "@/src/infrastructure/repositories/mongodb.knowledge-entities.repository";
import { container } from "@/di/container";
import { IProjectsRepository } from "@/src/application/repositories/projects.repository.interface";

const oauthTokensRepository = new MongoDBOAuthTokensRepository();
const knowledgeDocumentsRepository = new MongoDBKnowledgeDocumentsRepository();
const knowledgeEntitiesRepository = new MongoDBKnowledgeEntitiesRepository();

// Initialize Qdrant client
const qdrantClient = new QdrantClient({
    url: process.env.QDRANT_URL || "http://localhost:6333",
    apiKey: process.env.QDRANT_API_KEY,
});

const embeddingModel = openai.embedding("text-embedding-3-small");

interface SlackEvent {
    type: string;
    user?: string;
    text?: string;
    channel?: string;
    ts?: string;
    thread_ts?: string;
    event_ts?: string;
    bot_id?: string;
}

interface SlackEventPayload {
    token?: string;
    type: string;
    challenge?: string;
    event?: SlackEvent;
    team_id?: string;
    api_app_id?: string;
}

/**
 * POST /api/c/[projectId]/slack-events
 * 
 * Handles Slack events (app_mention, message, etc.)
 */
export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;

    // Get raw body for signature verification
    const body = await req.text();
    const payload = JSON.parse(body) as SlackEventPayload;

    console.log(`[SlackEvents] Received event type: ${payload.type} for project ${projectId}`);

    // Handle URL verification challenge
    if (payload.type === 'url_verification') {
        console.log('[SlackEvents] URL verification challenge');
        return Response.json({ challenge: payload.challenge });
    }

    // Verify signature in production
    if (process.env.SLACK_SIGNING_SECRET) {
        const signature = req.headers.get('X-Slack-Signature') || '';
        const timestamp = req.headers.get('X-Slack-Request-Timestamp') || '';
        
        if (!verifySlackSignature(signature, timestamp, body, process.env.SLACK_SIGNING_SECRET)) {
            console.error('[SlackEvents] Invalid signature');
            return Response.json({ error: 'Invalid signature' }, { status: 401 });
        }
    }

    // Handle events
    if (payload.type === 'event_callback' && payload.event) {
        const event = payload.event;
        
        // Ignore bot messages to prevent loops
        if (event.bot_id) {
            console.log('[SlackEvents] Ignoring bot message');
            return Response.json({ ok: true });
        }

        // Handle app_mention
        if (event.type === 'app_mention') {
            console.log(`[SlackEvents] App mentioned by ${event.user} in ${event.channel}`);
            
            // Process asynchronously to avoid Slack timeout
            processAppMention(projectId, event).catch(err => {
                console.error('[SlackEvents] Error processing mention:', err);
            });
            
            return Response.json({ ok: true });
        }

        // Handle messages in threads (for feedback/corrections)
        if (event.type === 'message' && event.thread_ts && !event.bot_id) {
            console.log(`[SlackEvents] Thread reply from ${event.user}`);
            
            // Check if this is a reply to our message (potential correction)
            processThreadReply(projectId, event).catch(err => {
                console.error('[SlackEvents] Error processing thread reply:', err);
            });
            
            return Response.json({ ok: true });
        }
    }

    return Response.json({ ok: true });
}

/**
 * Process an app_mention event
 */
async function processAppMention(projectId: string, event: SlackEvent): Promise<void> {
    if (!event.text || !event.channel) {
        return;
    }

    // Get OAuth token for Slack
    const token = await oauthTokensRepository.fetchByProjectAndProvider(projectId, 'slack');
    if (!token) {
        console.error('[SlackEvents] No Slack token found for project');
        return;
    }

    const client = new SlackClient(token.accessToken);

    // Remove bot mention from text
    const question = event.text.replace(/<@[A-Z0-9]+>/g, '').trim();
    
    if (!question) {
        await client.postMessage(event.channel, "Hi! How can I help you?", {
            threadTs: event.thread_ts || event.ts,
        });
        return;
    }

    console.log(`[SlackEvents] Processing question: "${question}"`);

    try {
        // Search knowledge base
        const context = await searchKnowledgeBase(projectId, question);
        
        // Search entities
        const entities = await searchEntities(projectId, question);

        // Generate response
        const response = await generateResponse(question, context, entities);

        // Post reply in thread
        await client.postMessage(event.channel, response, {
            threadTs: event.thread_ts || event.ts,
        });

        console.log(`[SlackEvents] Posted response to ${event.channel}`);
    } catch (error) {
        console.error('[SlackEvents] Error generating response:', error);
        
        await client.postMessage(
            event.channel, 
            "I'm sorry, I encountered an error processing your question. Please try again.",
            { threadTs: event.thread_ts || event.ts }
        );
    }
}

/**
 * Process a thread reply (potential feedback/correction)
 */
async function processThreadReply(projectId: string, event: SlackEvent): Promise<void> {
    if (!event.text || !event.channel || !event.thread_ts) {
        return;
    }

    // Get OAuth token for Slack
    const token = await oauthTokensRepository.fetchByProjectAndProvider(projectId, 'slack');
    if (!token) {
        return;
    }

    const client = new SlackClient(token.accessToken);

    // Get thread to see if we replied in it
    const thread = await client.getAllThreadReplies(event.channel, event.thread_ts);
    
    // Check if our bot replied in this thread
    const botUserId = token.metadata?.botUserId;
    const ourReplies = thread.filter(m => m.user === botUserId);
    
    if (ourReplies.length === 0) {
        return; // We didn't participate in this thread
    }

    const text = event.text.toLowerCase();

    // Check if this looks like a correction
    const correctionIndicators = [
        'actually', 'correction', 'no,', 'wrong', 'incorrect',
        'not right', 'should be', 'is actually', 'that\'s not',
    ];

    const isCorrection = correctionIndicators.some(ind => text.includes(ind));

    if (isCorrection) {
        console.log(`[SlackEvents] Detected correction from ${event.user}: "${event.text}"`);
        
        // Extract the correction and store it
        await processCorrectionFeedback(projectId, event, ourReplies);
        
        // Acknowledge the feedback
        await client.postMessage(
            event.channel,
            "Thanks for the correction! I've noted this and will use it to improve my knowledge.",
            { threadTs: event.thread_ts }
        );
    }
}

/**
 * Process correction feedback and update knowledge base
 */
async function processCorrectionFeedback(
    projectId: string,
    correctionEvent: SlackEvent,
    botReplies: { text?: string; ts: string }[]
): Promise<void> {
    // Get the original question (first message in thread minus bot mention)
    // And our incorrect answer
    const originalAnswer = botReplies.map(r => r.text).join('\n');
    const correction = correctionEvent.text || '';

    // Store this as a feedback document
    await knowledgeDocumentsRepository.create({
        projectId,
        provider: 'slack',
        sourceType: 'slack_thread',
        sourceId: `feedback:${correctionEvent.thread_ts}:${correctionEvent.ts}`,
        title: 'User Correction Feedback',
        content: `CORRECTION FEEDBACK
Original Answer: ${originalAnswer}
User Correction: ${correction}
From User: ${correctionEvent.user}
Timestamp: ${correctionEvent.ts}`,
        metadata: {
            type: 'correction_feedback',
            originalAnswer,
            correction,
            userId: correctionEvent.user,
            channelId: correctionEvent.channel,
            threadTs: correctionEvent.thread_ts,
        },
        entityRefs: [],
        syncedAt: new Date().toISOString(),
        sourceCreatedAt: new Date(parseFloat(correctionEvent.ts || '0') * 1000).toISOString(),
    });

    console.log(`[SlackEvents] Stored correction feedback for thread ${correctionEvent.thread_ts}`);
}

/**
 * Search the knowledge base for relevant documents
 */
async function searchKnowledgeBase(projectId: string, query: string): Promise<string> {
    try {
        const { embedding } = await embed({
            model: embeddingModel,
            value: query,
        });

        const searchResults = await qdrantClient.query("embeddings", {
            query: embedding,
            filter: {
                must: [
                    { key: "projectId", match: { value: projectId } },
                ],
            },
            limit: 5,
            with_payload: true,
        });

        if (searchResults.points.length > 0) {
            const chunks = searchResults.points.map((point: any) => {
                const payload = point.payload as { content?: string; title?: string };
                return `[${payload.title || 'Document'}]\n${payload.content || ''}`;
            });
            return chunks.join('\n\n---\n\n');
        }
    } catch (error) {
        console.error('[SlackEvents] RAG search error:', error);
    }

    return '';
}

/**
 * Search for relevant entities
 */
async function searchEntities(projectId: string, query: string): Promise<string> {
    try {
        // Search by name/alias
        const entities = await knowledgeEntitiesRepository.searchByName(projectId, query, { limit: 5 });
        
        if (entities.length > 0) {
            return entities.map(e => {
                const meta = e.metadata as Record<string, any>;
                const details: string[] = [`${e.type}: ${e.name}`];
                
                if (e.aliases.length > 0) {
                    details.push(`  Also known as: ${e.aliases.join(', ')}`);
                }
                
                if (e.type === 'person') {
                    if (meta.role) details.push(`  Role: ${meta.role}`);
                    if (meta.team) details.push(`  Team: ${meta.team}`);
                    if (meta.responsibilities?.length > 0) {
                        details.push(`  Responsibilities: ${meta.responsibilities.join(', ')}`);
                    }
                    if (meta.workingOn?.length > 0) {
                        details.push(`  Working on: ${meta.workingOn.join(', ')}`);
                    }
                } else if (e.type === 'project') {
                    if (meta.status) details.push(`  Status: ${meta.status}`);
                    if (meta.lead) details.push(`  Lead: ${meta.lead}`);
                    if (meta.jiraKey) details.push(`  Jira: ${meta.jiraKey}`);
                } else if (e.type === 'team') {
                    if (meta.lead) details.push(`  Lead: ${meta.lead}`);
                    if (meta.members?.length > 0) {
                        details.push(`  Members: ${meta.members.join(', ')}`);
                    }
                } else if (e.type === 'system') {
                    if (meta.owner) details.push(`  Owner: ${meta.owner}`);
                    if (meta.technologies?.length > 0) {
                        details.push(`  Tech: ${meta.technologies.join(', ')}`);
                    }
                }
                
                return details.join('\n');
            }).join('\n\n');
        }
    } catch (error) {
        console.error('[SlackEvents] Entity search error:', error);
    }

    return '';
}

/**
 * Generate a response using the LLM
 */
async function generateResponse(
    question: string,
    context: string,
    entities: string
): Promise<string> {
    const systemPrompt = `You are a helpful AI assistant for a company. Answer questions based on the provided knowledge base and entity information.

## Instructions
- Be concise but complete
- If you're not sure about something, say so
- Reference specific sources when possible (e.g., "According to the system architecture docs...")
- If asked about a person, include their role, team, and what they're working on
- If asked about a project, include its status and who's involved
- Use casual, friendly tone appropriate for Slack

${context ? `## Knowledge Base Context\n${context}\n` : ''}
${entities ? `## Entity Information\n${entities}\n` : ''}

If you don't have enough information to answer the question, say so honestly.`;

    const { text } = await generateText({
        model: openai("gpt-4o-mini"),
        system: systemPrompt,
        prompt: question,
    });

    return text;
}
