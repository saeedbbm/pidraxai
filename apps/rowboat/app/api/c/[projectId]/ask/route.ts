import { NextRequest } from "next/server";
import { z } from "zod";
import { container } from "@/di/container";
import { IDataSourcesRepository } from "@/src/application/repositories/data-sources.repository.interface";
import { IProjectsRepository } from "@/src/application/repositories/projects.repository.interface";
import { openai } from "@ai-sdk/openai";
import { embed, streamText, tool } from "ai";
import { QdrantClient } from "@qdrant/js-client-rest";
import { MongoDBOAuthTokensRepository } from "@/src/infrastructure/repositories/mongodb.oauth-tokens.repository";
import { MongoDBKnowledgeEntitiesRepository } from "@/src/infrastructure/repositories/mongodb.knowledge-entities.repository";
import { MongoDBKnowledgeDocumentsRepository } from "@/src/infrastructure/repositories/mongodb.knowledge-documents.repository";
import { SlackClient } from "@/src/application/lib/integrations/slack";
import { JiraClient, ConfluenceClient } from "@/src/application/lib/integrations/atlassian";

// Initialize repositories
const oauthTokensRepository = new MongoDBOAuthTokensRepository();
const knowledgeEntitiesRepository = new MongoDBKnowledgeEntitiesRepository();
const knowledgeDocumentsRepository = new MongoDBKnowledgeDocumentsRepository();

// Initialize Qdrant client
const qdrantClient = new QdrantClient({
    url: process.env.QDRANT_URL || "http://localhost:6333",
    apiKey: process.env.QDRANT_API_KEY,
});

// Embedding model
const embeddingModel = openai.embedding("text-embedding-3-small");

// Request schema
const AskRequest = z.object({
    message: z.string().min(1),
});

export const maxDuration = 60;

export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;

    // Parse request
    let data;
    try {
        const body = await req.json();
        data = AskRequest.parse(body);
    } catch (e) {
        return Response.json({ error: "Invalid request" }, { status: 400 });
    }

    const { message } = data;

    try {
        // Verify project exists
        const projectsRepository = container.resolve<IProjectsRepository>('projectsRepository');
        const project = await projectsRepository.fetch(projectId);
        if (!project) {
            return Response.json({ error: "Project not found" }, { status: 404 });
        }

        // Get OAuth tokens for integrations
        const slackToken = await oauthTokensRepository.fetchByProjectAndProvider(projectId, 'slack');
        const atlassianToken = await oauthTokensRepository.fetchByProjectAndProvider(projectId, 'atlassian');

        console.log(`[Ask] Connected integrations - Slack: ${slackToken ? 'yes' : 'no'}, Atlassian: ${atlassianToken ? 'yes' : 'no'}`);

        // Initialize clients
        const slackClient = slackToken ? new SlackClient(slackToken.accessToken) : null;
        const jiraClient = atlassianToken && atlassianToken.metadata?.cloudId 
            ? new JiraClient(atlassianToken.accessToken, atlassianToken.metadata.cloudId) : null;
        const confluenceClient = atlassianToken && atlassianToken.metadata?.cloudId 
            ? new ConfluenceClient(atlassianToken.accessToken, atlassianToken.metadata.cloudId) : null;

        // Get all data sources for RAG
        const dataSourcesRepository = container.resolve<IDataSourcesRepository>('dataSourcesRepository');
        const sources: any[] = [];
        let cursor = undefined;
        do {
            const resp = await dataSourcesRepository.list(projectId, { active: true }, cursor);
            sources.push(...resp.items);
            cursor = resp.nextCursor;
        } while (cursor);

        const sourceIds = sources.map(s => s.id);

        // Search knowledge base for context (RAG)
        let ragContext = "";
        if (sourceIds.length > 0) {
            const { embedding } = await embed({
                model: embeddingModel,
                value: message,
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
                ragContext = chunks.join("\n\n---\n\n");
            }
        }

        // Search entities
        const entities = await knowledgeEntitiesRepository.searchByName(projectId, message, { limit: 5 });
        const entitiesContext = entities.length > 0 ? entities.map(e => {
            const meta = e.metadata as Record<string, any>;
            const lines = [`${e.type}: ${e.name}`];
            if (e.aliases.length > 0) lines.push(`  Aliases: ${e.aliases.join(', ')}`);
            if (meta.role) lines.push(`  Role: ${meta.role}`);
            if (meta.team) lines.push(`  Team: ${meta.team}`);
            if (meta.responsibilities?.length > 0) lines.push(`  Responsibilities: ${meta.responsibilities.join(', ')}`);
            if (meta.workingOn?.length > 0) lines.push(`  Working on: ${meta.workingOn.join(', ')}`);
            if (meta.status) lines.push(`  Status: ${meta.status}`);
            if (meta.description) lines.push(`  Description: ${meta.description}`);
            return lines.join('\n');
        }).join('\n\n') : "";

        // Search knowledge documents
        const { items: knowledgeDocs } = await knowledgeDocumentsRepository.findByProjectId(projectId, { limit: 10 });
        const docsContext = knowledgeDocs.length > 0 ? knowledgeDocs.slice(0, 5).map(d => 
            `[${d.provider}/${d.sourceType}: ${d.title}]\n${d.content.substring(0, 500)}...`
        ).join('\n\n---\n\n') : "";

        // Build available integrations list
        const integrations: string[] = [];
        if (slackClient) integrations.push("Slack (list channels, send messages)");
        if (jiraClient) integrations.push("Jira (list projects, search issues, get issue details, create issues)");
        if (confluenceClient) integrations.push("Confluence (list spaces, get pages, search content)");

        // Build the system prompt
        const systemPrompt = `You are a helpful AI assistant for a company. You can answer questions about the team and company based on the knowledge base, and you can also interact with connected tools.

${ragContext ? `## Knowledge Base Context (RAG)\n${ragContext}\n` : ""}
${entitiesContext ? `## Entity Information\n${entitiesContext}\n` : ""}
${docsContext ? `## Knowledge Documents\n${docsContext}\n` : ""}

## Available Integrations
${integrations.length > 0 ? integrations.map(i => `- ${i}`).join('\n') : "No integrations connected yet."}

## Instructions
- Answer questions accurately and helpfully based on the knowledge base
- Use the available tools when the user asks about Slack channels, Jira projects/issues, or Confluence spaces/pages
- Be concise but complete
- If you use a tool, summarize the results in a friendly way
- When asked about a person, include their role, team, and what they're working on
- When asked about a project, include its status and who's involved`;

        // Define tools
        const tools: Record<string, any> = {};

        // Slack tools
        if (slackClient) {
            tools.slack_list_channels = tool({
                description: "List all Slack channels in the workspace",
                parameters: z.object({}),
                execute: async () => {
                    try {
                        const channels: any[] = [];
                        for await (const channel of slackClient.listAllChannels()) {
                            channels.push({
                                id: channel.id,
                                name: channel.name,
                                isPrivate: channel.is_private,
                                memberCount: channel.num_members,
                                topic: channel.topic?.value,
                            });
                            if (channels.length >= 20) break;
                        }
                        return { channels, count: channels.length };
                    } catch (error) {
                        return { error: `Failed to list channels: ${error}` };
                    }
                },
            });

            tools.slack_send_message = tool({
                description: "Send a message to a Slack channel",
                parameters: z.object({
                    channel: z.string().describe("The channel ID or name to send to"),
                    text: z.string().describe("The message text to send"),
                }),
                execute: async ({ channel, text }) => {
                    try {
                        const result = await slackClient.postMessage(channel, text);
                        return { success: true, ts: result.ts, channel: result.channel };
                    } catch (error) {
                        return { error: `Failed to send message: ${error}` };
                    }
                },
            });
        }

        // Jira tools
        if (jiraClient) {
            tools.jira_list_projects = tool({
                description: "List all Jira projects accessible to the user",
                parameters: z.object({}),
                execute: async () => {
                    try {
                        const projects = await jiraClient.listProjects();
                        return projects.map(p => ({
                            key: p.key,
                            name: p.name,
                            lead: p.lead?.displayName,
                            type: p.projectTypeKey,
                        }));
                    } catch (error) {
                        return { error: `Failed to list projects: ${error}` };
                    }
                },
            });

            tools.jira_search_issues = tool({
                description: "Search for Jira issues using JQL query",
                parameters: z.object({
                    jql: z.string().describe("JQL query string. Examples: 'type = Bug', 'project = PROJ AND status = Open'"),
                    maxResults: z.number().optional().default(20).describe("Maximum number of results"),
                }),
                execute: async ({ jql, maxResults }) => {
                    try {
                        const result = await jiraClient.searchIssues(jql, { maxResults: maxResults || 20 });
                        return {
                            total: result.total,
                            issues: result.issues.map(i => ({
                                key: i.key,
                                summary: i.fields.summary,
                                status: i.fields.status?.name,
                                assignee: i.fields.assignee?.displayName,
                                type: i.fields.issuetype?.name,
                                priority: i.fields.priority?.name,
                            })),
                        };
                    } catch (error) {
                        return { error: `Failed to search issues: ${error}` };
                    }
                },
            });

            tools.jira_get_issue = tool({
                description: "Get details of a specific Jira issue by its key",
                parameters: z.object({
                    issueKey: z.string().describe("The issue key like PROJ-123"),
                }),
                execute: async ({ issueKey }) => {
                    try {
                        const issue = await jiraClient.getIssue(issueKey);
                        return {
                            key: issue.key,
                            summary: issue.fields.summary,
                            description: issue.fields.description,
                            status: issue.fields.status?.name,
                            assignee: issue.fields.assignee?.displayName,
                            reporter: issue.fields.reporter?.displayName,
                            type: issue.fields.issuetype?.name,
                            priority: issue.fields.priority?.name,
                            labels: issue.fields.labels,
                            created: issue.fields.created,
                            updated: issue.fields.updated,
                        };
                    } catch (error) {
                        return { error: `Failed to get issue: ${error}` };
                    }
                },
            });

            tools.jira_create_issue = tool({
                description: "Create a new Jira issue",
                parameters: z.object({
                    projectKey: z.string().describe("The project key (e.g., 'PROJ')"),
                    summary: z.string().describe("Issue title/summary"),
                    description: z.string().optional().describe("Issue description"),
                    issueType: z.string().optional().default("Task").describe("Issue type: Task, Bug, Story, etc."),
                }),
                execute: async ({ projectKey, summary, description, issueType }) => {
                    try {
                        const result = await jiraClient.createIssue({
                            projectKey,
                            summary,
                            description,
                            issueType: issueType || "Task",
                        });
                        return { success: true, key: result.key, id: result.id };
                    } catch (error) {
                        return { error: `Failed to create issue: ${error}` };
                    }
                },
            });
        }

        // Confluence tools
        if (confluenceClient) {
            tools.confluence_list_spaces = tool({
                description: "List all Confluence spaces",
                parameters: z.object({}),
                execute: async () => {
                    try {
                        const spaces: any[] = [];
                        for await (const space of confluenceClient.listAllSpaces()) {
                            spaces.push({
                                id: space.id,
                                key: space.key,
                                name: space.name,
                                type: space.type,
                            });
                            if (spaces.length >= 20) break;
                        }
                        return { spaces, count: spaces.length };
                    } catch (error) {
                        return { error: `Failed to list spaces: ${error}` };
                    }
                },
            });

            tools.confluence_search = tool({
                description: "Search Confluence content using CQL",
                parameters: z.object({
                    cql: z.string().describe("CQL query string. Example: 'text ~ \"keyword\"'"),
                    limit: z.number().optional().default(10).describe("Maximum results"),
                }),
                execute: async ({ cql, limit }) => {
                    try {
                        const result = await confluenceClient.search(cql, { limit: limit || 10 });
                        return result.results.map(r => ({
                            title: r.title,
                            excerpt: r.excerpt,
                            url: r.url,
                            lastModified: r.lastModified,
                        }));
                    } catch (error) {
                        return { error: `Failed to search: ${error}` };
                    }
                },
            });

            tools.confluence_get_page = tool({
                description: "Get the content of a specific Confluence page",
                parameters: z.object({
                    pageId: z.string().describe("The Confluence page ID"),
                }),
                execute: async ({ pageId }) => {
                    try {
                        const page = await confluenceClient.getPage(pageId);
                        return {
                            id: page.id,
                            title: page.title,
                            body: page.body?.storage?.value?.substring(0, 2000),
                            version: page.version?.number,
                            url: page._links?.webui,
                        };
                    } catch (error) {
                        return { error: `Failed to get page: ${error}` };
                    }
                },
            });
        }

        // Stream the response with tools
        const result = streamText({
            model: openai("gpt-4o-mini"),
            system: systemPrompt,
            prompt: message,
            tools: Object.keys(tools).length > 0 ? tools : undefined,
            maxSteps: 5,
        });

        // Create SSE stream
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
            async start(controller) {
                try {
                    for await (const chunk of result.textStream) {
                        controller.enqueue(
                            encoder.encode(`data: ${JSON.stringify({ content: chunk })}\n\n`)
                        );
                    }
                    controller.enqueue(
                        encoder.encode(`data: ${JSON.stringify({ done: true })}\n\n`)
                    );
                } catch (error) {
                    console.error("Stream error:", error);
                    controller.enqueue(
                        encoder.encode(`data: ${JSON.stringify({ error: "Stream failed" })}\n\n`)
                    );
                } finally {
                    controller.close();
                }
            },
        });

        return new Response(stream, {
            headers: {
                "Content-Type": "text/event-stream",
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
            },
        });
    } catch (error) {
        console.error("Ask API error:", error);
        return Response.json({ error: "Internal server error" }, { status: 500 });
    }
}
