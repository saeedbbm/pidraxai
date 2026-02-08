'use client';

import { useState, useEffect, useCallback } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { CheckCircle2, AlertCircle, ExternalLink, Copy, Check, Loader2, Settings, MessageSquare, FileText, FolderKanban } from 'lucide-react';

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
  const [connectionLog, setConnectionLog] = useState<string[]>([]);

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
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900">
      {/* Background pattern */}
      <div className="fixed inset-0 bg-[url('data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNjAiIGhlaWdodD0iNjAiIHZpZXdCb3g9IjAgMCA2MCA2MCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48ZyBmaWxsPSJub25lIiBmaWxsLXJ1bGU9ImV2ZW5vZGQiPjxnIGZpbGw9IiMyMDIwMjAiIGZpbGwtb3BhY2l0eT0iMC4xIj48cGF0aCBkPSJNMzYgMzRoLTJ2LTRoMnY0em0wLTZoLTJ2LTRoMnY0em0wLTZoLTJWMThoMnY0em0wLTZoLTJ2LTRoMnY0eiIvPjwvZz48L2c+PC9zdmc+')] opacity-40" />
      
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
                  <button
                    onClick={() => handleConnect(integration)}
                    disabled={connectingIntegration === integration.id || integration.status === 'connected'}
                    className={`px-5 py-2.5 rounded-xl font-medium text-sm transition-all duration-200 flex items-center gap-2 ${
                      integration.status === 'connected'
                        ? 'bg-emerald-500/20 text-emerald-400 cursor-default'
                        : connectingIntegration === integration.id
                        ? 'bg-slate-700 text-slate-400 cursor-wait'
                        : 'bg-gradient-to-r from-emerald-500 to-cyan-500 text-white hover:shadow-lg hover:shadow-emerald-500/25'
                    }`}
                  >
                    {connectingIntegration === integration.id ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Connecting...
                      </>
                    ) : integration.status === 'connected' ? (
                      'Connected'
                    ) : (
                      <>
                        Connect
                        <ExternalLink className="w-4 h-4" />
                      </>
                    )}
                  </button>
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

        {/* Sync Worker Info */}
        <section className="mb-12">
          <h2 className="text-xl font-semibold text-white mb-6 flex items-center gap-2">
            <span className="w-8 h-8 rounded-lg bg-emerald-500/20 flex items-center justify-center text-emerald-400 text-sm font-bold">3</span>
            Start Syncing Data
          </h2>
          <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-6">
            <p className="text-sm text-slate-400 mb-4">
              After connecting your tools, run the sync worker to import data:
            </p>
            <div className="bg-slate-900/50 rounded-lg p-4">
              <code className="text-sm text-emerald-400 font-mono">
                npm run sync-worker -- --projectId {projectId}
              </code>
            </div>
            <p className="text-xs text-slate-500 mt-3">
              Or run continuously: <code className="bg-slate-900 px-1.5 py-0.5 rounded">npm run sync-worker -- --projectId {projectId} --interval 300000</code>
            </p>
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
