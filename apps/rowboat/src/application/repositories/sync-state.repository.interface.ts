import { z } from "zod";
import { 
    SyncState, 
    CreateSyncStateSchema, 
    UpdateSyncStateSchema 
} from "@/src/entities/models/sync-state";

export interface ISyncStateRepository {
    // Get sync state for a project/provider
    fetch(projectId: string, provider: 'slack' | 'jira' | 'confluence'): Promise<z.infer<typeof SyncState> | null>;
    
    // Create or update sync state
    upsert(
        projectId: string, 
        provider: 'slack' | 'jira' | 'confluence',
        data: Partial<z.infer<typeof UpdateSyncStateSchema>>
    ): Promise<z.infer<typeof SyncState>>;
    
    // Update sync state
    update(
        id: string, 
        data: z.infer<typeof UpdateSyncStateSchema>
    ): Promise<z.infer<typeof SyncState>>;
    
    // Get all sync states for a project
    listByProject(projectId: string): Promise<z.infer<typeof SyncState>[]>;
    
    // Delete sync state
    delete(id: string): Promise<void>;
    deleteByProject(projectId: string): Promise<void>;
}
