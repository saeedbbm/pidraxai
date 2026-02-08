import { z } from "zod";
import { 
    KnowledgeEntity, 
    CreateKnowledgeEntitySchema, 
    UpdateKnowledgeEntitySchema 
} from "@/src/entities/models/knowledge-entity";

export interface IKnowledgeEntitiesRepository {
    // CRUD operations
    create(data: z.infer<typeof CreateKnowledgeEntitySchema>): Promise<z.infer<typeof KnowledgeEntity>>;
    fetch(id: string): Promise<z.infer<typeof KnowledgeEntity> | null>;
    update(id: string, data: z.infer<typeof UpdateKnowledgeEntitySchema>, reason?: string): Promise<z.infer<typeof KnowledgeEntity>>;
    delete(id: string): Promise<void>;
    
    // Queries
    findByProjectId(
        projectId: string, 
        options?: { 
            type?: string; 
            cursor?: string; 
            limit?: number;
            includeDeleted?: boolean;
        }
    ): Promise<{ items: z.infer<typeof KnowledgeEntity>[]; nextCursor?: string }>;
    
    findByName(
        projectId: string, 
        name: string, 
        type?: string
    ): Promise<z.infer<typeof KnowledgeEntity> | null>;
    
    findByAlias(
        projectId: string, 
        alias: string, 
        type?: string
    ): Promise<z.infer<typeof KnowledgeEntity> | null>;
    
    findBySourceId(
        projectId: string, 
        provider: string, 
        sourceId: string
    ): Promise<z.infer<typeof KnowledgeEntity> | null>;
    
    // Search
    searchByName(
        projectId: string, 
        query: string, 
        options?: { type?: string; limit?: number }
    ): Promise<z.infer<typeof KnowledgeEntity>[]>;
    
    // Bulk operations
    bulkUpsert(
        items: z.infer<typeof CreateKnowledgeEntitySchema>[]
    ): Promise<z.infer<typeof KnowledgeEntity>[]>;
    
    deleteByProjectId(projectId: string): Promise<void>;
}
