import { NextRequest } from "next/server";
import { z } from "zod";
import { container } from "@/di/container";
import { IProjectsRepository } from "@/src/application/repositories/projects.repository.interface";
import { getConnectedAccount } from "@/src/application/lib/composio/composio";
import { ComposioConnectedAccount } from "@/src/entities/models/project";

const SyncRequest = z.object({
    toolkitSlug: z.string(),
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
        data = SyncRequest.parse(body);
    } catch (e) {
        return Response.json({ error: "Invalid request" }, { status: 400 });
    }

    const { toolkitSlug } = data;

    try {
        console.log(`[Sync] Starting sync for project=${projectId}, toolkit=${toolkitSlug}`);
        
        const projectsRepository = container.resolve<IProjectsRepository>('projectsRepository');
        const project = await projectsRepository.fetch(projectId);
        
        if (!project) {
            console.log(`[Sync] Project not found: ${projectId}`);
            return Response.json({ error: "Project not found" }, { status: 404 });
        }

        const account = project.composioConnectedAccounts?.[toolkitSlug];
        if (!account) {
            console.log(`[Sync] No connected account found for toolkit: ${toolkitSlug}`);
            console.log(`[Sync] Available toolkits: ${Object.keys(project.composioConnectedAccounts || {}).join(', ')}`);
            return Response.json({ 
                error: "No connection found for this toolkit",
                availableToolkits: Object.keys(project.composioConnectedAccounts || {}),
            }, { status: 404 });
        }

        console.log(`[Sync] Current account status: ${account.status}, id: ${account.id}`);

        // If already active, return immediately
        if (account.status === 'ACTIVE') {
            console.log(`[Sync] Account already active`);
            return Response.json({ 
                status: 'ACTIVE',
                message: 'Already connected',
            });
        }

        // Fetch latest status from Composio
        console.log(`[Sync] Fetching status from Composio for account: ${account.id}`);
        const composioAccount = await getConnectedAccount(account.id);
        console.log(`[Sync] Composio returned status: ${composioAccount.status}`);

        // Map Composio status to our status
        let newStatus: 'INITIATED' | 'ACTIVE' | 'FAILED';
        switch (composioAccount.status) {
            case 'ACTIVE':
                newStatus = 'ACTIVE';
                break;
            case 'INITIALIZING':
            case 'INITIATED':
                newStatus = 'INITIATED';
                break;
            default:
                newStatus = 'FAILED';
        }

        // Update the account if status changed
        if (newStatus !== account.status) {
            console.log(`[Sync] Status changed from ${account.status} to ${newStatus}, updating...`);
            
            const updated: z.infer<typeof ComposioConnectedAccount> = {
                ...account,
                status: newStatus,
                lastUpdatedAt: new Date().toISOString(),
            };

            await projectsRepository.addComposioConnectedAccount(projectId, {
                toolkitSlug,
                data: updated,
            });

            console.log(`[Sync] Account updated successfully`);
        }

        return Response.json({
            status: newStatus,
            previousStatus: account.status,
            composioStatus: composioAccount.status,
            message: newStatus === 'ACTIVE' ? 'Connected successfully!' : `Status: ${newStatus}`,
        });
    } catch (error) {
        console.error("[Sync] Error:", error);
        return Response.json({ 
            error: error instanceof Error ? error.message : "Sync failed",
        }, { status: 500 });
    }
}
