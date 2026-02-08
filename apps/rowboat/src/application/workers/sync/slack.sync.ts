import { SlackClient } from "@/src/application/lib/integrations/slack";
import { IOAuthTokensRepository } from "@/src/application/repositories/oauth-tokens.repository.interface";
import { IKnowledgeDocumentsRepository } from "@/src/application/repositories/knowledge-documents.repository.interface";
import { IKnowledgeEntitiesRepository } from "@/src/application/repositories/knowledge-entities.repository.interface";
import { 
    SlackUserType, 
    SlackChannelType, 
    SlackMessageType 
} from "@/src/application/lib/integrations/slack/types";
import { PrefixLogger } from "@/app/lib/utils";

export interface SlackSyncOptions {
    projectId: string;
    // How far back to sync messages (in days)
    messageDays?: number;
    // Whether to sync private channels
    includePrivate?: boolean;
    // Whether to sync thread replies
    includeThreadReplies?: boolean;
}

export class SlackSyncWorker {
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
        this.logger = logger || new PrefixLogger('slack-sync');
    }

    async sync(options: SlackSyncOptions): Promise<{
        users: number;
        channels: number;
        messages: number;
        threads: number;
    }> {
        const { projectId, messageDays = 7, includePrivate = true, includeThreadReplies = true } = options;
        
        this.logger.log(`Starting Slack sync for project ${projectId}`);

        // Get OAuth token
        const token = await this.oauthTokensRepository.fetchByProjectAndProvider(projectId, 'slack');
        if (!token) {
            throw new Error('Slack not connected for this project');
        }

        const client = new SlackClient(token.accessToken, token.metadata?.teamId);

        let stats = {
            users: 0,
            channels: 0,
            messages: 0,
            threads: 0,
        };

        // Sync users
        this.logger.log('Syncing users...');
        stats.users = await this.syncUsers(client, projectId);
        this.logger.log(`Synced ${stats.users} users`);

        // Sync channels
        this.logger.log('Syncing channels...');
        const channelTypes = includePrivate ? 'public_channel,private_channel' : 'public_channel';
        stats.channels = await this.syncChannels(client, projectId, channelTypes);
        this.logger.log(`Synced ${stats.channels} channels`);

        // Sync messages
        this.logger.log('Syncing messages...');
        const oldest = new Date();
        oldest.setDate(oldest.getDate() - messageDays);
        const { messages, threads } = await this.syncMessages(client, projectId, oldest, includeThreadReplies);
        stats.messages = messages;
        stats.threads = threads;
        this.logger.log(`Synced ${stats.messages} messages and ${stats.threads} threads`);

        this.logger.log(`Slack sync completed for project ${projectId}`);
        return stats;
    }

    private async syncUsers(client: SlackClient, projectId: string): Promise<number> {
        let count = 0;

        for await (const user of client.listAllUsers()) {
            // Skip bots and deleted users
            if (user.is_bot || user.deleted) continue;

            try {
                await this.upsertSlackUser(projectId, user);
                count++;
            } catch (error) {
                this.logger.log(`Error syncing user ${user.id}: ${error}`);
            }
        }

        return count;
    }

    private async upsertSlackUser(projectId: string, user: SlackUserType): Promise<void> {
        const sourceId = user.id;
        
        // Check if user document already exists
        const existing = await this.knowledgeDocumentsRepository.findBySourceId(projectId, 'slack', sourceId);
        
        const content = this.formatUserContent(user);
        const metadata = {
            userId: user.id,
            email: user.profile?.email,
            displayName: user.profile?.display_name || user.profile?.real_name,
            realName: user.profile?.real_name,
            title: user.profile?.title,
            isBot: user.is_bot || false,
            isAdmin: user.is_admin || false,
            teamId: user.team_id,
        };

        if (existing) {
            // Update if content changed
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
                provider: 'slack',
                sourceType: 'slack_user',
                sourceId,
                title: user.profile?.real_name || user.name,
                content,
                metadata,
                entityRefs: [],
                syncedAt: new Date().toISOString(),
            });
        }

        // Also create/update entity
        await this.knowledgeEntitiesRepository.bulkUpsert([{
            projectId,
            type: 'person',
            name: user.profile?.real_name || user.name,
            aliases: [
                user.name,
                user.profile?.display_name,
                user.profile?.email,
            ].filter(Boolean) as string[],
            metadata: {
                email: user.profile?.email,
                slackUserId: user.id,
                role: user.profile?.title,
                slackDisplayName: user.profile?.display_name,
                avatarUrl: user.profile?.image_192,
            },
            sources: [{
                provider: 'slack',
                sourceType: 'user',
                sourceId: user.id,
                lastSeen: new Date().toISOString(),
                confidence: 1,
            }],
        }]);
    }

    private formatUserContent(user: SlackUserType): string {
        const lines = [
            `Name: ${user.profile?.real_name || user.name}`,
        ];
        
        if (user.profile?.display_name) {
            lines.push(`Display Name: ${user.profile.display_name}`);
        }
        if (user.profile?.email) {
            lines.push(`Email: ${user.profile.email}`);
        }
        if (user.profile?.title) {
            lines.push(`Title: ${user.profile.title}`);
        }
        if (user.is_admin) {
            lines.push('Role: Admin');
        }

        return lines.join('\n');
    }

    private async syncChannels(client: SlackClient, projectId: string, types: string): Promise<number> {
        let count = 0;

        for await (const channel of client.listAllChannels(types)) {
            // Skip archived channels
            if (channel.is_archived) continue;

            try {
                await this.upsertSlackChannel(client, projectId, channel);
                count++;
            } catch (error) {
                this.logger.log(`Error syncing channel ${channel.id}: ${error}`);
            }
        }

        return count;
    }

    private async upsertSlackChannel(client: SlackClient, projectId: string, channel: SlackChannelType): Promise<void> {
        const sourceId = channel.id;
        
        // Get channel members
        let members: string[] = [];
        try {
            members = await client.getAllChannelMembers(channel.id);
        } catch (error) {
            this.logger.log(`Error getting members for channel ${channel.id}: ${error}`);
        }

        const existing = await this.knowledgeDocumentsRepository.findBySourceId(projectId, 'slack', sourceId);
        
        const content = this.formatChannelContent(channel, members);
        const metadata = {
            channelId: channel.id,
            isPrivate: channel.is_private || false,
            isArchived: channel.is_archived || false,
            memberCount: members.length,
            topic: channel.topic?.value,
            purpose: channel.purpose?.value,
            creator: channel.creator,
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
                provider: 'slack',
                sourceType: 'slack_channel',
                sourceId,
                title: `#${channel.name}`,
                content,
                metadata,
                entityRefs: [],
                syncedAt: new Date().toISOString(),
            });
        }

        // Create team entity if this looks like a team channel
        if (channel.name.includes('team') || channel.purpose?.value?.toLowerCase().includes('team')) {
            await this.knowledgeEntitiesRepository.bulkUpsert([{
                projectId,
                type: 'team',
                name: channel.name.replace(/[-_]/g, ' ').replace('team', '').trim() || channel.name,
                aliases: [`#${channel.name}`],
                metadata: {
                    slackChannel: `#${channel.name}`,
                    slackChannelId: channel.id,
                    responsibilities: channel.purpose?.value ? [channel.purpose.value] : [],
                },
                sources: [{
                    provider: 'slack',
                    sourceType: 'channel',
                    sourceId: channel.id,
                    lastSeen: new Date().toISOString(),
                    confidence: 0.7,
                }],
            }]);
        }
    }

    private formatChannelContent(channel: SlackChannelType, members: string[]): string {
        const lines = [
            `Channel: #${channel.name}`,
            `Type: ${channel.is_private ? 'Private' : 'Public'}`,
        ];
        
        if (channel.topic?.value) {
            lines.push(`Topic: ${channel.topic.value}`);
        }
        if (channel.purpose?.value) {
            lines.push(`Purpose: ${channel.purpose.value}`);
        }
        lines.push(`Members: ${members.length}`);

        return lines.join('\n');
    }

    private async syncMessages(
        client: SlackClient, 
        projectId: string, 
        oldest: Date,
        includeThreadReplies: boolean
    ): Promise<{ messages: number; threads: number }> {
        let messageCount = 0;
        let threadCount = 0;

        // Get all channels
        for await (const channel of client.listAllChannels()) {
            if (channel.is_archived) continue;

            try {
                for await (const message of client.getChannelMessages(channel.id, oldest)) {
                    // Skip bot messages and system messages
                    if (message.subtype && message.subtype !== 'thread_broadcast') continue;
                    if (!message.user) continue;

                    await this.upsertSlackMessage(projectId, channel, message);
                    messageCount++;

                    // Sync thread replies if this is a thread parent
                    if (includeThreadReplies && message.reply_count && message.reply_count > 0 && message.thread_ts) {
                        const replies = await client.getAllThreadReplies(channel.id, message.thread_ts);
                        for (const reply of replies) {
                            // Skip the parent message (it's included in replies)
                            if (reply.ts === message.thread_ts) continue;
                            if (!reply.user) continue;

                            await this.upsertSlackMessage(projectId, channel, reply, message.ts);
                            threadCount++;
                        }
                    }
                }
            } catch (error) {
                this.logger.log(`Error syncing messages for channel ${channel.id}: ${error}`);
            }
        }

        return { messages: messageCount, threads: threadCount };
    }

    private async upsertSlackMessage(
        projectId: string, 
        channel: SlackChannelType, 
        message: SlackMessageType,
        parentTs?: string
    ): Promise<void> {
        const sourceId = `${channel.id}:${message.ts}`;
        
        const existing = await this.knowledgeDocumentsRepository.findBySourceId(projectId, 'slack', sourceId);
        
        const content = message.text || '';
        const metadata = {
            channelId: channel.id,
            channelName: channel.name,
            userId: message.user,
            threadTs: message.thread_ts,
            replyCount: message.reply_count,
            reactions: message.reactions?.map(r => ({ name: r.name, count: r.count })),
            mentions: this.extractMentions(message.text || ''),
            isThreadReply: !!parentTs,
        };

        // Calculate parent document ID if this is a thread reply
        let parentId: string | undefined;
        if (parentTs) {
            const parentSourceId = `${channel.id}:${parentTs}`;
            const parentDoc = await this.knowledgeDocumentsRepository.findBySourceId(projectId, 'slack', parentSourceId);
            parentId = parentDoc?.id;
        }

        const timestamp = new Date(parseFloat(message.ts) * 1000);

        if (existing) {
            if (existing.content !== content) {
                await this.knowledgeDocumentsRepository.update(existing.id, {
                    content,
                    metadata,
                    sourceUpdatedAt: timestamp.toISOString(),
                });
            }
        } else {
            await this.knowledgeDocumentsRepository.create({
                projectId,
                provider: 'slack',
                sourceType: parentTs ? 'slack_thread' : 'slack_message',
                sourceId,
                title: `Message in #${channel.name}`,
                content,
                metadata,
                entityRefs: [],
                parentId,
                parentSourceId: parentTs ? `${channel.id}:${parentTs}` : undefined,
                syncedAt: new Date().toISOString(),
                sourceCreatedAt: timestamp.toISOString(),
            });
        }
    }

    private extractMentions(text: string): string[] {
        const mentionRegex = /<@([A-Z0-9]+)>/g;
        const mentions: string[] = [];
        let match;
        while ((match = mentionRegex.exec(text)) !== null) {
            mentions.push(match[1]);
        }
        return mentions;
    }
}
