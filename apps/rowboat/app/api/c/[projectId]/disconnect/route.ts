import { NextRequest } from "next/server";
import { MongoDBOAuthTokensRepository } from "@/src/infrastructure/repositories/mongodb.oauth-tokens.repository";

const oauthTokensRepository = new MongoDBOAuthTokensRepository();

/**
 * POST /api/c/[projectId]/disconnect
 * 
 * Disconnect an integration by deleting its OAuth token
 */
export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;

    try {
        const body = await req.json();
        const { provider } = body;

        if (!provider || !['slack', 'atlassian'].includes(provider)) {
            return Response.json({ error: "Invalid provider" }, { status: 400 });
        }

        // Find and delete the token
        const token = await oauthTokensRepository.fetchByProjectAndProvider(projectId, provider);
        
        if (!token) {
            return Response.json({ error: "Token not found" }, { status: 404 });
        }

        await oauthTokensRepository.delete(token.id);

        console.log(`[Disconnect] Deleted ${provider} token for project ${projectId}`);

        return Response.json({ 
            success: true, 
            message: `Disconnected ${provider} successfully` 
        });
    } catch (error) {
        console.error('Disconnect error:', error);
        return Response.json({ 
            error: error instanceof Error ? error.message : 'Failed to disconnect' 
        }, { status: 500 });
    }
}
