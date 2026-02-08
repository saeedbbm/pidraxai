import { NextRequest } from "next/server";
import { z } from "zod";
import { container } from "@/di/container";
import { IProjectsRepository } from "@/src/application/repositories/projects.repository.interface";
import { 
    createAuthConfig,
    listAuthConfigs, 
    createConnectedAccount,
} from "@/src/application/lib/composio/composio";
import { ComposioConnectedAccount } from "@/src/entities/models/project";

const ConnectRequest = z.object({
    toolkitSlug: z.string(),
    returnUrl: z.string(),
    subdomain: z.string().optional(),
});

export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;

    // Parse request
    let data;
    try {
        const body = await req.json();
        data = ConnectRequest.parse(body);
    } catch (e) {
        return Response.json({ error: "Invalid request" }, { status: 400 });
    }

    const { toolkitSlug, returnUrl, subdomain } = data;

    try {
        console.log(`[Connect] Starting OAuth for project=${projectId}, toolkit=${toolkitSlug}`);
        
        // Verify project exists
        const projectsRepository = container.resolve<IProjectsRepository>('projectsRepository');
        const project = await projectsRepository.fetch(projectId);
        if (!project) {
            console.log(`[Connect] Project not found: ${projectId}`);
            return Response.json({ error: "Project not found" }, { status: 404 });
        }

        // Check if Composio API key is configured
        if (!process.env.COMPOSIO_API_KEY || process.env.COMPOSIO_API_KEY === 'test') {
            console.log(`[Connect] Missing Composio API key`);
            return Response.json({ 
                error: "Composio API key not configured. Please set COMPOSIO_API_KEY in your environment." 
            }, { status: 400 });
        }

        console.log(`[Connect] Listing auth configs for ${toolkitSlug}...`);
        
        // Get ALL auth configs (not just managed) to find custom OAuth2 configs
        const configs = await listAuthConfigs(toolkitSlug, null, false);
        console.log(`[Connect] Found ${configs.items.length} auth configs`);
        
        let authConfigId: string | undefined;
        
        // First, look for ANY OAuth2 config (custom or managed)
        const oauth2Config = configs.items.find(
            (cfg: any) => cfg.auth_scheme === 'OAUTH2'
        );
        
        if (oauth2Config) {
            console.log(`[Connect] Found OAuth2 config: ${oauth2Config.id} (managed: ${oauth2Config.is_composio_managed})`);
            authConfigId = oauth2Config.id;
        } else {
            // Only try to create managed if no OAuth2 config exists at all
            console.log(`[Connect] No OAuth2 config found, trying to create managed...`);
            try {
                const created = await createAuthConfig({
                    toolkit: { slug: toolkitSlug },
                    auth_config: {
                        type: 'use_composio_managed_auth',
                        name: 'composio-managed-oauth2',
                    },
                });
                authConfigId = created.auth_config.id;
                console.log(`[Connect] Created managed OAuth2 config: ${authConfigId}`);
            } catch (createError) {
                console.log(`[Connect] Failed to create managed config - this toolkit may require custom OAuth setup`);
                console.log(`[Connect] Error:`, createError);
                return Response.json({ 
                    error: `No OAuth2 config available for ${toolkitSlug}. Please set up custom OAuth in Composio Dashboard first.` 
                }, { status: 400 });
            }
        }

        if (!authConfigId) {
            console.log(`[Connect] OAuth2 not available for ${toolkitSlug}`);
            return Response.json({ 
                error: `OAuth2 not available for ${toolkitSlug}. Please configure OAuth in Composio Dashboard.` 
            }, { status: 400 });
        }

        console.log(`[Connect] Creating connected account with callback: ${returnUrl}`);
        
        // Build connection data - include subdomain for Atlassian products
        const connectionData: Record<string, string> = {};
        if (subdomain && (toolkitSlug === 'jira' || toolkitSlug === 'confluence')) {
            // Clean subdomain: remove https://, http://, and .atlassian.net suffix
            const cleanSubdomain = subdomain
                .replace(/^https?:\/\//, '')
                .replace(/\.atlassian\.net\/?$/, '');
            connectionData['subdomain'] = cleanSubdomain;
            console.log(`[Connect] Including cleaned subdomain: ${cleanSubdomain}`);
        }
        
        // Create connected account and get redirect URL
        // Try with 'data' field (Composio's expected format for required fields)
        const response = await createConnectedAccount({
            auth_config: { id: authConfigId },
            connection: { 
                user_id: projectId, 
                callback_url: returnUrl,
                ...(Object.keys(connectionData).length > 0 ? { data: connectionData } : {}),
            },
        });

        console.log(`[Connect] Created connected account: ${response.id}`);
        console.log(`[Connect] Connection status: ${response.status}`);

        // Save the initiated connection to the project
        const now = new Date().toISOString();
        const account: z.infer<typeof ComposioConnectedAccount> = {
            id: response.id,
            authConfigId,
            status: 'INITIATED',
            createdAt: now,
            lastUpdatedAt: now,
        };

        await projectsRepository.addComposioConnectedAccount(projectId, {
            toolkitSlug,
            data: account,
        });
        console.log(`[Connect] Saved account to project`);

        // Return the redirect URL for OAuth
        const redirectUrl = response.connectionData?.val?.redirectUrl;
        if (!redirectUrl) {
            console.log(`[Connect] No redirect URL in response:`, JSON.stringify(response.connectionData));
            return Response.json({ 
                error: "Failed to get OAuth redirect URL" 
            }, { status: 500 });
        }

        console.log(`[Connect] Redirecting user to OAuth: ${redirectUrl.substring(0, 100)}...`);

        return Response.json({
            redirectUrl,
            connectedAccountId: response.id,
        });
    } catch (error) {
        console.error("[Connect] Error:", error);
        return Response.json({ 
            error: error instanceof Error ? error.message : "Internal server error" 
        }, { status: 500 });
    }
}
