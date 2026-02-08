import { ConfluenceClient } from "@/src/application/lib/integrations/atlassian";
import { IOAuthTokensRepository } from "@/src/application/repositories/oauth-tokens.repository.interface";
import { IKnowledgeDocumentsRepository } from "@/src/application/repositories/knowledge-documents.repository.interface";
import { IKnowledgeEntitiesRepository } from "@/src/application/repositories/knowledge-entities.repository.interface";
import { 
    ConfluenceSpaceType, 
    ConfluencePageType,
} from "@/src/application/lib/integrations/atlassian/types";
import { PrefixLogger } from "@/app/lib/utils";

export interface ConfluenceSyncOptions {
    projectId: string;
    // Specific space keys to sync (empty = all)
    spaceKeys?: string[];
    // Whether to sync archived pages
    includeArchived?: boolean;
    // Maximum depth for page hierarchy
    maxDepth?: number;
}

export class ConfluenceSyncWorker {
    private oauthTokensRepository: IOAuthTokensRepository;
    private knowledgeDocumentsRepository: IKnowledgeDocumentsRepository;
    private knowledgeEntitiesRepository: IKnowledgeEntitiesRepository;
    private logger: PrefixLogger;

    constructor(
        oauthTokensRepository: IOAuthTokensRepository,
        knowledgeDocumentsRepository: IKnowledgeDocumentsRepository,
        knowledgeEntitiesRepository: IKnowledgeEntitiesRepository,
        logger?: PrefixLogger
    ) {
        this.oauthTokensRepository = oauthTokensRepository;
        this.knowledgeDocumentsRepository = knowledgeDocumentsRepository;
        this.knowledgeEntitiesRepository = knowledgeEntitiesRepository;
        this.logger = logger || new PrefixLogger('confluence-sync');
    }

    async sync(options: ConfluenceSyncOptions): Promise<{
        spaces: number;
        pages: number;
    }> {
        const { projectId, spaceKeys = [], includeArchived = false } = options;
        
        this.logger.log(`Starting Confluence sync for project ${projectId}`);

        // Get OAuth token
        const token = await this.oauthTokensRepository.fetchByProjectAndProvider(projectId, 'atlassian');
        if (!token) {
            throw new Error('Atlassian not connected for this project');
        }

        const cloudId = token.metadata?.cloudId;
        if (!cloudId) {
            throw new Error('Missing Atlassian cloudId');
        }

        const client = new ConfluenceClient(token.accessToken, cloudId);

        let stats = {
            spaces: 0,
            pages: 0,
        };

        // Sync spaces
        this.logger.log('Syncing spaces...');
        const spaces = await this.syncSpaces(client, projectId, spaceKeys);
        stats.spaces = spaces.length;
        this.logger.log(`Synced ${stats.spaces} spaces`);

        // Sync pages for each space
        this.logger.log('Syncing pages...');
        for (const space of spaces) {
            try {
                const pageCount = await this.syncPagesForSpace(client, projectId, space, includeArchived);
                stats.pages += pageCount;
                this.logger.log(`Synced ${pageCount} pages from space ${space.key}`);
            } catch (error) {
                this.logger.log(`Error syncing pages for space ${space.key}: ${error}`);
            }
        }

        this.logger.log(`Confluence sync completed for project ${projectId}`);
        return stats;
    }

    private async syncSpaces(
        client: ConfluenceClient, 
        projectId: string, 
        filterKeys: string[]
    ): Promise<ConfluenceSpaceType[]> {
        const spaces: ConfluenceSpaceType[] = [];

        for await (const space of client.listAllSpaces()) {
            // Filter by keys if specified
            if (filterKeys.length > 0 && !filterKeys.includes(space.key)) {
                continue;
            }

            try {
                await this.upsertConfluenceSpace(projectId, space);
                spaces.push(space);
            } catch (error) {
                this.logger.log(`Error syncing space ${space.key}: ${error}`);
            }
        }

        return spaces;
    }

    private async upsertConfluenceSpace(projectId: string, space: ConfluenceSpaceType): Promise<void> {
        const sourceId = space.id;
        
        const existing = await this.knowledgeDocumentsRepository.findBySourceId(projectId, 'confluence', sourceId);
        
        const content = this.formatSpaceContent(space);
        const metadata = {
            spaceId: space.id,
            spaceKey: space.key,
            spaceType: space.type,
            homepageId: space.homepageId,
        };

        if (existing) {
            if (existing.content !== content) {
                await this.knowledgeDocumentsRepository.update(existing.id, {
                    content,
                    metadata,
                    sourceUpdatedAt: new Date().toISOString(),
                });
            }
        } else {
            await this.knowledgeDocumentsRepository.create({
                projectId,
                provider: 'confluence',
                sourceType: 'confluence_space',
                sourceId,
                title: space.name,
                content,
                metadata,
                entityRefs: [],
                syncedAt: new Date().toISOString(),
            });
        }

        // Spaces might map to projects or topics
        await this.knowledgeEntitiesRepository.bulkUpsert([{
            projectId,
            type: 'project',
            name: space.name,
            aliases: [space.key],
            metadata: {
                confluenceSpaceKey: space.key,
                confluenceSpaceId: space.id,
                description: space.description?.plain?.value,
            },
            sources: [{
                provider: 'confluence',
                sourceType: 'space',
                sourceId: space.id,
                lastSeen: new Date().toISOString(),
                confidence: 0.8,
            }],
        }]);
    }

    private formatSpaceContent(space: ConfluenceSpaceType): string {
        const lines = [
            `Space: ${space.name} (${space.key})`,
        ];
        
        if (space.description?.plain?.value) {
            lines.push(`Description: ${space.description.plain.value}`);
        }
        if (space.type) {
            lines.push(`Type: ${space.type}`);
        }

        return lines.join('\n');
    }

    private async syncPagesForSpace(
        client: ConfluenceClient,
        projectId: string,
        space: ConfluenceSpaceType,
        includeArchived: boolean
    ): Promise<number> {
        let count = 0;
        const status = includeArchived ? undefined : 'current';

        for await (const page of client.listAllPages({ spaceId: space.id, status })) {
            try {
                await this.upsertConfluencePage(client, projectId, space, page);
                count++;
            } catch (error) {
                this.logger.log(`Error syncing page ${page.id}: ${error}`);
            }
        }

        return count;
    }

    private async upsertConfluencePage(
        client: ConfluenceClient,
        projectId: string,
        space: ConfluenceSpaceType,
        page: ConfluencePageType
    ): Promise<void> {
        const sourceId = page.id;
        
        // Get full page content if not already included
        let fullPage = page;
        if (!page.body?.storage?.value) {
            try {
                fullPage = await client.getPage(page.id, 'storage');
            } catch (error) {
                this.logger.log(`Error fetching full page content for ${page.id}: ${error}`);
            }
        }
        
        const existing = await this.knowledgeDocumentsRepository.findBySourceId(projectId, 'confluence', sourceId);
        
        const content = this.formatPageContent(fullPage, space);
        const metadata = {
            pageId: page.id,
            spaceId: space.id,
            spaceKey: space.key,
            spaceName: space.name,
            authorId: page.authorId,
            parentPageId: page.parentId,
            versionNumber: page.version?.number,
            webUrl: page._links?.webui,
        };

        // Find parent document if exists
        let parentId: string | undefined;
        if (page.parentId) {
            const parentDoc = await this.knowledgeDocumentsRepository.findBySourceId(projectId, 'confluence', page.parentId);
            parentId = parentDoc?.id;
        }

        const sourceUpdatedAt = page.version?.createdAt || new Date().toISOString();

        if (existing) {
            // Only update if content changed
            const contentChanged = existing.content !== content;
            const versionChanged = (existing.metadata as any)?.versionNumber !== page.version?.number;
            
            if (contentChanged || versionChanged) {
                await this.knowledgeDocumentsRepository.update(existing.id, {
                    content,
                    metadata,
                    sourceUpdatedAt,
                });
            }
        } else {
            await this.knowledgeDocumentsRepository.create({
                projectId,
                provider: 'confluence',
                sourceType: 'confluence_page',
                sourceId,
                title: page.title,
                content,
                metadata,
                entityRefs: [],
                parentId,
                parentSourceId: page.parentId || undefined,
                syncedAt: new Date().toISOString(),
                sourceCreatedAt: page.createdAt,
                sourceUpdatedAt,
            });
        }

        // Extract entities from page content
        await this.extractEntitiesFromPage(projectId, fullPage, space);
    }

    private formatPageContent(page: ConfluencePageType, space: ConfluenceSpaceType): string {
        const lines = [
            `Page: ${page.title}`,
            `Space: ${space.name} (${space.key})`,
        ];
        
        if (page.version?.number) {
            lines.push(`Version: ${page.version.number}`);
        }

        // Convert HTML storage format to text
        const bodyHtml = page.body?.storage?.value || '';
        const bodyText = this.htmlToText(bodyHtml);
        
        if (bodyText) {
            lines.push(`\nContent:\n${bodyText}`);
        }

        return lines.join('\n');
    }

    private async extractEntitiesFromPage(
        projectId: string,
        page: ConfluencePageType,
        space: ConfluenceSpaceType
    ): Promise<void> {
        const content = page.body?.storage?.value || '';
        const title = page.title.toLowerCase();
        
        // Check if this looks like a team directory or organizational page
        if (
            title.includes('team') ||
            title.includes('directory') ||
            title.includes('who is') ||
            title.includes('org') ||
            title.includes('roster')
        ) {
            // Try to extract people mentioned in the page
            const peopleMatches = content.match(/<ac:parameter[^>]*>([^<]+)<\/ac:parameter>/g);
            // This is a simple heuristic - real extraction would use LLM
        }

        // Check if this looks like system documentation
        if (
            title.includes('architecture') ||
            title.includes('system') ||
            title.includes('service') ||
            title.includes('api')
        ) {
            // Could extract system entities
            await this.knowledgeEntitiesRepository.bulkUpsert([{
                projectId,
                type: 'topic',
                name: page.title,
                aliases: [],
                metadata: {
                    description: `Documentation page in ${space.name}`,
                    confluencePages: [page.id],
                },
                sources: [{
                    provider: 'confluence',
                    sourceType: 'page',
                    sourceId: page.id,
                    lastSeen: new Date().toISOString(),
                    confidence: 0.6,
                }],
            }]);
        }
    }

    /**
     * Convert HTML/Confluence storage format to plain text
     */
    private htmlToText(html: string): string {
        if (!html) return '';

        let text = html
            // Remove script and style tags
            .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
            .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
            // Handle common Confluence macros
            .replace(/<ac:structured-macro[^>]*ac:name="code"[^>]*>[\s\S]*?<ac:plain-text-body><!\[CDATA\[([\s\S]*?)\]\]><\/ac:plain-text-body>[\s\S]*?<\/ac:structured-macro>/gi, '\n```\n$1\n```\n')
            .replace(/<ac:structured-macro[^>]*ac:name="info"[^>]*>[\s\S]*?<ac:rich-text-body>([\s\S]*?)<\/ac:rich-text-body>[\s\S]*?<\/ac:structured-macro>/gi, '\n[INFO] $1\n')
            .replace(/<ac:structured-macro[^>]*ac:name="warning"[^>]*>[\s\S]*?<ac:rich-text-body>([\s\S]*?)<\/ac:rich-text-body>[\s\S]*?<\/ac:structured-macro>/gi, '\n[WARNING] $1\n')
            // Handle user mentions
            .replace(/<ac:link><ri:user ri:account-id="([^"]+)"[^>]*\/><ac:plain-text-link-body><!\[CDATA\[([^\]]+)\]\]><\/ac:plain-text-link-body><\/ac:link>/gi, '@$2')
            .replace(/<ri:user ri:account-id="([^"]+)"[^>]*\/>/gi, '@user')
            // Handle page links
            .replace(/<ac:link[^>]*><ri:page[^>]*ri:content-title="([^"]+)"[^>]*\/>.*?<\/ac:link>/gi, '[$1]')
            // Replace headings
            .replace(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi, '\n\n## $1\n')
            // Replace lists
            .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
            // Replace line breaks and paragraphs
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<\/p>/gi, '\n\n')
            .replace(/<p[^>]*>/gi, '')
            // Remove remaining Confluence/Atlassian specific tags
            .replace(/<ac:[^>]*>/gi, '')
            .replace(/<\/ac:[^>]*>/gi, '')
            .replace(/<ri:[^>]*>/gi, '')
            .replace(/<\/ri:[^>]*>/gi, '')
            // Remove remaining HTML tags
            .replace(/<[^>]+>/g, '')
            // Decode HTML entities
            .replace(/&nbsp;/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            // Clean up whitespace
            .replace(/\n{3,}/g, '\n\n')
            .trim();

        return text;
    }
}
