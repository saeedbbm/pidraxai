import { NextRequest } from "next/server";
import { container } from "@/di/container";
import { IProjectsRepository } from "@/src/application/repositories/projects.repository.interface";

export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;

    try {
        const projectsRepository = container.resolve<IProjectsRepository>('projectsRepository');
        const project = await projectsRepository.fetch(projectId);
        
        if (!project) {
            return Response.json({ error: "Project not found" }, { status: 404 });
        }

        // Return safe project data (without sensitive fields)
        return Response.json({
            id: project.id,
            name: project.name,
            composioConnectedAccounts: project.composioConnectedAccounts || {},
        });
    } catch (error) {
        console.error("Get project error:", error);
        return Response.json({ error: "Internal server error" }, { status: 500 });
    }
}
