import { NextRequest } from "next/server";
import { MongoDBOAuthTokensRepository } from "@/src/infrastructure/repositories/mongodb.oauth-tokens.repository";
import { ConfluenceClient, getValidAtlassianToken } from "@/src/application/lib/integrations/atlassian";

const oauthTokensRepository = new MongoDBOAuthTokensRepository();

/**
 * GET /api/c/[projectId]/debug-tokens
 * 
 * Debug endpoint to check OAuth tokens and integration status
 */
export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;

    try {
        // Get Atlassian token with auto-refresh
        const atlassianToken = await getValidAtlassianToken(projectId);
        const slackToken = await oauthTokensRepository.fetchByProjectAndProvider(projectId, 'slack');

        const result: any = {
            projectId,
            slack: slackToken ? {
                hasToken: true,
                scopes: slackToken.scopes,
                expiresAt: slackToken.expiresAt,
                teamName: slackToken.metadata?.teamName,
            } : { hasToken: false },
            atlassian: atlassianToken ? {
                hasToken: true,
                storedScopes: atlassianToken.scopes,
                expiresAt: atlassianToken.expiresAt,
                cloudId: atlassianToken.metadata?.cloudId,
                siteUrl: atlassianToken.metadata?.siteUrl,
                siteName: atlassianToken.metadata?.siteName,
                availableScopes: atlassianToken.metadata?.availableScopes,
                allSites: atlassianToken.metadata?.allSites,
            } : { hasToken: false },
        };

        // Try to actually call Confluence API if we have a token
        if (atlassianToken && atlassianToken.metadata?.cloudId) {
            try {
                const confluenceClient = new ConfluenceClient(
                    atlassianToken.accessToken,
                    atlassianToken.metadata.cloudId as string
                );
                
                // Try to list spaces
                const spacesResult = await confluenceClient.listSpaces(undefined, 5);
                result.confluenceTest = {
                    success: true,
                    spacesCount: spacesResult.spaces.length,
                    spaces: spacesResult.spaces.map(s => ({ id: s.id, key: s.key, name: s.name })),
                };
            } catch (confluenceError) {
                result.confluenceTest = {
                    success: false,
                    error: confluenceError instanceof Error ? confluenceError.message : String(confluenceError),
                };
            }
        }

        return Response.json(result, { status: 200 });
    } catch (error) {
        console.error('Debug tokens error:', error);
        return Response.json({ 
            error: error instanceof Error ? error.message : 'Failed to fetch tokens' 
        }, { status: 500 });
    }
}
