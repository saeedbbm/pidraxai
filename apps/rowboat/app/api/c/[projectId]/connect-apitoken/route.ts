import { NextRequest } from "next/server";
import { z } from "zod";
import { container } from "@/di/container";
import { IProjectsRepository } from "@/src/application/repositories/projects.repository.interface";
import { 
    listAuthConfigs, 
    createAuthConfig,
    createConnectedAccount,
} from "@/src/application/lib/composio/composio";
import { ComposioConnectedAccount } from "@/src/entities/models/project";

const ConnectApiTokenRequest = z.object({
    toolkitSlug: z.string(),
    subdomain: z.string(),
    email: z.string().email(),
    apiToken: z.string(),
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
        data = ConnectApiTokenRequest.parse(body);
    } catch (e) {
        console.log(`[ConnectApiToken] Invalid request:`, e);
        return Response.json({ error: "Invalid request - check email format and all fields" }, { status: 400 });
    }

    const { toolkitSlug, subdomain, email, apiToken } = data;

    try {
        console.log(`[ConnectApiToken] Starting API token auth for project=${projectId}, toolkit=${toolkitSlug}`);
        
        // Verify project exists
        const projectsRepository = container.resolve<IProjectsRepository>('projectsRepository');
        const project = await projectsRepository.fetch(projectId);
        if (!project) {
            console.log(`[ConnectApiToken] Project not found: ${projectId}`);
            return Response.json({ error: "Project not found" }, { status: 404 });
        }

        // Check if Composio API key is configured
        if (!process.env.COMPOSIO_API_KEY || process.env.COMPOSIO_API_KEY === 'test') {
            console.log(`[ConnectApiToken] Missing Composio API key`);
            return Response.json({ 
                error: "Composio API key not configured" 
            }, { status: 400 });
        }

        console.log(`[ConnectApiToken] Looking for BASIC auth config for ${toolkitSlug}...`);
        
        // For Jira, we need to find or create a BASIC auth config
        const configs = await listAuthConfigs(toolkitSlug, null, false);
        console.log(`[ConnectApiToken] Found ${configs.items.length} auth configs`);
        
        // Find or create BASIC auth config
        let authConfigId: string | undefined;
        const basicAuth = configs.items.find(
            (cfg: any) => cfg.auth_scheme === 'BASIC' || cfg.auth_scheme === 'API_KEY'
        );
        
        if (basicAuth) {
            console.log(`[ConnectApiToken] Using existing BASIC/API_KEY config: ${basicAuth.id}`);
            authConfigId = basicAuth.id;
        } else {
            console.log(`[ConnectApiToken] No BASIC auth config found, trying to create one...`);
            try {
                const created = await createAuthConfig({
                    toolkit: { slug: toolkitSlug },
                    auth_config: {
                        type: 'custom' as any,
                        name: 'api-token-auth',
                        auth_scheme: 'BASIC',
                    },
                });
                authConfigId = created.auth_config.id;
                console.log(`[ConnectApiToken] Created BASIC auth config: ${authConfigId}`);
            } catch (createError) {
                console.log(`[ConnectApiToken] Failed to create BASIC auth config:`, createError);
                // Try to use any available config
                if (configs.items.length > 0) {
                    authConfigId = configs.items[0].id;
                    console.log(`[ConnectApiToken] Falling back to first available config: ${authConfigId}`);
                }
            }
        }

        if (!authConfigId) {
            console.log(`[ConnectApiToken] No auth config available for ${toolkitSlug}`);
            return Response.json({ 
                error: `No authentication method available for ${toolkitSlug}. Please configure OAuth in Composio dashboard.` 
            }, { status: 400 });
        }

        console.log(`[ConnectApiToken] Creating connected account with BASIC auth...`);
        
        // Create the Base64 encoded credentials for Basic auth
        const credentials = Buffer.from(`${email}:${apiToken}`).toString('base64');
        
        // Create connected account with API token credentials
        const response = await createConnectedAccount({
            auth_config: { id: authConfigId },
            connection: { 
                user_id: projectId,
                data: {
                    subdomain: subdomain,
                    email: email,
                    api_token: apiToken,
                    // Some APIs expect these field names
                    username: email,
                    password: apiToken,
                    base_url: `https://${subdomain}.atlassian.net`,
                },
            },
        });

        console.log(`[ConnectApiToken] Created connected account: ${response.id}`);

        // Save the connection to the project
        const now = new Date().toISOString();
        const account: z.infer<typeof ComposioConnectedAccount> = {
            id: response.id,
            authConfigId,
            status: 'ACTIVE', // API token auth is immediately active
            createdAt: now,
            lastUpdatedAt: now,
        };

        await projectsRepository.addComposioConnectedAccount(projectId, {
            toolkitSlug,
            data: account,
        });

        console.log(`[ConnectApiToken] Saved connection to project`);

        return Response.json({
            success: true,
            connectedAccountId: response.id,
        });
    } catch (error) {
        console.error("[ConnectApiToken] Error:", error);
        return Response.json({ 
            error: error instanceof Error ? error.message : "Connection failed" 
        }, { status: 500 });
    }
}
