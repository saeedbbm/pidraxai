import { z } from "zod";
import { OAuthToken, CreateOAuthTokenSchema } from "@/src/entities/models/oauth-token";

export interface IOAuthTokensRepository {
    create(data: z.infer<typeof CreateOAuthTokenSchema>): Promise<z.infer<typeof OAuthToken>>;
    fetch(id: string): Promise<z.infer<typeof OAuthToken> | null>;
    fetchByProjectAndProvider(projectId: string, provider: 'slack' | 'atlassian'): Promise<z.infer<typeof OAuthToken> | null>;
    update(id: string, data: Partial<z.infer<typeof CreateOAuthTokenSchema>>): Promise<z.infer<typeof OAuthToken>>;
    delete(id: string): Promise<void>;
    deleteByProjectId(projectId: string): Promise<void>;
}
