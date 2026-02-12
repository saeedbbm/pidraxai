'use client';

import { useState, useEffect, useCallback } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { CheckCircle2, AlertCircle, ExternalLink, Copy, Check, Loader2, Settings, MessageSquare, FileText, FolderKanban, Unplug, RefreshCw, Database, Trash2, Clock, AlertTriangle } from 'lucide-react';

interface SyncStatus {
  provider: 'slack' | 'jira' | 'confluence';
  connected: boolean;
  lastSyncedAt: string | null;
  status: 'idle' | 'syncing' | 'error' | 'never_synced';
  lastError: string | null;
  documentCount: number;
  embeddingCount: number;
}

interface SyncStatusResponse {
  projectId: string;
  providers: SyncStatus[];
  totals: {
    documents: number;
    embeddings: number;
  };
}

interface Integration {
  id: string;
  name: string;
  description: string;
  icon: React.ReactNode;
  status: 'connected' | 'disconnected' | 'connecting';
  provider: 'slack' | 'atlassian';
  note?: string;
}

interface OAuthToken {
  id: string;
  provider: string;
  metadata: Record<string, any>;
}

interface Project {
  id: string;
  name: string;
  oauthTokens?: Record<string, OAuthToken>;
}

export default function SetupPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const projectId = params.projectId as string;
  
  const [project, setProject] = useState<Project | null>(null);
  const [oauthTokens, setOauthTokens] = useState<Record<string, OAuthToken>>({});
  const [loading, setLoading] = useState(true);
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  const [connectingIntegration, setConnectingIntegration] = useState<string | null>(null);
  const [disconnectingProvider, setDisconnectingProvider] = useState<string | null>(null);
  const [connectionLog, setConnectionLog] = useState<string[]>([]);
  
  // Sync dashboard state
  const [syncStatus, setSyncStatus] = useState<SyncStatusResponse | null>(null);
  const [syncingProvider, setSyncingProvider] = useState<string | null>(null);
  const [resettingProvider, setResettingProvider] = useState<string | null>(null);
  const [syncLog, setSyncLog] = useState<string[]>([]);

  // Check for success callback
  useEffect(() => {
    const connected = searchParams.get('connected');
    if (connected) {
      setConnectionLog([`${new Date().toLocaleTimeString()}: ✓ Successfully connected ${connected}!`]);
      // Remove the query param
      window.history.replaceState({}, '', `/c/${projectId}/setup`);
    }
  }, [searchParams, projectId]);

  // Fetch project and tokens
  useEffect(() => {
    async function fetchData() {
      try {
        const [projectRes, tokensRes] = await Promise.all([
          fetch(`/api/c/${projectId}/project`),
          fetch(`/api/c/${projectId}/oauth-tokens`),
        ]);
        
        if (projectRes.ok) {
          const data = await projectRes.json();
          setProject(data);
        }
        
        if (tokensRes.ok) {
          const data = await tokensRes.json();
          setOauthTokens(data.tokens || {});
        }
      } catch (error) {
        console.error('Failed to fetch data:', error);
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, [projectId]);

  const addLog = (message: string) => {
    console.log(`[Setup] ${message}`);
    setConnectionLog(prev => [...prev.slice(-9), `${new Date().toLocaleTimeString()}: ${message}`]);
  };

  const addSyncLog = (message: string) => {
    console.log(`[Sync] ${message}`);
    setSyncLog(prev => [...prev.slice(-9), `${new Date().toLocaleTimeString()}: ${message}`]);
  };

  // Fetch sync status
  const fetchSyncStatus = useCallback(async () => {
    try {
      const res = await fetch(`/api/c/${projectId}/sync-status`);
      if (res.ok) {
        const data = await res.json();
        setSyncStatus(data);
      }
    } catch (error) {
      console.error('Failed to fetch sync status:', error);
    }
  }, [projectId]);

  // Fetch sync status periodically
  useEffect(() => {
    fetchSyncStatus();
    const interval = setInterval(fetchSyncStatus, 10000); // Every 10 seconds
    return () => clearInterval(interval);
  }, [fetchSyncStatus]);

  // Trigger sync for a provider
  const handleSync = useCallback(async (provider: 'slack' | 'jira' | 'confluence' | 'all') => {
    setSyncingProvider(provider);
    setSyncLog([]);
    addSyncLog(`Starting ${provider === 'all' ? 'full' : provider} sync...`);
    
    try {
      const res = await fetch(`/api/c/${projectId}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider }),
      });
      
      const data = await res.json();
      
      if (data.success) {
        addSyncLog(`✓ Sync completed successfully!`);
        if (data.results) {
          Object.entries(data.results).forEach(([p, result]: [string, any]) => {
            if (result.success) {
              addSyncLog(`  ${p}: ${result.stats?.documentsCreated || 0} docs, ${result.stats?.embeddingsCreated || 0} embeddings`);
            } else {
              addSyncLog(`  ${p}: ${result.error}`);
            }
          });
        }
      } else {
        addSyncLog(`✗ Sync failed: ${data.error}`);
      }
      
      // Refresh sync status
      await fetchSyncStatus();
    } catch (error) {
      addSyncLog(`✗ Error: ${error}`);
    } finally {
      setSyncingProvider(null);
    }
  }, [projectId, fetchSyncStatus]);

  // Reset knowledge base
  const handleReset = useCallback(async (provider?: 'slack' | 'jira' | 'confluence') => {
    const confirmMessage = provider 
      ? `Are you sure you want to reset the ${provider} knowledge base? This will delete all synced data and embeddings for ${provider}.`
      : 'Are you sure you want to reset the ENTIRE knowledge base? This will delete ALL synced data and embeddings.';
    
    if (!confirm(confirmMessage)) return;
    
    setResettingProvider(provider || 'all');
    addSyncLog(`Resetting ${provider || 'entire'} knowledge base...`);
    
    try {
      const res = await fetch(`/api/c/${projectId}/knowledge`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(provider ? { provider } : {}),
      });
      
      const data = await res.json();
      
      if (data.success) {
        addSyncLog(`✓ ${data.message}`);
      } else {
        addSyncLog(`✗ Reset failed: ${data.error}`);
      }
      
      // Refresh sync status
      await fetchSyncStatus();
    } catch (error) {
      addSyncLog(`✗ Error: ${error}`);
    } finally {
      setResettingProvider(null);
    }
  }, [projectId, fetchSyncStatus]);

  // Check token status
  const isConnected = (provider: 'slack' | 'atlassian'): boolean => {
    return !!oauthTokens[provider];
  };

  const integrations: Integration[] = [
    {
      id: 'slack',
      name: 'Slack',
      description: 'Connect to sync team messages and enable Slack bot responses',
      icon: <MessageSquare className="w-6 h-6" />,
      status: isConnected('slack') ? 'connected' : 'disconnected',
      provider: 'slack',
    },
    {
      id: 'jira',
      name: 'Jira',
      description: 'Connect to create and manage tasks automatically',
      icon: <FolderKanban className="w-6 h-6" />,
      status: isConnected('atlassian') ? 'connected' : 'disconnected',
      provider: 'atlassian',
      note: 'Uses same Atlassian OAuth as Confluence',
    },
    {
      id: 'confluence',
      name: 'Confluence',
      description: 'Connect to sync documentation and wiki pages',
      icon: <FileText className="w-6 h-6" />,
      status: isConnected('atlassian') ? 'connected' : 'disconnected',
      provider: 'atlassian',
      note: 'Uses same Atlassian OAuth as Jira',
    },
  ];

  const handleConnect = useCallback(async (integration: Integration) => {
    setConnectingIntegration(integration.id);
    setConnectionLog([]);
    
    try {
      addLog(`Starting OAuth flow for ${integration.name}...`);
      
      // Redirect to OAuth authorization endpoint
      const authUrl = `/api/integrations/${integration.provider}/authorize?projectId=${projectId}`;
      
      addLog(`Redirecting to authorization...`);
      window.location.href = authUrl;
    } catch (error) {
      addLog(`Error: ${error}`);
      console.error('Failed to connect:', error);
      setConnectingIntegration(null);
    }
  }, [projectId]);

  const handleDisconnect = useCallback(async (provider: 'slack' | 'atlassian') => {
    if (!confirm(`Are you sure you want to disconnect ${provider === 'atlassian' ? 'Jira/Confluence' : 'Slack'}? You will need to re-authorize to reconnect.`)) {
      return;
    }

    setDisconnectingProvider(provider);
    addLog(`Disconnecting ${provider}...`);
    
    try {
      const response = await fetch(`/api/c/${projectId}/disconnect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider }),
      });
      
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Failed to disconnect');
      }
      
      addLog(`✓ Successfully disconnected ${provider}!`);
      
      // Remove from local state
      setOauthTokens(prev => {
        const updated = { ...prev };
        delete updated[provider];
        return updated;
      });
    } catch (error) {
      addLog(`Error disconnecting: ${error}`);
      console.error('Failed to disconnect:', error);
    } finally {
      setDisconnectingProvider(null);
    }
  }, [projectId]);

  const copyToClipboard = (text: string, linkType: string) => {
    navigator.clipboard.writeText(text);
    setCopiedLink(linkType);
    setTimeout(() => setCopiedLink(null), 2000);
  };

  const baseUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const askLink = `${baseUrl}/c/${projectId}/ask`;
  const tasksLink = `${baseUrl}/c/${projectId}/tasks`;

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-emerald-400 animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen h-full bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900" style={{ minHeight: '100vh' }}>
      {/* Background pattern */}
      <div className="fixed inset-0 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 -z-20" />
      <div className="fixed inset-0 bg-[url('data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNjAiIGhlaWdodD0iNjAiIHZpZXdCb3g9IjAgMCA2MCA2MCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48ZyBmaWxsPSJub25lIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiPjxnIGZpbGw9IiMyMDIwMjAiIGZpbGwtb3BhY2l0eT0iMC4xIj48cGF0aCBkPSJNMzYgMzRoLTJ2LTRoMnY0em0wLTZoLTJ2LTRoMnY0em0wLTZoLTJWMThoMnY0em0wLTZoLTJ2LTRoMnY0eiIvPjwvZz48L2c+PC9zdmc+')] opacity-40 -z-10" />
      
      <div className="relative z-10 max-w-4xl mx-auto px-6 py-12">
        {/* Header */}
        <div className="mb-12">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-emerald-400 to-cyan-500 flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <Settings className="w-7 h-7 text-white" />
            </div>
            <div>
              <h1 className="text-3xl font-bold text-white">Company Setup</h1>
              <p className="text-slate-400">{project?.name || 'Configure your workspace'}</p>
            </div>
          </div>
        </div>

        {/* OAuth Setup Info */}
        <section className="mb-8">
          <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-6">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-amber-400 flex-shrink-0 mt-0.5" />
              <div className="text-sm text-slate-300">
                <strong className="text-amber-400">Direct OAuth Integration</strong>
                <p className="mt-1 text-slate-400">
                  This uses direct OAuth connections to Slack and Atlassian (Jira/Confluence).
                  Make sure the following environment variables are configured:
                </p>
                <ul className="mt-2 space-y-1 text-xs text-slate-500">
                  <li>• <code className="bg-slate-900 px-1 rounded">SLACK_CLIENT_ID</code>, <code className="bg-slate-900 px-1 rounded">SLACK_CLIENT_SECRET</code></li>
                  <li>• <code className="bg-slate-900 px-1 rounded">ATLASSIAN_CLIENT_ID</code>, <code className="bg-slate-900 px-1 rounded">ATLASSIAN_CLIENT_SECRET</code></li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* Integrations Section */}
        <section className="mb-12">
          <h2 className="text-xl font-semibold text-white mb-6 flex items-center gap-2">
            <span className="w-8 h-8 rounded-lg bg-emerald-500/20 flex items-center justify-center text-emerald-400 text-sm font-bold">1</span>
            Connect Your Tools
          </h2>
          <div className="grid gap-4">
            {integrations.map((integration) => (
              <div
                key={integration.id}
                className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-6 flex items-center justify-between"
              >
                <div className="flex items-center gap-4">
                  <div className={`w-12 h-12 rounded-xl flex items-center justify-center ${
                    integration.status === 'connected' 
                      ? 'bg-emerald-500/20 text-emerald-400' 
                      : 'bg-slate-700/50 text-slate-400'
                  }`}>
                    {integration.icon}
                  </div>
                  <div>
                    <h3 className="text-white font-medium flex items-center gap-2">
                      {integration.name}
                      {integration.status === 'connected' && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      )}
                    </h3>
                    <p className="text-sm text-slate-400">{integration.description}</p>
                    {integration.note && integration.status !== 'connected' && (
                      <p className="text-xs text-slate-500 mt-1">{integration.note}</p>
                    )}
                    {integration.status === 'connected' && oauthTokens[integration.provider] && (
                      <p className="text-xs text-emerald-500 mt-1">
                        Connected: {oauthTokens[integration.provider].metadata?.teamName || oauthTokens[integration.provider].metadata?.siteName || 'Active'}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {integration.status === 'connected' ? (
                    <>
                      <span className="px-4 py-2.5 rounded-xl bg-emerald-500/20 text-emerald-400 font-medium text-sm">
                        Connected
                      </span>
                      <button
                        onClick={() => handleDisconnect(integration.provider)}
                        disabled={disconnectingProvider === integration.provider}
                        className="px-3 py-2.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400 text-sm transition-all duration-200 flex items-center gap-1"
                        title="Disconnect to re-authorize with different scopes"
                      >
                        {disconnectingProvider === integration.provider ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Unplug className="w-4 h-4" />
                        )}
                      </button>
                    </>
                  ) : (
                    <button
                      onClick={() => handleConnect(integration)}
                      disabled={connectingIntegration === integration.id}
                      className={`px-5 py-2.5 rounded-xl font-medium text-sm transition-all duration-200 flex items-center gap-2 ${
                        connectingIntegration === integration.id
                          ? 'bg-slate-700 text-slate-400 cursor-wait'
                          : 'bg-gradient-to-r from-emerald-500 to-cyan-500 text-white hover:shadow-lg hover:shadow-emerald-500/25'
                      }`}
                    >
                      {connectingIntegration === integration.id ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Connecting...
                        </>
                      ) : (
                        <>
                          Connect
                          <ExternalLink className="w-4 h-4" />
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          
          {/* Connection Log */}
          {connectionLog.length > 0 && (
            <div className="mt-4 p-4 bg-slate-900/50 border border-slate-700/50 rounded-xl">
              <h4 className="text-sm font-medium text-slate-300 mb-2">Connection Log:</h4>
              <div className="space-y-1 font-mono text-xs">
                {connectionLog.map((log, i) => (
                  <div key={i} className={`${log.includes('✓') ? 'text-emerald-400' : log.includes('Error') ? 'text-red-400' : 'text-slate-400'}`}>
                    {log}
                  </div>
                ))}
              </div>
            </div>
          )}
          
          <div className="mt-4 p-4 bg-emerald-500/10 border border-emerald-500/20 rounded-xl flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 flex-shrink-0 mt-0.5" />
            <div className="text-sm text-emerald-200/80">
              <strong className="text-emerald-400">How it works:</strong>
              <ul className="mt-1 space-y-1 list-disc list-inside">
                <li><strong>Slack:</strong> Click Connect → Authorize → Done!</li>
                <li><strong>Jira & Confluence:</strong> Click either → Authorize once → Both connected!</li>
              </ul>
            </div>
          </div>
        </section>

        {/* Shareable Links Section */}
        <section className="mb-12">
          <h2 className="text-xl font-semibold text-white mb-6 flex items-center gap-2">
            <span className="w-8 h-8 rounded-lg bg-emerald-500/20 flex items-center justify-center text-emerald-400 text-sm font-bold">2</span>
            Share With Your Team
          </h2>
          <div className="space-y-4">
            {/* Ask Link */}
            <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-white font-medium mb-1">Team Knowledge Chat</h3>
                  <p className="text-sm text-slate-400 mb-3">
                    Share this link with all employees to ask questions about the team
                  </p>
                  <code className="text-sm text-emerald-400 bg-slate-900/50 px-3 py-1.5 rounded-lg font-mono">
                    {askLink}
                  </code>
                </div>
                <button
                  onClick={() => copyToClipboard(askLink, 'ask')}
                  className="px-4 py-2 rounded-xl bg-slate-700/50 hover:bg-slate-700 text-white text-sm font-medium transition-colors flex items-center gap-2"
                >
                  {copiedLink === 'ask' ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-400" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      Copy Link
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Tasks Link */}
            <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-white font-medium mb-1">Task Creation (Project Managers)</h3>
                  <p className="text-sm text-slate-400 mb-3">
                    Share this link with project managers to create Jira tasks from feature requests
                  </p>
                  <code className="text-sm text-cyan-400 bg-slate-900/50 px-3 py-1.5 rounded-lg font-mono">
                    {tasksLink}
                  </code>
                </div>
                <button
                  onClick={() => copyToClipboard(tasksLink, 'tasks')}
                  className="px-4 py-2 rounded-xl bg-slate-700/50 hover:bg-slate-700 text-white text-sm font-medium transition-colors flex items-center gap-2"
                >
                  {copiedLink === 'tasks' ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-400" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      Copy Link
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Knowledge Base Sync Dashboard */}
        <section className="mb-12">
          <h2 className="text-xl font-semibold text-white mb-6 flex items-center gap-2">
            <span className="w-8 h-8 rounded-lg bg-emerald-500/20 flex items-center justify-center text-emerald-400 text-sm font-bold">3</span>
            Knowledge Base & Sync Status
          </h2>
          
          {/* Summary Stats */}
          <div className="grid grid-cols-2 gap-4 mb-6">
            <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-cyan-500/20 flex items-center justify-center">
                  <Database className="w-5 h-5 text-cyan-400" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-white">{syncStatus?.totals.documents || 0}</p>
                  <p className="text-xs text-slate-400">Documents Synced</p>
                </div>
              </div>
            </div>
            <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-purple-500/20 flex items-center justify-center">
                  <Database className="w-5 h-5 text-purple-400" />
                </div>
                <div>
                  <p className="text-2xl font-bold text-white">{syncStatus?.totals.embeddings || 0}</p>
                  <p className="text-xs text-slate-400">Embeddings Created</p>
                </div>
              </div>
            </div>
          </div>

          {/* Provider Status Cards */}
          <div className="space-y-3 mb-6">
            {['slack', 'jira', 'confluence'].map((provider) => {
              const status = syncStatus?.providers.find(p => p.provider === provider);
              const isConnected = status?.connected ?? false;
              const providerName = provider.charAt(0).toUpperCase() + provider.slice(1);
              
              return (
                <div 
                  key={provider}
                  className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-4"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      {/* Provider icon */}
                      <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                        isConnected ? 'bg-emerald-500/20' : 'bg-slate-700/50'
                      }`}>
                        {provider === 'slack' && <MessageSquare className={`w-5 h-5 ${isConnected ? 'text-emerald-400' : 'text-slate-500'}`} />}
                        {provider === 'jira' && <FolderKanban className={`w-5 h-5 ${isConnected ? 'text-emerald-400' : 'text-slate-500'}`} />}
                        {provider === 'confluence' && <FileText className={`w-5 h-5 ${isConnected ? 'text-emerald-400' : 'text-slate-500'}`} />}
                      </div>
                      
                      {/* Provider info */}
                      <div>
                        <h4 className="text-white font-medium flex items-center gap-2">
                          {providerName}
                          {/* Status indicator */}
                          {status?.status === 'syncing' && (
                            <span className="px-2 py-0.5 rounded text-xs bg-amber-500/20 text-amber-400">Syncing...</span>
                          )}
                          {status?.status === 'error' && (
                            <span className="px-2 py-0.5 rounded text-xs bg-red-500/20 text-red-400 flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" /> Error
                            </span>
                          )}
                          {status?.status === 'idle' && (
                            <span className="px-2 py-0.5 rounded text-xs bg-emerald-500/20 text-emerald-400">Synced</span>
                          )}
                          {status?.status === 'never_synced' && isConnected && (
                            <span className="px-2 py-0.5 rounded text-xs bg-slate-500/20 text-slate-400">Never synced</span>
                          )}
                        </h4>
                        <div className="flex items-center gap-4 text-xs text-slate-400 mt-1">
                          <span>{status?.documentCount || 0} docs</span>
                          <span>{status?.embeddingCount || 0} embeddings</span>
                          {status?.lastSyncedAt && (
                            <span className="flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {new Date(status.lastSyncedAt).toLocaleString()}
                            </span>
                          )}
                        </div>
                        {status?.lastError && (
                          <p className="text-xs text-red-400 mt-1 truncate max-w-md" title={status.lastError}>
                            Error: {status.lastError}
                          </p>
                        )}
                      </div>
                    </div>
                    
                    {/* Action buttons */}
                    <div className="flex items-center gap-2">
                      {isConnected && (
                        <>
                          <button
                            onClick={() => handleSync(provider as 'slack' | 'jira' | 'confluence')}
                            disabled={!!syncingProvider || !!resettingProvider}
                            className="px-3 py-2 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 text-sm transition-all duration-200 flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                            title="Sync now"
                          >
                            {syncingProvider === provider ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <RefreshCw className="w-4 h-4" />
                            )}
                            Sync
                          </button>
                          <button
                            onClick={() => handleReset(provider as 'slack' | 'jira' | 'confluence')}
                            disabled={!!syncingProvider || !!resettingProvider}
                            className="px-3 py-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 text-sm transition-all duration-200 flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                            title="Reset this provider's knowledge base"
                          >
                            {resettingProvider === provider ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Trash2 className="w-4 h-4" />
                            )}
                          </button>
                        </>
                      )}
                      {!isConnected && (
                        <span className="text-xs text-slate-500">Not connected</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Global Sync Actions */}
          <div className="flex items-center gap-3 mb-4">
            <button
              onClick={() => handleSync('all')}
              disabled={!!syncingProvider || !!resettingProvider}
              className={`px-4 py-2.5 rounded-xl font-medium text-sm transition-all duration-200 flex items-center gap-2 ${
                syncingProvider === 'all'
                  ? 'bg-slate-700 text-slate-400 cursor-wait'
                  : 'bg-gradient-to-r from-emerald-500 to-cyan-500 text-white hover:shadow-lg hover:shadow-emerald-500/25'
              } disabled:opacity-50 disabled:cursor-not-allowed`}
            >
              {syncingProvider === 'all' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Syncing All...
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4" />
                  Sync All Sources
                </>
              )}
            </button>
            <button
              onClick={() => handleReset()}
              disabled={!!syncingProvider || !!resettingProvider}
              className="px-4 py-2.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400 font-medium text-sm transition-all duration-200 flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {resettingProvider === 'all' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Resetting...
                </>
              ) : (
                <>
                  <Trash2 className="w-4 h-4" />
                  Reset All
                </>
              )}
            </button>
            <button
              onClick={fetchSyncStatus}
              className="px-3 py-2.5 rounded-xl bg-slate-700/50 hover:bg-slate-700 text-slate-300 text-sm transition-colors"
              title="Refresh status"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          {/* Sync Log */}
          {syncLog.length > 0 && (
            <div className="p-4 bg-slate-900/50 border border-slate-700/50 rounded-xl">
              <h4 className="text-sm font-medium text-slate-300 mb-2">Sync Log:</h4>
              <div className="space-y-1 font-mono text-xs max-h-40 overflow-y-auto">
                {syncLog.map((log, i) => (
                  <div key={i} className={`${log.includes('✓') ? 'text-emerald-400' : log.includes('✗') ? 'text-red-400' : 'text-slate-400'}`}>
                    {log}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Info box */}
          <div className="mt-4 p-4 bg-emerald-500/10 border border-emerald-500/20 rounded-xl flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 flex-shrink-0 mt-0.5" />
            <div className="text-sm text-emerald-200/80">
              <strong className="text-emerald-400">How sync works:</strong>
              <ul className="mt-1 space-y-1 list-disc list-inside text-xs">
                <li><strong>Initial sync:</strong> When connected, syncs all historical data</li>
                <li><strong>Incremental sync:</strong> Subsequent syncs only fetch new/changed data</li>
                <li><strong>Auto-sync:</strong> Triggered automatically when integration is connected</li>
                <li><strong>Real-time:</strong> Slack messages are ingested in real-time via webhooks</li>
              </ul>
            </div>
          </div>
        </section>

        {/* Knowledge Base Diagnostics */}
        <section className="mb-12">
          <h2 className="text-xl font-semibold text-white mb-6 flex items-center gap-2">
            <span className="w-8 h-8 rounded-lg bg-amber-500/20 flex items-center justify-center text-amber-400 text-sm font-bold">4</span>
            Knowledge Base Diagnostics
          </h2>
          <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-white font-medium mb-1">Inspect & Debug Knowledge Base</h3>
                <p className="text-sm text-slate-400 mb-2">
                  Test retrieval quality, run golden answer tests, check for bot contamination, and browse all ingested documents.
                </p>
                <ul className="text-xs text-slate-500 space-y-1">
                  <li>• <strong className="text-slate-400">Retrieval Probe:</strong> Step-by-step pipeline inspection for any query</li>
                  <li>• <strong className="text-slate-400">Golden Tests:</strong> Run automated Q&A correctness tests</li>
                  <li>• <strong className="text-slate-400">Bot Check:</strong> Detect @Pidrax Knowledge Bot messages in the KB</li>
                  <li>• <strong className="text-slate-400">Document Browser:</strong> Browse and search all ingested documents</li>
                </ul>
              </div>
              <a
                href={`/c/${projectId}/diagnostics`}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 text-white text-sm font-medium hover:shadow-lg hover:shadow-amber-500/25 transition-all duration-200 flex items-center gap-2 flex-shrink-0"
              >
                <AlertTriangle className="w-4 h-4" />
                Open Diagnostics
              </a>
            </div>
          </div>
        </section>

        {/* Advanced Settings Link */}
        <section>
          <div className="text-center">
            <a
              href={`/projects/${projectId}/config`}
              className="text-slate-400 hover:text-white text-sm inline-flex items-center gap-2 transition-colors"
            >
              <Settings className="w-4 h-4" />
              Advanced Settings
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </section>
      </div>
    </div>
  );
}
