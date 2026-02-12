/**
 * Knowledge Base Management API
 * 
 * GET /api/c/[projectId]/knowledge - Get knowledge base statistics
 * DELETE /api/c/[projectId]/knowledge - Reset/clear the knowledge base
 */

import { NextRequest, NextResponse } from "next/server";
import { MongoDBSyncStateRepository } from "@/src/infrastructure/repositories/mongodb.sync-state.repository";
import { MongoDBKnowledgeDocumentsRepository } from "@/src/infrastructure/repositories/mongodb.knowledge-documents.repository";
import { MongoDBKnowledgeEntitiesRepository } from "@/src/infrastructure/repositories/mongodb.knowledge-entities.repository";
import { QdrantClient } from "@qdrant/js-client-rest";

const syncStateRepository = new MongoDBSyncStateRepository();
const knowledgeDocumentsRepository = new MongoDBKnowledgeDocumentsRepository();
const knowledgeEntitiesRepository = new MongoDBKnowledgeEntitiesRepository();

// Initialize Qdrant client
const qdrantClient = new QdrantClient({
    url: process.env.QDRANT_URL || 'http://localhost:6333',
    apiKey: process.env.QDRANT_API_KEY || undefined,
});

export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;

    try {
        // Get document counts
        const documentsResult = await knowledgeDocumentsRepository.findByProjectId(projectId, { limit: 10000 });
        
        // Group by provider and type
        const stats: Record<string, { documents: number; types: Record<string, number> }> = {
            slack: { documents: 0, types: {} },
            jira: { documents: 0, types: {} },
            confluence: { documents: 0, types: {} },
        };

        for (const doc of documentsResult.items) {
            if (stats[doc.provider]) {
                stats[doc.provider].documents++;
                const docType = doc.metadata?.type || 'unknown';
                stats[doc.provider].types[docType] = (stats[doc.provider].types[docType] || 0) + 1;
            }
        }

        // Get entity counts
        const entitiesResult = await knowledgeEntitiesRepository.findByProjectId(projectId, { limit: 10000 });
        const entityStats: Record<string, number> = {};
        for (const entity of entitiesResult.items) {
            entityStats[entity.type] = (entityStats[entity.type] || 0) + 1;
        }

        return NextResponse.json({
            projectId,
            documents: {
                total: documentsResult.items.length,
                byProvider: stats,
            },
            entities: {
                total: entitiesResult.items.length,
                byType: entityStats,
            },
        });
    } catch (error) {
        console.error('[Knowledge API] Error:', error);
        return NextResponse.json(
            { error: 'Failed to fetch knowledge stats' },
            { status: 500 }
        );
    }
}

export async function DELETE(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;
    const body = await req.json().catch(() => ({}));
    const provider = body.provider; // Optional: only delete for specific provider

    console.log(`[Knowledge API] Deleting knowledge base for project ${projectId}${provider ? `, provider: ${provider}` : ''}`);

    try {
        // Delete knowledge documents
        if (provider) {
            await knowledgeDocumentsRepository.deleteByProvider(projectId, provider);
            console.log(`[Knowledge API] Deleted documents for provider ${provider}`);
        } else {
            await knowledgeDocumentsRepository.deleteByProjectId(projectId);
            console.log(`[Knowledge API] Deleted all documents for project`);
        }

        // Delete from Qdrant - use the correct knowledge_embeddings collection
        const collectionName = 'knowledge_embeddings';
        try {
            const collections = await qdrantClient.getCollections();
            if (collections.collections.some(c => c.name === collectionName)) {
                if (provider) {
                    // Delete points matching the provider and project
                    await qdrantClient.delete(collectionName, {
                        filter: {
                            must: [
                                { key: 'projectId', match: { value: projectId } },
                                { key: 'provider', match: { value: provider } }
                            ]
                        }
                    });
                    console.log(`[Knowledge API] Deleted embeddings for provider ${provider} from Qdrant`);
                } else {
                    // Delete all points for this project (not the entire collection)
                    await qdrantClient.delete(collectionName, {
                        filter: {
                            must: [
                                { key: 'projectId', match: { value: projectId } }
                            ]
                        }
                    });
                    console.log(`[Knowledge API] Deleted all embeddings for project ${projectId} from Qdrant`);
                }
            }
        } catch (qdrantError) {
            console.error('[Knowledge API] Qdrant error (non-fatal):', qdrantError);
        }

        // Reset sync states
        if (provider) {
            const syncState = await syncStateRepository.fetch(projectId, provider);
            if (syncState) {
                await syncStateRepository.upsert(projectId, provider, {
                    lastSyncedAt: null,
                    lastCursor: null,
                    totalDocuments: 0,
                    totalEmbeddings: 0,
                    lastError: null,
                    consecutiveErrors: 0,
                    status: 'idle',
                });
            }
        } else {
            await syncStateRepository.deleteByProject(projectId);
        }

        console.log(`[Knowledge API] Knowledge base reset complete`);

        return NextResponse.json({
            success: true,
            message: provider 
                ? `Knowledge base for ${provider} has been reset`
                : 'Entire knowledge base has been reset',
        });
    } catch (error) {
        console.error('[Knowledge API] Error:', error);
        return NextResponse.json(
            { error: 'Failed to reset knowledge base' },
            { status: 500 }
        );
    }
}
