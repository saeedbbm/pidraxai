import { AtlassianOAuthTokenResponseType, AtlassianAccessibleResourceType } from './types';

const ATLASSIAN_AUTH_URL = 'https://auth.atlassian.com/authorize';
const ATLASSIAN_TOKEN_URL = 'https://auth.atlassian.com/oauth/token';
const ATLASSIAN_ACCESSIBLE_RESOURCES_URL = 'https://api.atlassian.com/oauth/token/accessible-resources';

export interface AtlassianOAuthConfig {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    scopes: string[];
}

export interface AtlassianOAuthTokens {
    accessToken: string;
    refreshToken?: string;
    expiresAt: Date;
    scope: string;
}

/**
 * Get the Atlassian OAuth configuration from environment variables
 */
export function getAtlassianOAuthConfig(): AtlassianOAuthConfig {
    const clientId = process.env.ATLASSIAN_CLIENT_ID;
    const clientSecret = process.env.ATLASSIAN_CLIENT_SECRET;
    const redirectUri = process.env.ATLASSIAN_REDIRECT_URI || `${process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000'}/api/integrations/atlassian/callback`;

    if (!clientId || !clientSecret) {
        throw new Error('Missing ATLASSIAN_CLIENT_ID or ATLASSIAN_CLIENT_SECRET environment variables');
    }

    return {
        clientId,
        clientSecret,
        redirectUri,
        scopes: [
            // Jira scopes
            'read:jira-work',
            'read:jira-user',
            'write:jira-work',
            // Confluence scopes
            'read:confluence-content.all',
            'read:confluence-content.summary',
            'write:confluence-content',
            'read:confluence-space.summary',
            'read:confluence-user',
            // Offline access for refresh tokens
            'offline_access',
        ],
    };
}

/**
 * Generate the Atlassian OAuth authorization URL
 */
export function getAtlassianAuthorizationUrl(state: string, config?: AtlassianOAuthConfig): string {
    const oauthConfig = config || getAtlassianOAuthConfig();
    
    const params = new URLSearchParams({
        audience: 'api.atlassian.com',
        client_id: oauthConfig.clientId,
        scope: oauthConfig.scopes.join(' '),
        redirect_uri: oauthConfig.redirectUri,
        state,
        response_type: 'code',
        prompt: 'consent',
    });

    return `${ATLASSIAN_AUTH_URL}?${params.toString()}`;
}

/**
 * Exchange authorization code for access token
 */
export async function exchangeAtlassianCodeForTokens(
    code: string,
    config?: AtlassianOAuthConfig
): Promise<AtlassianOAuthTokens> {
    const oauthConfig = config || getAtlassianOAuthConfig();

    const response = await fetch(ATLASSIAN_TOKEN_URL, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            grant_type: 'authorization_code',
            client_id: oauthConfig.clientId,
            client_secret: oauthConfig.clientSecret,
            code,
            redirect_uri: oauthConfig.redirectUri,
        }),
    });

    if (!response.ok) {
        const error = await response.text();
        throw new Error(`Atlassian OAuth error: ${error}`);
    }

    const data = await response.json() as AtlassianOAuthTokenResponseType;

    return {
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        expiresAt: new Date(Date.now() + data.expires_in * 1000),
        scope: data.scope,
    };
}

/**
 * Refresh an access token
 */
export async function refreshAtlassianTokens(
    refreshToken: string,
    config?: AtlassianOAuthConfig
): Promise<AtlassianOAuthTokens> {
    const oauthConfig = config || getAtlassianOAuthConfig();

    const response = await fetch(ATLASSIAN_TOKEN_URL, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            grant_type: 'refresh_token',
            client_id: oauthConfig.clientId,
            client_secret: oauthConfig.clientSecret,
            refresh_token: refreshToken,
        }),
    });

    if (!response.ok) {
        const error = await response.text();
        throw new Error(`Atlassian token refresh error: ${error}`);
    }

    const data = await response.json() as AtlassianOAuthTokenResponseType;

    return {
        accessToken: data.access_token,
        refreshToken: data.refresh_token || refreshToken, // May or may not return new refresh token
        expiresAt: new Date(Date.now() + data.expires_in * 1000),
        scope: data.scope,
    };
}

/**
 * Get accessible resources (cloud sites) for the authenticated user
 */
export async function getAtlassianAccessibleResources(
    accessToken: string
): Promise<AtlassianAccessibleResourceType[]> {
    const response = await fetch(ATLASSIAN_ACCESSIBLE_RESOURCES_URL, {
        headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Accept': 'application/json',
        },
    });

    if (!response.ok) {
        const error = await response.text();
        throw new Error(`Failed to get accessible resources: ${error}`);
    }

    const data = await response.json();
    return data as AtlassianAccessibleResourceType[];
}
