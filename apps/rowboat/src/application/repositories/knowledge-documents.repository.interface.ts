import { z } from "zod";
import { 
    KnowledgeDocument, 
    CreateKnowledgeDocumentSchema, 
    UpdateKnowledgeDocumentSchema 
} from "@/src/entities/models/knowledge-document";

export interface IKnowledgeDocumentsRepository {
    // CRUD operations
    create(data: z.infer<typeof CreateKnowledgeDocumentSchema>): Promise<z.infer<typeof KnowledgeDocument>>;
    fetch(id: string): Promise<z.infer<typeof KnowledgeDocument> | null>;
    update(id: string, data: z.infer<typeof UpdateKnowledgeDocumentSchema>): Promise<z.infer<typeof KnowledgeDocument>>;
    delete(id: string): Promise<void>;
    
    // Queries
    findByProjectId(
        projectId: string, 
        options?: { 
            provider?: string;
            sourceType?: string;
            embeddingStatus?: string;
            cursor?: string; 
            limit?: number;
            includeDeleted?: boolean;
        }
    ): Promise<{ items: z.infer<typeof KnowledgeDocument>[]; nextCursor?: string }>;
    
    findBySourceId(
        projectId: string, 
        provider: string, 
        sourceId: string
    ): Promise<z.infer<typeof KnowledgeDocument> | null>;
    
    findByParentId(
        projectId: string, 
        parentId: string
    ): Promise<z.infer<typeof KnowledgeDocument>[]>;
    
    // For sync workers
    findPendingEmbedding(
        projectId: string,
        limit?: number
    ): Promise<z.infer<typeof KnowledgeDocument>[]>;
    
    // Bulk operations
    bulkCreate(
        items: z.infer<typeof CreateKnowledgeDocumentSchema>[]
    ): Promise<z.infer<typeof KnowledgeDocument>[]>;
    
    bulkUpdateEmbeddingStatus(
        ids: string[], 
        status: 'pending' | 'ready' | 'error',
        error?: string
    ): Promise<void>;
    
    deleteByProjectId(projectId: string): Promise<void>;
    deleteByProvider(projectId: string, provider: string): Promise<void>;
    
    // Get all documents for a provider (for embedding generation)
    findByProjectAndProvider(
        projectId: string,
        provider: string,
        options?: { limit?: number }
    ): Promise<{ items: z.infer<typeof KnowledgeDocument>[] }>;
    
    // Stats
    countByProjectId(
        projectId: string,
        options?: { provider?: string; embeddingStatus?: string }
    ): Promise<number>;
}
