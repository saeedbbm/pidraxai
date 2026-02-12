import { NextRequest } from "next/server";
import { MongoDBOAuthTokensRepository } from "@/src/infrastructure/repositories/mongodb.oauth-tokens.repository";
import { container } from "@/di/container";
import { IProjectsRepository } from "@/src/application/repositories/projects.repository.interface";
import { db } from "@/app/lib/mongodb";
import { getValidAtlassianToken } from "@/src/application/lib/integrations/atlassian";

/**
 * GET /api/c/[projectId]/oauth-tokens
 * 
 * Returns the OAuth tokens connected for a project.
 * Automatically refreshes expired Atlassian tokens.
 */
export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;

    try {
        // Verify project exists
        const projectsRepository = container.resolve<IProjectsRepository>('projectsRepository');
        const project = await projectsRepository.fetch(projectId);
        if (!project) {
            return Response.json({ error: "Project not found" }, { status: 404 });
        }

        // Try to refresh Atlassian token if expired
        // This happens in the background - if it fails, we still return the old token
        await getValidAtlassianToken(projectId).catch(err => {
            console.error("Failed to refresh Atlassian token:", err);
        });

        // Get tokens from database (will have refreshed token if applicable)
        const tokens = await db.collection('oauth_tokens')
            .find({ projectId })
            .toArray();

        // Convert to a map by provider
        const tokensMap: Record<string, any> = {};
        for (const token of tokens) {
            const isExpired = token.expiresAt && new Date(token.expiresAt) < new Date();
            
            tokensMap[token.provider] = {
                id: token._id.toString(),
                provider: token.provider,
                scopes: token.scopes,
                metadata: token.metadata,
                createdAt: token.createdAt,
                updatedAt: token.updatedAt,
                expiresAt: token.expiresAt,
                isExpired: isExpired,
                hasRefreshToken: !!token.refreshToken,
            };
        }

        return Response.json({ tokens: tokensMap });
    } catch (error) {
        console.error("Error fetching OAuth tokens:", error);
        return Response.json({ error: "Internal server error" }, { status: 500 });
    }
}
