import { NextRequest } from "next/server";
import { MongoDBOAuthTokensRepository } from "@/src/infrastructure/repositories/mongodb.oauth-tokens.repository";
import { container } from "@/di/container";
import { IProjectsRepository } from "@/src/application/repositories/projects.repository.interface";
import { db } from "@/app/lib/mongodb";

/**
 * GET /api/c/[projectId]/oauth-tokens
 * 
 * Returns the OAuth tokens connected for a project.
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

        // Get tokens from database
        const tokens = await db.collection('oauth_tokens')
            .find({ projectId })
            .toArray();

        // Convert to a map by provider
        const tokensMap: Record<string, any> = {};
        for (const token of tokens) {
            tokensMap[token.provider] = {
                id: token._id.toString(),
                provider: token.provider,
                scopes: token.scopes,
                metadata: token.metadata,
                createdAt: token.createdAt,
                updatedAt: token.updatedAt,
            };
        }

        return Response.json({ tokens: tokensMap });
    } catch (error) {
        console.error("Error fetching OAuth tokens:", error);
        return Response.json({ error: "Internal server error" }, { status: 500 });
    }
}
