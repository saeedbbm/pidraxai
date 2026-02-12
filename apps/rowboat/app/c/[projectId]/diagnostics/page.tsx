'use client';

import { useState, useEffect, useCallback } from 'react';
import { useParams } from 'next/navigation';
import {
    Search, FlaskConical, ShieldAlert, Database, FileText, Compass,
    Loader2, CheckCircle2, XCircle, AlertTriangle, ChevronDown,
    ChevronRight, RefreshCw, Trash2, ArrowLeft, Eye, Clock, Bot,
    Filter, Zap, Target, Info, Copy, ExternalLink, Beaker, Flame,
    Terminal, Play, BarChart3,
} from 'lucide-react';

// ============================================================
// TYPES
// ============================================================

interface Tab {
    id: string;
    label: string;
    icon: React.ReactNode;
    description: string;
}

// ============================================================
// SHARED COMPONENTS
// ============================================================

function SummaryCard({ label, value, color }: { label: string; value: string; color: string }) {
    const colorMap: Record<string, string> = {
        emerald: 'text-emerald-400',
        red: 'text-red-400',
        amber: 'text-amber-400',
        cyan: 'text-cyan-400',
        purple: 'text-purple-400',
        white: 'text-white',
    };
    return (
        <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-4">
            <p className={`text-2xl font-bold ${colorMap[color] || 'text-white'}`}>{value}</p>
            <p className="text-xs text-slate-400 mt-0.5">{label}</p>
        </div>
    );
}

function ProviderBadge({ provider }: { provider: string }) {
    const colors: Record<string, string> = {
        slack: 'bg-purple-500/20 text-purple-400',
        jira: 'bg-blue-500/20 text-blue-400',
        confluence: 'bg-cyan-500/20 text-cyan-400',
        internal: 'bg-emerald-500/20 text-emerald-400',
    };
    return (
        <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium flex-shrink-0 ${colors[provider] || 'bg-slate-500/20 text-slate-400'}`}>
            {provider}
        </span>
    );
}

function SourceTypeBadge({ sourceType }: { sourceType: string }) {
    return (
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-700/50 text-slate-400 flex-shrink-0">
            {sourceType}
        </span>
    );
}

function ScoreBar({ score, showLabel = true }: { score: number; showLabel?: boolean }) {
    const pct = Math.max(0, Math.min(100, score * 100));
    const color = score >= 0.8 ? 'bg-emerald-500' : score >= 0.6 ? 'bg-amber-500' : score >= 0.4 ? 'bg-orange-500' : 'bg-red-500';
    const textColor = score >= 0.8 ? 'text-emerald-400' : score >= 0.6 ? 'text-amber-400' : score >= 0.4 ? 'text-orange-400' : 'text-red-400';
    return (
        <div className="flex items-center gap-2 flex-shrink-0">
            {showLabel && <span className={`text-xs font-mono font-bold ${textColor} w-12 text-right`}>{score.toFixed(3)}</span>}
            <div className="w-20 h-1.5 bg-slate-700 rounded-full overflow-hidden">
                <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
            </div>
        </div>
    );
}

function BotWarningBadge() {
    return (
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-400 font-medium flex items-center gap-0.5 flex-shrink-0">
            <Bot className="w-3 h-3" /> BOT
        </span>
    );
}

function HighlightedContent({ content, highlights, className = '' }: { content: string; highlights?: string[]; className?: string }) {
    if (!highlights || highlights.length === 0) {
        return <pre className={`whitespace-pre-wrap break-words ${className}`}>{content}</pre>;
    }
    // Simple highlight: wrap matched text in a span
    const escaped = highlights.map(h => h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
    const parts = content.split(regex);
    return (
        <pre className={`whitespace-pre-wrap break-words ${className}`}>
            {parts.map((part, i) =>
                regex.test(part) ? (
                    <mark key={i} className="bg-amber-500/30 text-amber-200 rounded px-0.5">{part}</mark>
                ) : (
                    <span key={i}>{part}</span>
                )
            )}
        </pre>
    );
}

/** Result card used across Retrieval Probe and Explorer */
function ResultCard({
    result,
    expanded,
    onToggle,
    highlights,
    extraBadge,
}: {
    result: any;
    expanded: boolean;
    onToggle: () => void;
    highlights?: string[];
    extraBadge?: React.ReactNode;
}) {
    return (
        <div className={`bg-slate-800/50 border rounded-xl overflow-hidden ${
            result.flags?.includes('bot_content') ? 'border-red-500/30' :
            result.flags?.includes('filtered_out') ? 'border-red-500/20' :
            result.flags?.includes('selected_for_llm') ? 'border-emerald-500/20' :
            'border-slate-700/50'
        }`}>
            <button onClick={onToggle} className="w-full flex items-center justify-between p-3 hover:bg-slate-700/20 transition-colors">
                <div className="flex items-center gap-2 min-w-0">
                    <ScoreBar score={result.score} />
                    <ProviderBadge provider={result.provider} />
                    <SourceTypeBadge sourceType={result.sourceType} />
                    {result.flags?.includes('bot_content') && <BotWarningBadge />}
                    {extraBadge}
                    <span className="text-sm text-white truncate">{result.title || '(untitled)'}</span>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                    {result.chunkIndex !== undefined && (
                        <span className="text-[10px] text-slate-500">chunk {result.chunkIndex}/{result.totalChunks}</span>
                    )}
                    {expanded ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
                </div>
            </button>
            {expanded && (
                <div className="border-t border-slate-700/50 p-4 space-y-3">
                    <div className="grid grid-cols-2 gap-2 text-xs text-slate-400">
                        <div><strong>Document ID:</strong> <span className="font-mono">{result.documentId}</span></div>
                        <div><strong>Provider:</strong> {result.provider} / {result.sourceType}</div>
                        {result.metadata?.userId && <div><strong>User:</strong> {result.metadata.userId}</div>}
                        {result.metadata?.channelName && <div><strong>Channel:</strong> #{result.metadata.channelName}</div>}
                    </div>
                    {result.botPatterns && result.botPatterns.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                            <span className="text-[10px] text-red-400 font-medium mr-1">Bot patterns matched:</span>
                            {result.botPatterns.map((p: string) => (
                                <span key={p} className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/10 text-red-400">{p}</span>
                            ))}
                        </div>
                    )}
                    {result.flags && result.flags.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                            {result.flags.map((f: string) => (
                                <span key={f} className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                                    f === 'selected_for_llm' ? 'bg-emerald-500/20 text-emerald-400' :
                                    f === 'filtered_out' ? 'bg-red-500/20 text-red-400' :
                                    f === 'bot_content' ? 'bg-red-500/20 text-red-400' :
                                    'bg-slate-700/50 text-slate-400'
                                }`}>{f.replace(/_/g, ' ')}</span>
                            ))}
                        </div>
                    )}
                    <div>
                        <h5 className="text-xs font-medium text-slate-400 mb-1">Content</h5>
                        <div className="bg-slate-900/70 rounded-lg p-3 text-xs text-slate-300 max-h-60 overflow-y-auto">
                            <HighlightedContent
                                content={result.fullContent || result.content || '(empty)'}
                                highlights={highlights}
                            />
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

// ============================================================
// MAIN PAGE COMPONENT
// ============================================================

export default function DiagnosticsPage() {
    const params = useParams();
    const projectId = params.projectId as string;
    const [activeTab, setActiveTab] = useState('search');

    const tabs: Tab[] = [
        { id: 'search', label: 'Retrieval Probe', icon: <Search className="w-4 h-4" />, description: 'Step-by-step retrieval pipeline inspection — see exactly what happens when a query is run' },
        { id: 'explore', label: 'Knowledge Explorer', icon: <Compass className="w-4 h-4" />, description: 'Search everything the knowledge base knows about a topic, person, or concept' },
        { id: 'tests', label: 'Golden Tests', icon: <FlaskConical className="w-4 h-4" />, description: 'Run golden answer test suite against the knowledge_embeddings collection' },
        { id: 'deepeval', label: 'DeepEval', icon: <Beaker className="w-4 h-4" />, description: 'Run DeepEval RAG metrics: Faithfulness, Answer Relevancy, Contextual Relevancy, Contextual Precision, Contextual Recall' },
        { id: 'phoenix', label: 'Phoenix', icon: <Flame className="w-4 h-4" />, description: 'Run Arize Phoenix evaluation metrics: Relevance, Hallucination, QA Correctness, Toxicity' },
        { id: 'bot-check', label: 'Bot Check', icon: <ShieldAlert className="w-4 h-4" />, description: 'Detect and remove bot message contamination in all document types and embeddings' },
        { id: 'documents', label: 'Documents', icon: <Database className="w-4 h-4" />, description: 'Browse and filter all ingested knowledge base documents' },
    ];

    return (
        <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900">
            <div className="fixed inset-0 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 -z-20" />

            <div className="relative z-10 max-w-7xl mx-auto px-6 py-8">
                {/* Header */}
                <div className="mb-8">
                    <div className="flex items-center gap-3 mb-2">
                        <a href={`/c/${projectId}/setup`} className="text-slate-400 hover:text-white transition-colors">
                            <ArrowLeft className="w-5 h-5" />
                        </a>
                        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center shadow-lg shadow-orange-500/20">
                            <FlaskConical className="w-6 h-6 text-white" />
                        </div>
                        <div>
                            <h1 className="text-2xl font-bold text-white">Knowledge Base Diagnostics</h1>
                            <p className="text-sm text-slate-400">Inspect, test, and debug your knowledge base pipeline</p>
                        </div>
                    </div>
                </div>

                {/* Tab Navigation */}
                <div className="flex gap-2 mb-6 border-b border-slate-700/50 pb-3 overflow-x-auto">
                    {tabs.map(tab => (
                        <button
                            key={tab.id}
                            onClick={() => setActiveTab(tab.id)}
                            className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-all whitespace-nowrap ${
                                activeTab === tab.id
                                    ? 'bg-amber-500/20 text-amber-400 shadow-sm'
                                    : 'text-slate-400 hover:text-white hover:bg-slate-800/50'
                            }`}
                        >
                            {tab.icon}
                            {tab.label}
                        </button>
                    ))}
                </div>

                <p className="text-sm text-slate-500 mb-6">{tabs.find(t => t.id === activeTab)?.description}</p>

                {activeTab === 'search' && <RetrievalProbeTab projectId={projectId} />}
                {activeTab === 'explore' && <KnowledgeExplorerTab projectId={projectId} />}
                {activeTab === 'tests' && <GoldenTestsTab projectId={projectId} />}
                {activeTab === 'deepeval' && <DeepEvalTab projectId={projectId} />}
                {activeTab === 'phoenix' && <PhoenixTab projectId={projectId} />}
                {activeTab === 'bot-check' && <BotCheckTab projectId={projectId} />}
                {activeTab === 'documents' && <DocumentsTab projectId={projectId} />}
            </div>
        </div>
    );
}

// ============================================================
// TAB 1: RETRIEVAL PROBE (redesigned)
// ============================================================

function RetrievalProbeTab({ projectId }: { projectId: string }) {
    const [query, setQuery] = useState('');
    const [provider, setProvider] = useState('');
    const [loading, setLoading] = useState(false);
    const [results, setResults] = useState<any>(null);
    const [expandedSteps, setExpandedSteps] = useState<Set<number>>(new Set());
    const [expandedResults, setExpandedResults] = useState<Set<string>>(new Set());
    const [showPrompt, setShowPrompt] = useState(false);

    const runSearch = async () => {
        if (!query.trim()) return;
        setLoading(true);
        setResults(null);
        setShowPrompt(false);
        try {
            const res = await fetch(`/api/c/${projectId}/diagnostics/search`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query, provider: provider || undefined, limit: 15 }),
            });
            const data = await res.json();
            setResults(data);
            if (data.steps) {
                setExpandedSteps(new Set(data.steps.map((_: any, i: number) => i)));
            }
        } catch (e) {
            setResults({ error: String(e) });
        } finally {
            setLoading(false);
        }
    };

    const toggleStep = (idx: number) => {
        setExpandedSteps(prev => {
            const next = new Set(prev);
            if (next.has(idx)) next.delete(idx); else next.add(idx);
            return next;
        });
    };

    const toggleResult = (id: string) => {
        setExpandedResults(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    const renderStepContent = (step: any) => {
        if (step.type === 'info') {
            return (
                <div className="space-y-2">
                    <p className="text-xs text-slate-400">{step.description}</p>
                    {step.stats && (
                        <div className="flex flex-wrap gap-3 text-xs">
                            {Object.entries(step.stats).map(([key, val]) => (
                                <div key={key} className="bg-slate-900/50 rounded px-2.5 py-1.5">
                                    <span className="text-slate-500">{key}: </span>
                                    <span className="text-slate-300 font-mono">
                                        {typeof val === 'object' ? JSON.stringify(val) : String(val)}
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            );
        }

        if (step.type === 'selection') {
            // LLM Selection Simulation - two-column layout
            const selected = step.results?.filter((r: any) => r.flags?.includes('selected_for_llm')) || [];
            const filtered = step.results?.filter((r: any) => r.flags?.includes('filtered_out')) || [];
            return (
                <div className="space-y-4">
                    <p className="text-xs text-slate-400">{step.description}</p>
                    <div className="grid grid-cols-2 gap-4">
                        {/* Selected */}
                        <div>
                            <h5 className="text-xs font-medium text-emerald-400 mb-2 flex items-center gap-1.5">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Sent to LLM ({selected.length})
                            </h5>
                            <div className="space-y-1.5 max-h-96 overflow-y-auto pr-1">
                                {selected.map((r: any) => (
                                    <ResultCard
                                        key={String(r.id)}
                                        result={r}
                                        expanded={expandedResults.has(`sel-${r.id}`)}
                                        onToggle={() => toggleResult(`sel-${r.id}`)}
                                        highlights={query.split(/\s+/).filter(t => t.length > 3)}
                                    />
                                ))}
                                {selected.length === 0 && <p className="text-xs text-slate-500">No results selected</p>}
                            </div>
                        </div>
                        {/* Filtered */}
                        <div>
                            <h5 className="text-xs font-medium text-red-400 mb-2 flex items-center gap-1.5">
                                <XCircle className="w-3.5 h-3.5" />
                                Filtered Out ({filtered.length})
                            </h5>
                            <div className="space-y-1.5 max-h-96 overflow-y-auto pr-1">
                                {filtered.map((r: any) => (
                                    <ResultCard
                                        key={String(r.id)}
                                        result={r}
                                        expanded={expandedResults.has(`flt-${r.id}`)}
                                        onToggle={() => toggleResult(`flt-${r.id}`)}
                                        highlights={query.split(/\s+/).filter(t => t.length > 3)}
                                        extraBadge={
                                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/15 text-red-400">
                                                {r.filterReason || 'filtered'}
                                            </span>
                                        }
                                    />
                                ))}
                                {filtered.length === 0 && <p className="text-xs text-slate-500">Nothing filtered out</p>}
                            </div>
                        </div>
                    </div>
                </div>
            );
        }

        // Default: results type - render as cards
        if (step.results && step.results.length > 0) {
            return (
                <div className="space-y-3">
                    <p className="text-xs text-slate-400">{step.description}</p>
                    {step.stats && (
                        <div className="flex flex-wrap gap-3 text-xs">
                            {Object.entries(step.stats).filter(([k]) => k !== 'count').map(([key, val]) => {
                                if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
                                    return (
                                        <div key={key} className="bg-slate-900/50 rounded px-2.5 py-1.5">
                                            <span className="text-slate-500">{key}: </span>
                                            {Object.entries(val as Record<string, any>).map(([k, v]) => (
                                                <span key={k} className="text-slate-300 mr-2">{k}={String(v)}</span>
                                            ))}
                                        </div>
                                    );
                                }
                                return (
                                    <div key={key} className="bg-slate-900/50 rounded px-2.5 py-1.5">
                                        <span className="text-slate-500">{key}: </span>
                                        <span className="text-slate-300 font-mono">{String(val)}</span>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                    <div className="space-y-1.5 max-h-[600px] overflow-y-auto pr-1">
                        {step.results.map((r: any) => (
                            <ResultCard
                                key={String(r.id)}
                                result={r}
                                expanded={expandedResults.has(`step${step.step}-${r.id}`)}
                                onToggle={() => toggleResult(`step${step.step}-${r.id}`)}
                                highlights={query.split(/\s+/).filter((t: string) => t.length > 3)}
                            />
                        ))}
                    </div>
                </div>
            );
        }

        return <p className="text-xs text-slate-400">{step.description}</p>;
    };

    return (
        <div>
            {/* Search Controls */}
            <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-6 mb-6">
                <h3 className="text-white font-medium mb-2">Query the Retrieval Pipeline</h3>
                <p className="text-xs text-slate-400 mb-4">
                    Enter a query to trace step-by-step how the system searches for relevant knowledge.
                    The final step simulates what would be sent to the LLM vs what would be filtered out.
                </p>
                <div className="flex gap-3">
                    <input
                        type="text"
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && runSearch()}
                        placeholder="e.g. postgres latency, who owns billing, Alex Rivera..."
                        className="flex-1 bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2.5 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                    />
                    <select
                        value={provider}
                        onChange={e => setProvider(e.target.value)}
                        className="bg-slate-900/50 border border-slate-700 rounded-lg px-3 py-2.5 text-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                    >
                        <option value="">All Providers</option>
                        <option value="slack">Slack</option>
                        <option value="jira">Jira</option>
                        <option value="confluence">Confluence</option>
                        <option value="internal">Internal (Topics)</option>
                    </select>
                    <button
                        onClick={runSearch}
                        disabled={loading || !query.trim()}
                        className="px-5 py-2.5 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 text-white text-sm font-medium hover:shadow-lg hover:shadow-amber-500/25 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                    >
                        {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                        Search
                    </button>
                </div>
            </div>

            {results?.error && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 mb-4 text-red-400 text-sm">{results.error}</div>
            )}

            {results?.steps && (
                <div className="space-y-3">
                    {/* Summary bar */}
                    <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                        <span className="text-slate-400">Total time: <strong className="text-white">{results.totalDuration_ms}ms</strong></span>
                        {results.selection && (
                            <>
                                <span className="text-emerald-400 font-medium">
                                    {results.selection.selectedForLLM?.length || 0} selected for LLM
                                </span>
                                <span className="text-red-400 font-medium">
                                    {results.selection.filteredOut?.length || 0} filtered out
                                </span>
                                <button
                                    onClick={() => setShowPrompt(!showPrompt)}
                                    className="ml-auto text-xs text-amber-400 hover:text-amber-300 flex items-center gap-1"
                                >
                                    <Eye className="w-3.5 h-3.5" />
                                    {showPrompt ? 'Hide' : 'Show'} Simulated LLM Prompt
                                </button>
                            </>
                        )}
                    </div>

                    {/* Simulated Prompt */}
                    {showPrompt && results.selection?.simulatedPrompt && (
                        <div className="bg-slate-800/50 border border-amber-500/30 rounded-xl p-4">
                            <div className="flex items-center justify-between mb-2">
                                <h4 className="text-xs font-medium text-amber-400">Simulated LLM Prompt Context</h4>
                                <button
                                    onClick={() => navigator.clipboard.writeText(results.selection.simulatedPrompt)}
                                    className="text-xs text-slate-400 hover:text-white flex items-center gap-1"
                                >
                                    <Copy className="w-3 h-3" /> Copy
                                </button>
                            </div>
                            <pre className="bg-slate-900/70 rounded-lg p-4 text-xs text-slate-300 max-h-96 overflow-y-auto whitespace-pre-wrap">
                                {results.selection.simulatedPrompt}
                            </pre>
                            <p className="text-[10px] text-slate-500 mt-2">
                                This is approximately what would be sent to the LLM as context for generating an answer.
                                {results.selection.simulatedPrompt.length} characters total.
                            </p>
                        </div>
                    )}

                    {/* Pipeline Steps */}
                    {results.steps.map((step: any, idx: number) => (
                        <div key={idx} className={`bg-slate-800/50 border rounded-xl overflow-hidden ${
                            step.type === 'selection' ? 'border-amber-500/30' : 'border-slate-700/50'
                        }`}>
                            <button
                                onClick={() => toggleStep(idx)}
                                className="w-full flex items-center justify-between p-4 hover:bg-slate-700/20 transition-colors"
                            >
                                <div className="flex items-center gap-3">
                                    <span className={`w-7 h-7 rounded-full text-xs font-bold flex items-center justify-center ${
                                        step.type === 'selection' ? 'bg-amber-500/30 text-amber-300' :
                                        step.type === 'results' ? 'bg-amber-500/20 text-amber-400' :
                                        'bg-slate-700/50 text-slate-400'
                                    }`}>{step.step}</span>
                                    <span className="text-white font-medium text-sm">{step.name}</span>
                                    <span className="text-xs text-slate-500">{step.duration_ms}ms</span>
                                    {step.stats?.botContentCount > 0 && (
                                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-400">
                                            {step.stats.botContentCount} bot
                                        </span>
                                    )}
                                    {step.results && Array.isArray(step.results) && (
                                        <span className="text-[10px] text-slate-500">{step.results.length} results</span>
                                    )}
                                </div>
                                {expandedSteps.has(idx) ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
                            </button>
                            {expandedSteps.has(idx) && (
                                <div className="border-t border-slate-700/50 p-4">
                                    {renderStepContent(step)}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

// ============================================================
// TAB 2: KNOWLEDGE EXPLORER (NEW)
// ============================================================

function KnowledgeExplorerTab({ projectId }: { projectId: string }) {
    const [query, setQuery] = useState('');
    const [loading, setLoading] = useState(false);
    const [results, setResults] = useState<any>(null);
    const [expandedDocs, setExpandedDocs] = useState<Set<string>>(new Set());
    const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());

    const runExplore = async () => {
        if (!query.trim()) return;
        setLoading(true);
        setResults(null);
        try {
            const res = await fetch(`/api/c/${projectId}/diagnostics/explore`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query }),
            });
            const data = await res.json();
            setResults(data);
        } catch (e) {
            setResults({ error: String(e) });
        } finally {
            setLoading(false);
        }
    };

    const toggleDoc = (id: string) => {
        setExpandedDocs(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    const toggleSection = (id: string) => {
        setCollapsedSections(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    return (
        <div>
            <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-6 mb-6">
                <h3 className="text-white font-medium mb-2">What do you want to know about?</h3>
                <p className="text-xs text-slate-400 mb-4">
                    Enter a topic, person, concept, or project name. This will search across all sources
                    (Slack, Jira, Confluence, entities, topics) and show you everything the knowledge base
                    knows, organized by type. Use this to verify completeness and spot bad data.
                </p>
                <div className="flex gap-3">
                    <input
                        type="text"
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && runExplore()}
                        placeholder="e.g. Alex Rivera, postgres latency, billing API, sprint planning..."
                        className="flex-1 bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2.5 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                    />
                    <button
                        onClick={runExplore}
                        disabled={loading || !query.trim()}
                        className="px-5 py-2.5 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 text-white text-sm font-medium hover:shadow-lg hover:shadow-amber-500/25 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                    >
                        {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Compass className="w-4 h-4" />}
                        Explore
                    </button>
                </div>
            </div>

            {results?.error && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 mb-4 text-red-400 text-sm">{results.error}</div>
            )}

            {results?.summary && (
                <>
                    {/* Summary Header */}
                    <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-4 mb-6">
                        <p className="text-sm text-white">
                            Found <strong className="text-amber-400">{results.summary.totalDocuments}</strong> documents
                            across <strong className="text-amber-400">{results.summary.sourcesWithResults}</strong> source types
                            about &ldquo;<span className="text-amber-300">{results.query}</span>&rdquo;.
                            {results.summary.entitiesFound > 0 && (
                                <> <strong className="text-cyan-400">{results.summary.entitiesFound}</strong> entities match.</>
                            )}
                            {results.summary.botContentDocuments > 0 && (
                                <> <strong className="text-red-400">{results.summary.botContentDocuments}</strong> documents contain bot content.</>
                            )}
                        </p>
                    </div>

                    {/* Entities */}
                    {results.entities && results.entities.length > 0 && (
                        <div className="mb-6">
                            <button
                                onClick={() => toggleSection('entities')}
                                className="flex items-center gap-2 mb-3 text-sm font-medium text-cyan-400 hover:text-cyan-300"
                            >
                                {collapsedSections.has('entities') ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                                <Target className="w-4 h-4" />
                                Matching Entities ({results.entities.length})
                            </button>
                            {!collapsedSections.has('entities') && (
                                <div className="grid grid-cols-2 gap-3">
                                    {results.entities.map((e: any) => (
                                        <div key={e.id} className="bg-slate-800/50 border border-cyan-500/20 rounded-xl p-4">
                                            <div className="flex items-center gap-2 mb-2">
                                                <span className="text-white font-medium text-sm">{e.name}</span>
                                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-400">{e.type}</span>
                                            </div>
                                            {e.aliases?.length > 0 && (
                                                <p className="text-xs text-slate-400 mb-1">
                                                    Also known as: {e.aliases.join(', ')}
                                                </p>
                                            )}
                                            {e.metadata && (
                                                <div className="text-xs text-slate-500 mt-2 space-y-0.5">
                                                    {Object.entries(e.metadata).slice(0, 5).map(([k, v]) => (
                                                        <div key={k}><span className="text-slate-400">{k}:</span> {String(v)}</div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {/* Sections by source type */}
                    {results.sections?.map((section: any) => (
                        <div key={section.sourceType} className="mb-6">
                            <button
                                onClick={() => toggleSection(section.sourceType)}
                                className="flex items-center gap-2 mb-3 text-sm font-medium text-white hover:text-amber-300"
                            >
                                {collapsedSections.has(section.sourceType) ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                                {section.displayName}
                                <span className="text-xs text-slate-500 font-normal">
                                    ({section.totalCount} docs{section.botContentCount > 0 ? `, ${section.botContentCount} bot` : ''})
                                </span>
                                {section.botContentCount > 0 && <BotWarningBadge />}
                            </button>
                            {!collapsedSections.has(section.sourceType) && (
                                <div className="space-y-1.5">
                                    {section.documents.map((doc: any) => (
                                        <div key={doc.id} className={`bg-slate-800/50 border rounded-xl overflow-hidden ${
                                            doc.hasBotContent ? 'border-red-500/20' : 'border-slate-700/50'
                                        }`}>
                                            <button
                                                onClick={() => toggleDoc(`${section.sourceType}-${doc.id}`)}
                                                className="w-full flex items-center justify-between p-3 hover:bg-slate-700/20 transition-colors"
                                            >
                                                <div className="flex items-center gap-2 min-w-0">
                                                    {doc.score > 0 && <ScoreBar score={doc.score} />}
                                                    <ProviderBadge provider={doc.provider} />
                                                    <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium flex-shrink-0 ${
                                                        doc.source === 'both' ? 'bg-amber-500/20 text-amber-400' :
                                                        doc.source === 'semantic' ? 'bg-emerald-500/20 text-emerald-400' :
                                                        'bg-slate-600/50 text-slate-400'
                                                    }`}>{doc.source}</span>
                                                    {doc.hasBotContent && <BotWarningBadge />}
                                                    <span className="text-sm text-white truncate">{doc.title || '(untitled)'}</span>
                                                </div>
                                                <div className="flex items-center gap-2 flex-shrink-0">
                                                    {doc.syncedAt && (
                                                        <span className="text-[10px] text-slate-500 flex items-center gap-0.5">
                                                            <Clock className="w-3 h-3" />
                                                            {new Date(doc.syncedAt).toLocaleDateString()}
                                                        </span>
                                                    )}
                                                    {expandedDocs.has(`${section.sourceType}-${doc.id}`)
                                                        ? <ChevronDown className="w-4 h-4 text-slate-400" />
                                                        : <ChevronRight className="w-4 h-4 text-slate-400" />
                                                    }
                                                </div>
                                            </button>
                                            {expandedDocs.has(`${section.sourceType}-${doc.id}`) && (
                                                <div className="border-t border-slate-700/50 p-4 space-y-3">
                                                    <div className="grid grid-cols-2 gap-2 text-xs text-slate-400">
                                                        <div><strong>ID:</strong> <span className="font-mono">{doc.id}</span></div>
                                                        <div><strong>Source:</strong> {doc.source} search</div>
                                                        {doc.metadata?.userId && <div><strong>User:</strong> {doc.metadata.userId}</div>}
                                                        {doc.metadata?.channelName && <div><strong>Channel:</strong> #{doc.metadata.channelName}</div>}
                                                    </div>
                                                    {doc.hasBotContent && (
                                                        <div className="bg-red-500/10 border border-red-500/20 rounded p-2 text-xs text-red-400 flex items-center gap-1.5">
                                                            <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
                                                            This document contains bot-generated content that may pollute search results.
                                                        </div>
                                                    )}
                                                    <div>
                                                        <h5 className="text-xs font-medium text-slate-400 mb-1">Content</h5>
                                                        <div className="bg-slate-900/70 rounded-lg p-3 text-xs text-slate-300 max-h-60 overflow-y-auto">
                                                            <HighlightedContent
                                                                content={doc.content || '(empty)'}
                                                                highlights={query.split(/\s+/).filter((t: string) => t.length > 2)}
                                                            />
                                                        </div>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    ))}
                </>
            )}
        </div>
    );
}

// ============================================================
// TAB 3: GOLDEN TESTS
// ============================================================

function GoldenTestsTab({ projectId }: { projectId: string }) {
    const [loading, setLoading] = useState(false);
    const [results, setResults] = useState<any>(null);
    const [expandedTests, setExpandedTests] = useState<Set<string>>(new Set());

    const runTests = async (questionIds?: string[]) => {
        setLoading(true);
        setResults(null);
        try {
            const res = await fetch(`/api/c/${projectId}/diagnostics/test`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(questionIds ? { questionIds } : {}),
            });
            const data = await res.json();
            setResults(data);
        } catch (e) {
            setResults({ error: String(e) });
        } finally {
            setLoading(false);
        }
    };

    const toggleTest = (id: string) => {
        setExpandedTests(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    return (
        <div>
            <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-6 mb-6">
                <h3 className="text-white font-medium mb-2">Golden Answer Test Suite</h3>
                <p className="text-xs text-slate-400 mb-4">
                    Runs 20 predefined questions against the <code className="bg-slate-900 px-1 rounded">knowledge_embeddings</code> collection.
                    Each question has expected answers, sources, and entities.
                </p>
                <div className="flex items-center gap-3">
                    <button
                        onClick={() => runTests()}
                        disabled={loading}
                        className="px-5 py-2.5 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 text-white text-sm font-medium hover:shadow-lg hover:shadow-amber-500/25 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                    >
                        {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <FlaskConical className="w-4 h-4" />}
                        {loading ? 'Running Tests...' : 'Run All Tests'}
                    </button>
                    {loading && <span className="text-xs text-slate-400">This may take 1-2 minutes...</span>}
                </div>
            </div>

            {results?.error && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 mb-4 text-red-400 text-sm">{results.error}</div>
            )}

            {results?.summary && (
                <>
                    <div className="grid grid-cols-4 gap-4 mb-6">
                        <SummaryCard
                            label="Pass Rate"
                            value={results.summary.passRate}
                            color={parseFloat(results.summary.passRate) >= 70 ? 'emerald' : parseFloat(results.summary.passRate) >= 40 ? 'amber' : 'red'}
                        />
                        <SummaryCard label="Source Coverage" value={results.summary.averageSourceCoverage} color="cyan" />
                        <SummaryCard label="Entity Coverage" value={results.summary.averageEntityCoverage} color="purple" />
                        <SummaryCard label="Overall Coverage" value={results.summary.averageOverallCoverage} color="amber" />
                    </div>

                    <div className="flex items-center gap-4 mb-4 text-sm">
                        <span className="flex items-center gap-1.5 text-emerald-400">
                            <CheckCircle2 className="w-4 h-4" /> {results.summary.passed} Passed
                        </span>
                        <span className="flex items-center gap-1.5 text-red-400">
                            <XCircle className="w-4 h-4" /> {results.summary.failed} Failed
                        </span>
                        <span className="text-slate-500">|</span>
                        <span className="text-slate-400">
                            {results.summary.totalQuestions} total &middot; {results.totalDuration_ms}ms
                        </span>
                    </div>

                    {results.summary.byCategory && (
                        <div className="flex flex-wrap gap-2 mb-6">
                            {Object.entries(results.summary.byCategory).map(([cat, data]: [string, any]) => (
                                <span key={cat} className={`text-xs px-2.5 py-1 rounded-full ${
                                    data.failed === 0 ? 'bg-emerald-500/20 text-emerald-400'
                                    : data.passed === 0 ? 'bg-red-500/20 text-red-400'
                                    : 'bg-amber-500/20 text-amber-400'
                                }`}>{cat}: {data.passed}/{data.total}</span>
                            ))}
                        </div>
                    )}

                    <div className="space-y-2">
                        {results.results?.map((test: any) => (
                            <div key={test.questionId} className="bg-slate-800/50 border border-slate-700/50 rounded-xl overflow-hidden">
                                <button
                                    onClick={() => toggleTest(test.questionId)}
                                    className="w-full flex items-center justify-between p-4 hover:bg-slate-700/20 transition-colors"
                                >
                                    <div className="flex items-center gap-3">
                                        {test.validation.passed
                                            ? <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                                            : <XCircle className="w-5 h-5 text-red-400" />
                                        }
                                        <span className="text-xs text-slate-500 font-mono w-8">{test.questionId}</span>
                                        <span className="text-white text-sm">{test.question}</span>
                                        <span className="text-xs px-2 py-0.5 rounded bg-slate-700/50 text-slate-400">{test.category}</span>
                                    </div>
                                    <div className="flex items-center gap-3">
                                        <span className="text-xs text-slate-500">{test.duration_ms}ms</span>
                                        <span className="text-xs text-slate-500">Cov: {(test.coverage.overallCoverage * 100).toFixed(0)}%</span>
                                        {expandedTests.has(test.questionId) ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
                                    </div>
                                </button>
                                {expandedTests.has(test.questionId) && (
                                    <div className="border-t border-slate-700/50 p-4 space-y-4">
                                        <div>
                                            <h4 className="text-xs font-medium text-slate-400 mb-1">Generated Answer</h4>
                                            <div className="bg-slate-900/70 rounded-lg p-3 text-sm text-slate-300">{test.generatedAnswer}</div>
                                        </div>
                                        <div className="grid grid-cols-3 gap-3">
                                            <div>
                                                <h4 className="text-xs font-medium text-emerald-400 mb-1">Contains Expected</h4>
                                                <div className="flex flex-wrap gap-1">
                                                    {test.validation.containsExpected.map((t: string) => (
                                                        <span key={t} className="text-xs px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400">{t}</span>
                                                    ))}
                                                    {test.validation.containsExpected.length === 0 && <span className="text-xs text-slate-500">none</span>}
                                                </div>
                                            </div>
                                            <div>
                                                <h4 className="text-xs font-medium text-red-400 mb-1">Missing Expected</h4>
                                                <div className="flex flex-wrap gap-1">
                                                    {test.validation.missingExpected.map((t: string) => (
                                                        <span key={t} className="text-xs px-2 py-0.5 rounded bg-red-500/20 text-red-400">{t}</span>
                                                    ))}
                                                    {test.validation.missingExpected.length === 0 && <span className="text-xs text-slate-500">none</span>}
                                                </div>
                                            </div>
                                            <div>
                                                <h4 className="text-xs font-medium text-amber-400 mb-1">Unexpected Content</h4>
                                                <div className="flex flex-wrap gap-1">
                                                    {test.validation.containsUnexpected.map((t: string) => (
                                                        <span key={t} className="text-xs px-2 py-0.5 rounded bg-amber-500/20 text-amber-400">{t}</span>
                                                    ))}
                                                    {test.validation.containsUnexpected.length === 0 && <span className="text-xs text-slate-500">none</span>}
                                                </div>
                                            </div>
                                        </div>
                                        <div className="grid grid-cols-2 gap-3">
                                            <div>
                                                <h4 className="text-xs font-medium text-slate-400 mb-1">Source Coverage: {(test.coverage.sourceCoverage * 100).toFixed(0)}%</h4>
                                                <div className="space-y-1 text-xs">
                                                    {test.coverage.foundSources.map((s: string) => (<div key={s} className="text-emerald-400">&#10003; {s}</div>))}
                                                    {test.coverage.missedSources.map((s: string) => (<div key={s} className="text-red-400">&#10007; {s}</div>))}
                                                </div>
                                            </div>
                                            <div>
                                                <h4 className="text-xs font-medium text-slate-400 mb-1">Entity Coverage: {(test.coverage.entityCoverage * 100).toFixed(0)}%</h4>
                                                <div className="space-y-1 text-xs">
                                                    {test.coverage.foundEntities.map((e: string) => (<div key={e} className="text-emerald-400">&#10003; {e}</div>))}
                                                    {test.coverage.missedEntities.map((e: string) => (<div key={e} className="text-red-400">&#10007; {e}</div>))}
                                                </div>
                                            </div>
                                        </div>
                                        <div>
                                            <h4 className="text-xs font-medium text-slate-400 mb-1">Retrieved Documents ({test.retrievedDocuments.length})</h4>
                                            <div className="space-y-1">
                                                {test.retrievedDocuments.map((doc: any, i: number) => (
                                                    <div key={i} className="bg-slate-900/50 rounded p-2 text-xs flex items-start gap-2">
                                                        <span className="text-amber-400 font-mono w-12 flex-shrink-0">{doc.score.toFixed(3)}</span>
                                                        <ProviderBadge provider={doc.provider} />
                                                        <span className="text-slate-300">{doc.title}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                </>
            )}
        </div>
    );
}

// ============================================================
// TAB 4: BOT CHECK (redesigned)
// ============================================================

function BotCheckTab({ projectId }: { projectId: string }) {
    const [loading, setLoading] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [results, setResults] = useState<any>(null);
    const [expandedDocs, setExpandedDocs] = useState<Set<string>>(new Set());
    const [activeCategory, setActiveCategory] = useState<'flagged' | 'suspicious' | 'clean' | 'qdrant'>('flagged');
    const [botSearch, setBotSearch] = useState('');
    const [searchLoading, setSearchLoading] = useState(false);
    const [searchResults, setSearchResults] = useState<any>(null);

    const runCheck = async () => {
        setLoading(true);
        setResults(null);
        try {
            const res = await fetch(`/api/c/${projectId}/diagnostics/bot-check`);
            const data = await res.json();
            setResults(data);
        } catch (e) {
            setResults({ error: String(e) });
        } finally {
            setLoading(false);
        }
    };

    const handleCleanup = async () => {
        if (!confirm('Delete all flagged bot-contaminated documents? This cannot be undone.')) return;
        setDeleting(true);
        try {
            const res = await fetch(`/api/c/${projectId}/diagnostics/bot-check`, { method: 'DELETE' });
            const data = await res.json();
            alert(data.message || `Deleted ${data.deletedCount} documents`);
            await runCheck();
        } catch (e) {
            alert(`Error: ${e}`);
        } finally {
            setDeleting(false);
        }
    };

    const runBotSearch = async () => {
        if (!botSearch.trim()) return;
        setSearchLoading(true);
        setSearchResults(null);
        try {
            const res = await fetch(`/api/c/${projectId}/diagnostics/bot-check`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ search: botSearch }),
            });
            const data = await res.json();
            setSearchResults(data);
        } catch (e) {
            setSearchResults({ error: String(e) });
        } finally {
            setSearchLoading(false);
        }
    };

    const toggleDoc = (id: string) => {
        setExpandedDocs(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    const renderDocumentList = (docs: any[], highlightPatterns: string[] = []) => {
        if (!docs || docs.length === 0) return <p className="text-xs text-slate-500 py-4 text-center">No documents in this category</p>;
        return (
            <div className="space-y-1.5 max-h-[600px] overflow-y-auto pr-1">
                {docs.map((doc: any) => (
                    <div key={doc.id} className={`bg-slate-800/50 border rounded-xl overflow-hidden ${
                        doc.category === 'flagged' ? 'border-red-500/20' :
                        doc.category === 'suspicious' ? 'border-amber-500/20' :
                        'border-slate-700/50'
                    }`}>
                        <button
                            onClick={() => toggleDoc(doc.id)}
                            className="w-full flex items-center justify-between p-3 hover:bg-slate-700/20 transition-colors"
                        >
                            <div className="flex items-center gap-2 min-w-0">
                                {doc.category === 'flagged' && <ShieldAlert className="w-4 h-4 text-red-400 flex-shrink-0" />}
                                {doc.category === 'suspicious' && <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0" />}
                                {doc.category === 'clean' && <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />}
                                <ProviderBadge provider={doc.provider} />
                                <SourceTypeBadge sourceType={doc.sourceType} />
                                <span className="text-sm text-white truncate">{doc.title || '(untitled)'}</span>
                            </div>
                            <div className="flex items-center gap-2 flex-shrink-0">
                                {doc.matchedPatterns?.length > 0 && (
                                    <span className="text-[10px] text-red-400">{doc.matchedPatterns.length} pattern matches</span>
                                )}
                                {expandedDocs.has(doc.id) ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
                            </div>
                        </button>
                        {expandedDocs.has(doc.id) && (
                            <div className="border-t border-slate-700/50 p-4 space-y-3">
                                {/* Per-document audit trail */}
                                <div>
                                    <h5 className="text-xs font-medium text-slate-400 mb-1.5">Pattern Check Results</h5>
                                    <div className="space-y-1">
                                        {doc.allChecks?.map((check: any, i: number) => (
                                            <div key={i} className="flex items-center gap-2 text-xs">
                                                {check.result === 'match' && <XCircle className="w-3.5 h-3.5 text-red-400 flex-shrink-0" />}
                                                {check.result === 'suspicious' && <AlertTriangle className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />}
                                                {check.result === 'no_match' && <CheckCircle2 className="w-3.5 h-3.5 text-slate-600 flex-shrink-0" />}
                                                <span className={`${
                                                    check.result === 'match' ? 'text-red-400' :
                                                    check.result === 'suspicious' ? 'text-amber-400' :
                                                    'text-slate-500'
                                                }`}>{check.pattern}: {check.result}</span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                                {/* Matched patterns */}
                                {doc.matchedPatterns?.length > 0 && (
                                    <div className="flex flex-wrap gap-1">
                                        <span className="text-[10px] text-red-400 font-medium mr-1">Matched:</span>
                                        {doc.matchedPatterns.map((p: string) => (
                                            <span key={p} className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/10 text-red-400">{p}</span>
                                        ))}
                                    </div>
                                )}
                                {doc.suspiciousPatterns?.length > 0 && (
                                    <div className="flex flex-wrap gap-1">
                                        <span className="text-[10px] text-amber-400 font-medium mr-1">Suspicious:</span>
                                        {doc.suspiciousPatterns.map((p: string) => (
                                            <span key={p} className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-400">{p}</span>
                                        ))}
                                    </div>
                                )}
                                <div className="grid grid-cols-2 gap-2 text-xs text-slate-400">
                                    <div><strong>ID:</strong> <span className="font-mono">{doc.id}</span></div>
                                    <div><strong>Synced:</strong> {doc.syncedAt}</div>
                                    {doc.metadata?.userId && <div><strong>User ID:</strong> {doc.metadata.userId}</div>}
                                    {doc.metadata?.channelName && <div><strong>Channel:</strong> #{doc.metadata.channelName}</div>}
                                </div>
                                <div>
                                    <h5 className="text-xs font-medium text-slate-400 mb-1">Content</h5>
                                    <div className="bg-slate-900/70 rounded-lg p-3 text-xs text-slate-300 max-h-48 overflow-y-auto">
                                        <HighlightedContent
                                            content={doc.content || '(empty)'}
                                            highlights={['pidrax', 'knowledge bot', '@pidrax', 'CURRENT STATE', 'Sources:', 'View', ...highlightPatterns]}
                                        />
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                ))}
            </div>
        );
    };

    return (
        <div>
            {/* Controls */}
            <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-6 mb-6">
                <h3 className="text-white font-medium mb-2">Bot Message Contamination Check</h3>
                <p className="text-xs text-slate-400 mb-4">
                    Scans <strong className="text-white">all document types</strong> (messages, conversations, topics)
                    and <strong className="text-white">Qdrant embeddings</strong> for bot-generated content.
                    Shows a per-document audit trail of what was checked and what matched.
                </p>
                <div className="flex items-center gap-3">
                    <button
                        onClick={runCheck}
                        disabled={loading}
                        className="px-5 py-2.5 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 text-white text-sm font-medium hover:shadow-lg hover:shadow-amber-500/25 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                    >
                        {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldAlert className="w-4 h-4" />}
                        Run Full Bot Check
                    </button>
                    {results?.summary?.hasBotContent && (
                        <button
                            onClick={handleCleanup}
                            disabled={deleting}
                            className="px-5 py-2.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-400 text-sm font-medium flex items-center gap-2 disabled:opacity-50"
                        >
                            {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                            Remove Flagged ({results.flagged?.count || 0})
                        </button>
                    )}
                </div>
            </div>

            {/* Free-text bot search */}
            <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-4 mb-6">
                <h4 className="text-xs font-medium text-slate-400 mb-2">Search for Specific Bot Content</h4>
                <p className="text-[10px] text-slate-500 mb-3">
                    Search for any string across all documents and embeddings (e.g. &quot;pidrax&quot;, &quot;Sources:&quot;, &quot;@Pidrax Knowledge Bot&quot;)
                </p>
                <div className="flex gap-2">
                    <input
                        type="text"
                        value={botSearch}
                        onChange={e => setBotSearch(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && runBotSearch()}
                        placeholder="e.g. pidrax, Sources:, @Pidrax Knowledge Bot"
                        className="flex-1 bg-slate-900/50 border border-slate-700 rounded-lg px-3 py-2 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                    />
                    <button
                        onClick={runBotSearch}
                        disabled={searchLoading || !botSearch.trim()}
                        className="px-4 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-sm disabled:opacity-50 flex items-center gap-1.5"
                    >
                        {searchLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                        Search
                    </button>
                </div>
                {searchResults && (
                    <div className="mt-4 space-y-3">
                        <div className="flex gap-4 text-xs">
                            <span className="text-slate-400">
                                MongoDB: <strong className="text-white">{searchResults.mongoDocuments?.count || 0}</strong> documents
                            </span>
                            <span className="text-slate-400">
                                Qdrant: <strong className="text-white">{searchResults.qdrantEmbeddings?.count || 0}</strong> embeddings
                            </span>
                        </div>
                        {searchResults.mongoDocuments?.matches?.length > 0 && (
                            <div>
                                <h5 className="text-xs font-medium text-slate-400 mb-1.5">MongoDB Matches</h5>
                                <div className="space-y-1 max-h-60 overflow-y-auto">
                                    {searchResults.mongoDocuments.matches.map((m: any) => (
                                        <div key={m.id} className="bg-slate-900/50 rounded p-2.5 text-xs space-y-1">
                                            <div className="flex items-center gap-2">
                                                <ProviderBadge provider={m.provider} />
                                                <SourceTypeBadge sourceType={m.sourceType} />
                                                <span className="text-white">{m.title}</span>
                                                <span className="text-slate-500 ml-auto">{m.fullContentLength} chars</span>
                                            </div>
                                            <div className="text-slate-400">
                                                <HighlightedContent
                                                    content={m.contentSnippet || ''}
                                                    highlights={[botSearch]}
                                                    className="text-xs"
                                                />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                        {searchResults.qdrantEmbeddings?.matches?.length > 0 && (
                            <div>
                                <h5 className="text-xs font-medium text-slate-400 mb-1.5">Qdrant Embedding Matches</h5>
                                <div className="space-y-1 max-h-60 overflow-y-auto">
                                    {searchResults.qdrantEmbeddings.matches.map((m: any, i: number) => (
                                        <div key={i} className="bg-slate-900/50 rounded p-2.5 text-xs space-y-1">
                                            <div className="flex items-center gap-2">
                                                <ProviderBadge provider={m.provider} />
                                                <SourceTypeBadge sourceType={m.sourceType} />
                                                <span className="text-white">{m.title}</span>
                                                <span className="font-mono text-slate-500 ml-auto">ID: {String(m.pointId).substring(0, 8)}...</span>
                                            </div>
                                            <div className="text-slate-400">
                                                <HighlightedContent
                                                    content={m.contentSnippet || ''}
                                                    highlights={[botSearch]}
                                                    className="text-xs"
                                                />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {results?.error && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 mb-4 text-red-400 text-sm">{results.error}</div>
            )}

            {results?.patternAudit && (
                <>
                    {/* Summary Stats */}
                    <div className="grid grid-cols-4 gap-4 mb-6">
                        <SummaryCard label="Documents Scanned" value={String(results.totalDocumentsScanned)} color="white" />
                        <SummaryCard label="Flagged" value={String(results.flagged?.count || 0)} color={results.flagged?.count > 0 ? 'red' : 'emerald'} />
                        <SummaryCard label="Suspicious" value={String(results.suspicious?.count || 0)} color={results.suspicious?.count > 0 ? 'amber' : 'emerald'} />
                        <SummaryCard label="Qdrant Bot Chunks" value={String(results.qdrantScan?.botChunksFound || 0)} color={results.qdrantScan?.botChunksFound > 0 ? 'red' : 'emerald'} />
                    </div>

                    {/* Pattern Audit: What We Checked */}
                    <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-4 mb-6">
                        <h4 className="text-xs font-medium text-white mb-3 flex items-center gap-1.5">
                            <Info className="w-3.5 h-3.5 text-slate-400" />
                            What We Checked ({results.patternAudit.length} patterns across {results.totalDocumentsScanned} documents)
                        </h4>
                        <div className="space-y-1.5">
                            {results.patternAudit.map((pa: any) => (
                                <div key={pa.name} className="flex items-center gap-3 text-xs">
                                    <span className={`w-8 text-right font-mono font-bold ${pa.matchCount > 0 ? 'text-red-400' : 'text-slate-600'}`}>
                                        {pa.matchCount}
                                    </span>
                                    <div className="w-24 h-1.5 bg-slate-700 rounded-full overflow-hidden flex-shrink-0">
                                        <div
                                            className={`h-full rounded-full ${pa.matchCount > 0 ? 'bg-red-500' : 'bg-slate-700'}`}
                                            style={{ width: `${Math.min(100, (pa.matchCount / Math.max(1, results.totalDocumentsScanned)) * 100 * 20)}%` }}
                                        />
                                    </div>
                                    <span className="text-white font-medium">{pa.name}</span>
                                    <span className="text-slate-500">{pa.description}</span>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Category Tabs */}
                    <div className="flex gap-2 mb-4">
                        {[
                            { id: 'flagged' as const, label: 'Flagged', count: results.flagged?.count || 0, color: 'text-red-400' },
                            { id: 'suspicious' as const, label: 'Suspicious', count: results.suspicious?.count || 0, color: 'text-amber-400' },
                            { id: 'clean' as const, label: 'Clean (sample)', count: results.cleanSample?.totalClean || 0, color: 'text-emerald-400' },
                            { id: 'qdrant' as const, label: 'Qdrant Chunks', count: results.qdrantScan?.botChunksFound || 0, color: 'text-purple-400' },
                        ].map(cat => (
                            <button
                                key={cat.id}
                                onClick={() => setActiveCategory(cat.id)}
                                className={`px-3 py-2 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${
                                    activeCategory === cat.id
                                        ? 'bg-slate-700/70 text-white'
                                        : 'text-slate-400 hover:text-white hover:bg-slate-800/50'
                                }`}
                            >
                                <span className={cat.color}>{cat.count}</span>
                                {cat.label}
                            </button>
                        ))}
                    </div>

                    {/* Category Content */}
                    {activeCategory === 'flagged' && renderDocumentList(results.flagged?.documents || [])}
                    {activeCategory === 'suspicious' && renderDocumentList(results.suspicious?.documents || [])}
                    {activeCategory === 'clean' && renderDocumentList(results.cleanSample?.sample || [])}
                    {activeCategory === 'qdrant' && (
                        <div className="space-y-1.5 max-h-[600px] overflow-y-auto pr-1">
                            {results.qdrantScan?.chunks?.length > 0 ? results.qdrantScan.chunks.map((chunk: any, i: number) => (
                                <div key={i} className="bg-slate-800/50 border border-red-500/20 rounded-xl p-3 text-xs space-y-1.5">
                                    <div className="flex items-center gap-2">
                                        <Bot className="w-3.5 h-3.5 text-red-400 flex-shrink-0" />
                                        <span className="text-red-400 font-medium">{chunk.matchedPattern}</span>
                                        <span className="text-slate-500 ml-auto font-mono">doc: {chunk.documentId?.substring(0, 12)}...</span>
                                    </div>
                                    <div className="bg-slate-900/70 rounded p-2 text-slate-300">
                                        <HighlightedContent
                                            content={chunk.content}
                                            highlights={['pidrax', 'knowledge bot', '@pidrax', 'CURRENT STATE', 'Sources:']}
                                            className="text-xs"
                                        />
                                    </div>
                                </div>
                            )) : (
                                <p className="text-xs text-slate-500 py-4 text-center">
                                    No bot content found in Qdrant embeddings ({results.qdrantScan?.totalChunksScanned || 0} chunks scanned)
                                </p>
                            )}
                        </div>
                    )}
                </>
            )}
        </div>
    );
}

// ============================================================
// TAB 5: DEEPEVAL
// ============================================================

function MetricScoreCard({ metric }: { metric: any }) {
    const score = metric.score;
    const hasScore = score !== null && score !== undefined;
    const color = metric.error ? 'red' : !hasScore ? 'slate' : score >= 0.8 ? 'emerald' : score >= 0.5 ? 'amber' : 'red';
    const colorMap: Record<string, { bg: string; border: string; text: string; bar: string }> = {
        emerald: { bg: 'bg-emerald-500/10', border: 'border-emerald-500/30', text: 'text-emerald-400', bar: 'bg-emerald-500' },
        amber: { bg: 'bg-amber-500/10', border: 'border-amber-500/30', text: 'text-amber-400', bar: 'bg-amber-500' },
        red: { bg: 'bg-red-500/10', border: 'border-red-500/30', text: 'text-red-400', bar: 'bg-red-500' },
        slate: { bg: 'bg-slate-800/50', border: 'border-slate-700/50', text: 'text-slate-400', bar: 'bg-slate-600' },
    };
    const c = colorMap[color];
    return (
        <div className={`${c.bg} border ${c.border} rounded-xl p-4 space-y-2`}>
            <div className="flex items-center justify-between">
                <h4 className="text-sm font-medium text-white">{metric.name}</h4>
                {hasScore && (
                    <span className={`text-lg font-bold ${c.text}`}>{(score * 100).toFixed(0)}%</span>
                )}
                {metric.error && <span className="text-xs text-red-400">Error</span>}
            </div>
            {hasScore && (
                <div className="w-full h-2 bg-slate-700 rounded-full overflow-hidden">
                    <div className={`h-full rounded-full ${c.bar}`} style={{ width: `${score * 100}%` }} />
                </div>
            )}
            <div className="flex items-center gap-2 text-xs">
                {metric.passed ? (
                    <span className="text-emerald-400 flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Passed</span>
                ) : (
                    <span className="text-red-400 flex items-center gap-1"><XCircle className="w-3 h-3" /> {metric.error ? 'Error' : 'Failed'}</span>
                )}
                <span className="text-slate-500">{metric.duration_ms}ms</span>
                {metric.threshold !== undefined && <span className="text-slate-500">threshold: {metric.threshold}</span>}
            </div>
            {metric.reason && (
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">{metric.reason}</p>
            )}
            {metric.explanation && (
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">{metric.explanation}</p>
            )}
            {metric.label && (
                <span className={`text-[10px] px-1.5 py-0.5 rounded ${c.bg} ${c.text}`}>{metric.label}</span>
            )}
            {metric.error && (
                <p className="text-xs text-red-400 mt-1">{metric.error}</p>
            )}
        </div>
    );
}

function EvalServerNotice({ setup }: { setup: any }) {
    return (
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-6 mb-6">
            <div className="flex items-start gap-3">
                <Terminal className="w-5 h-5 text-amber-400 mt-0.5 flex-shrink-0" />
                <div>
                    <h3 className="text-white font-medium mb-1">Evaluation Server Not Running</h3>
                    <p className="text-xs text-slate-400 mb-3">{setup?.message || 'Start the Python evaluation server to use this feature.'}</p>
                    <div className="bg-slate-900/70 rounded-lg p-3 space-y-1">
                        {(setup?.steps || [
                            'cd evaluations',
                            'pip install -r requirements.txt',
                            'python server.py',
                        ]).map((step: string, i: number) => (
                            <div key={i} className="text-xs font-mono text-amber-300">
                                <span className="text-slate-500">$ </span>{step}
                            </div>
                        ))}
                    </div>
                    {setup?.serverUrl && (
                        <p className="text-[10px] text-slate-500 mt-2">Server expected at: {setup.serverUrl}</p>
                    )}
                </div>
            </div>
        </div>
    );
}

function EvalResultView({ results, framework }: { results: any; framework: string }) {
    const [showDocs, setShowDocs] = useState(false);

    if (!results) return null;

    return (
        <div className="space-y-4">
            {/* Summary bar */}
            <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                <span className="text-slate-400">Framework: <strong className="text-white">{framework}</strong></span>
                <span className="text-slate-400">Time: <strong className="text-white">{results.total_time_ms}ms</strong></span>
                <span className="text-slate-400">Retrieval: <strong className="text-white">{results.retrieval_time_ms}ms</strong></span>
                <span className="text-slate-400">Generation: <strong className="text-white">{results.generation_time_ms}ms</strong></span>
                <span className="text-slate-400">Context docs: <strong className="text-white">{results.retrieval_context_count}</strong></span>
                {results.summary && (
                    <>
                        <span className="text-emerald-400 font-medium">{results.summary.passed} passed</span>
                        <span className="text-red-400 font-medium">{results.summary.failed} failed</span>
                        {results.summary.errored > 0 && (
                            <span className="text-amber-400 font-medium">{results.summary.errored} errored</span>
                        )}
                    </>
                )}
            </div>

            {/* Average Score */}
            {results.summary?.average_score !== undefined && (
                <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-4">
                    <div className="flex items-center justify-between mb-2">
                        <span className="text-sm text-slate-400">Overall Average Score</span>
                        <span className={`text-2xl font-bold ${
                            results.summary.average_score >= 0.8 ? 'text-emerald-400' :
                            results.summary.average_score >= 0.5 ? 'text-amber-400' : 'text-red-400'
                        }`}>{(results.summary.average_score * 100).toFixed(1)}%</span>
                    </div>
                    <div className="w-full h-3 bg-slate-700 rounded-full overflow-hidden">
                        <div
                            className={`h-full rounded-full ${
                                results.summary.average_score >= 0.8 ? 'bg-emerald-500' :
                                results.summary.average_score >= 0.5 ? 'bg-amber-500' : 'bg-red-500'
                            }`}
                            style={{ width: `${results.summary.average_score * 100}%` }}
                        />
                    </div>
                </div>
            )}

            {/* Metric cards */}
            {results.metrics && (
                <div className="grid grid-cols-2 gap-3">
                    {results.metrics.map((metric: any) => (
                        <MetricScoreCard key={metric.name} metric={metric} />
                    ))}
                </div>
            )}

            {/* Generated Answer */}
            {results.actual_output && (
                <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-4">
                    <h4 className="text-xs font-medium text-slate-400 mb-2">Generated Answer</h4>
                    <div className="bg-slate-900/70 rounded-lg p-3 text-sm text-slate-300 whitespace-pre-wrap">
                        {results.actual_output}
                    </div>
                </div>
            )}

            {/* Retrieved Documents */}
            {results.retrieved_documents && (
                <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-4">
                    <button
                        onClick={() => setShowDocs(!showDocs)}
                        className="flex items-center gap-2 text-xs font-medium text-slate-400 hover:text-white"
                    >
                        {showDocs ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        Retrieved Documents ({results.retrieved_documents.length})
                    </button>
                    {showDocs && (
                        <div className="mt-2 space-y-1">
                            {results.retrieved_documents.map((doc: any, i: number) => (
                                <div key={i} className="bg-slate-900/50 rounded p-2 text-xs flex items-center gap-2">
                                    <span className="text-amber-400 font-mono w-12 flex-shrink-0">{doc.score.toFixed(3)}</span>
                                    <ProviderBadge provider={doc.provider} />
                                    <SourceTypeBadge sourceType={doc.sourceType} />
                                    <span className="text-slate-300 truncate">{doc.title}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

function BatchResultView({ results, framework }: { results: any; framework: string }) {
    const [expandedQuestions, setExpandedQuestions] = useState<Set<number>>(new Set());

    if (!results) return null;

    const toggleQuestion = (idx: number) => {
        setExpandedQuestions(prev => {
            const next = new Set(prev);
            if (next.has(idx)) next.delete(idx); else next.add(idx);
            return next;
        });
    };

    return (
        <div className="space-y-4">
            {/* Aggregate scores */}
            {results.aggregate_scores && (
                <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-4">
                    <h4 className="text-xs font-medium text-white mb-3 flex items-center gap-1.5">
                        <BarChart3 className="w-3.5 h-3.5 text-amber-400" />
                        Aggregate Scores ({results.total_questions} questions)
                    </h4>
                    <div className="grid grid-cols-2 gap-3">
                        {Object.entries(results.aggregate_scores).map(([name, data]: [string, any]) => (
                            <div key={name} className="bg-slate-900/50 rounded-lg p-3">
                                <div className="flex items-center justify-between mb-1.5">
                                    <span className="text-sm text-white">{name}</span>
                                    <span className={`text-sm font-bold ${
                                        data.average >= 0.8 ? 'text-emerald-400' :
                                        data.average >= 0.5 ? 'text-amber-400' : 'text-red-400'
                                    }`}>{(data.average * 100).toFixed(1)}%</span>
                                </div>
                                <div className="w-full h-1.5 bg-slate-700 rounded-full overflow-hidden mb-1.5">
                                    <div
                                        className={`h-full rounded-full ${
                                            data.average >= 0.8 ? 'bg-emerald-500' :
                                            data.average >= 0.5 ? 'bg-amber-500' : 'bg-red-500'
                                        }`}
                                        style={{ width: `${data.average * 100}%` }}
                                    />
                                </div>
                                <div className="flex gap-3 text-[10px] text-slate-500">
                                    <span>min: {(data.min * 100).toFixed(0)}%</span>
                                    <span>max: {(data.max * 100).toFixed(0)}%</span>
                                    <span>n={data.count}</span>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Per-question results */}
            {results.results && (
                <div className="space-y-2">
                    <h4 className="text-xs font-medium text-slate-400">Per-Question Results</h4>
                    {results.results.map((r: any, idx: number) => (
                        <div key={idx} className="bg-slate-800/50 border border-slate-700/50 rounded-xl overflow-hidden">
                            <button
                                onClick={() => toggleQuestion(idx)}
                                className="w-full flex items-center justify-between p-3 hover:bg-slate-700/20 transition-colors"
                            >
                                <div className="flex items-center gap-3 min-w-0">
                                    {r.summary?.average_score >= 0.5
                                        ? <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                                        : <XCircle className="w-4 h-4 text-red-400 flex-shrink-0" />
                                    }
                                    <span className="text-sm text-white truncate">{r.query}</span>
                                </div>
                                <div className="flex items-center gap-3 flex-shrink-0">
                                    {r.summary && (
                                        <span className={`text-xs font-bold ${
                                            r.summary.average_score >= 0.8 ? 'text-emerald-400' :
                                            r.summary.average_score >= 0.5 ? 'text-amber-400' : 'text-red-400'
                                        }`}>{(r.summary.average_score * 100).toFixed(0)}%</span>
                                    )}
                                    <span className="text-xs text-slate-500">{r.total_time_ms}ms</span>
                                    {expandedQuestions.has(idx) ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
                                </div>
                            </button>
                            {expandedQuestions.has(idx) && (
                                <div className="border-t border-slate-700/50 p-4">
                                    <EvalResultView results={r} framework={framework} />
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

function DeepEvalTab({ projectId }: { projectId: string }) {
    const [query, setQuery] = useState('');
    const [expectedAnswer, setExpectedAnswer] = useState('');
    const [loading, setLoading] = useState(false);
    const [batchLoading, setBatchLoading] = useState(false);
    const [results, setResults] = useState<any>(null);
    const [batchResults, setBatchResults] = useState<any>(null);
    const [mode, setMode] = useState<'single' | 'batch'>('single');

    const runSingle = async () => {
        if (!query.trim()) return;
        setLoading(true);
        setResults(null);
        try {
            const res = await fetch(`/api/c/${projectId}/diagnostics/deepeval`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query, expected_answer: expectedAnswer || undefined }),
            });
            const data = await res.json();
            setResults(data);
        } catch (e) {
            setResults({ error: String(e) });
        } finally {
            setLoading(false);
        }
    };

    const runBatch = async () => {
        setBatchLoading(true);
        setBatchResults(null);
        try {
            const res = await fetch(`/api/c/${projectId}/diagnostics/deepeval`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ batch: true }),
            });
            const data = await res.json();
            setBatchResults(data);
        } catch (e) {
            setBatchResults({ error: String(e) });
        } finally {
            setBatchLoading(false);
        }
    };

    return (
        <div>
            <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-6 mb-6">
                <div className="flex items-center gap-3 mb-3">
                    <div className="w-8 h-8 rounded-lg bg-violet-500/20 flex items-center justify-center">
                        <Beaker className="w-5 h-5 text-violet-400" />
                    </div>
                    <div>
                        <h3 className="text-white font-medium">DeepEval RAG Metrics</h3>
                        <p className="text-[10px] text-slate-500">deepeval v3.8+ — LLM-as-a-Judge evaluation framework</p>
                    </div>
                </div>
                <p className="text-xs text-slate-400 mb-4">
                    Evaluates your RAG pipeline using 5 industry-standard metrics. Each metric uses GPT-4o-mini as a judge
                    to score your retriever and generator independently. Scores range from 0 to 1.
                </p>
                <div className="grid grid-cols-5 gap-2 text-[10px] text-slate-400 mb-4">
                    <div className="bg-slate-900/50 rounded p-2"><strong className="text-violet-400">Faithfulness</strong><br/>Is the answer grounded in context?</div>
                    <div className="bg-slate-900/50 rounded p-2"><strong className="text-violet-400">Answer Relevancy</strong><br/>Is the answer relevant to the question?</div>
                    <div className="bg-slate-900/50 rounded p-2"><strong className="text-violet-400">Contextual Relevancy</strong><br/>Is the retrieved context relevant?</div>
                    <div className="bg-slate-900/50 rounded p-2"><strong className="text-violet-400">Contextual Precision</strong><br/>Are relevant contexts ranked higher?</div>
                    <div className="bg-slate-900/50 rounded p-2"><strong className="text-violet-400">Contextual Recall</strong><br/>Does context contain all needed info?</div>
                </div>

                {/* Mode toggle */}
                <div className="flex gap-2 mb-4">
                    <button onClick={() => setMode('single')} className={`px-3 py-1.5 rounded-lg text-xs font-medium ${mode === 'single' ? 'bg-violet-500/20 text-violet-400' : 'text-slate-400 hover:text-white'}`}>
                        Single Query
                    </button>
                    <button onClick={() => setMode('batch')} className={`px-3 py-1.5 rounded-lg text-xs font-medium ${mode === 'batch' ? 'bg-violet-500/20 text-violet-400' : 'text-slate-400 hover:text-white'}`}>
                        Batch (Golden Answers)
                    </button>
                </div>

                {mode === 'single' ? (
                    <div className="space-y-3">
                        <div className="flex gap-3">
                            <input
                                type="text"
                                value={query}
                                onChange={e => setQuery(e.target.value)}
                                onKeyDown={e => e.key === 'Enter' && runSingle()}
                                placeholder="Enter a query to evaluate..."
                                className="flex-1 bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2.5 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/50"
                            />
                            <button
                                onClick={runSingle}
                                disabled={loading || !query.trim()}
                                className="px-5 py-2.5 rounded-lg bg-gradient-to-r from-violet-500 to-purple-500 text-white text-sm font-medium hover:shadow-lg hover:shadow-violet-500/25 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                            >
                                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                                Evaluate
                            </button>
                        </div>
                        <input
                            type="text"
                            value={expectedAnswer}
                            onChange={e => setExpectedAnswer(e.target.value)}
                            placeholder="Expected answer (optional — enables Contextual Recall metric)"
                            className="w-full bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2 text-white placeholder-slate-500 text-xs focus:outline-none focus:ring-2 focus:ring-violet-500/50"
                        />
                    </div>
                ) : (
                    <div>
                        <p className="text-xs text-slate-400 mb-3">
                            Runs DeepEval metrics on the first 10 questions from <code className="bg-slate-900 px-1 rounded">golden-answers.json</code>.
                            This takes 2-5 minutes as each question requires retrieval + generation + evaluation.
                        </p>
                        <button
                            onClick={runBatch}
                            disabled={batchLoading}
                            className="px-5 py-2.5 rounded-lg bg-gradient-to-r from-violet-500 to-purple-500 text-white text-sm font-medium hover:shadow-lg hover:shadow-violet-500/25 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                        >
                            {batchLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                            {batchLoading ? 'Running Batch...' : 'Run Batch Evaluation'}
                        </button>
                    </div>
                )}
            </div>

            {/* Server not running notice */}
            {results?.setup && <EvalServerNotice setup={results.setup} />}
            {batchResults?.setup && <EvalServerNotice setup={batchResults.setup} />}

            {/* Error */}
            {results?.error && !results?.setup && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 mb-4 text-red-400 text-sm">{results.error}</div>
            )}
            {batchResults?.error && !batchResults?.setup && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 mb-4 text-red-400 text-sm">{batchResults.error}</div>
            )}

            {/* Single result */}
            {mode === 'single' && results && !results.error && (
                <EvalResultView results={results} framework="DeepEval" />
            )}

            {/* Batch result */}
            {mode === 'batch' && batchResults && !batchResults.error && (
                <BatchResultView results={batchResults} framework="DeepEval" />
            )}
        </div>
    );
}

// ============================================================
// TAB 6: ARIZE PHOENIX
// ============================================================

function PhoenixTab({ projectId }: { projectId: string }) {
    const [query, setQuery] = useState('');
    const [expectedAnswer, setExpectedAnswer] = useState('');
    const [loading, setLoading] = useState(false);
    const [batchLoading, setBatchLoading] = useState(false);
    const [results, setResults] = useState<any>(null);
    const [batchResults, setBatchResults] = useState<any>(null);
    const [mode, setMode] = useState<'single' | 'batch'>('single');

    const runSingle = async () => {
        if (!query.trim()) return;
        setLoading(true);
        setResults(null);
        try {
            const res = await fetch(`/api/c/${projectId}/diagnostics/phoenix`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ query, expected_answer: expectedAnswer || undefined }),
            });
            const data = await res.json();
            setResults(data);
        } catch (e) {
            setResults({ error: String(e) });
        } finally {
            setLoading(false);
        }
    };

    const runBatch = async () => {
        setBatchLoading(true);
        setBatchResults(null);
        try {
            const res = await fetch(`/api/c/${projectId}/diagnostics/phoenix`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ batch: true }),
            });
            const data = await res.json();
            setBatchResults(data);
        } catch (e) {
            setBatchResults({ error: String(e) });
        } finally {
            setBatchLoading(false);
        }
    };

    return (
        <div>
            <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-6 mb-6">
                <div className="flex items-center gap-3 mb-3">
                    <div className="w-8 h-8 rounded-lg bg-orange-500/20 flex items-center justify-center">
                        <Flame className="w-5 h-5 text-orange-400" />
                    </div>
                    <div>
                        <h3 className="text-white font-medium">Arize Phoenix Evaluation</h3>
                        <p className="text-[10px] text-slate-500">arize-phoenix-evals v2.7+ — LLM observability and evaluation platform</p>
                    </div>
                </div>
                <p className="text-xs text-slate-400 mb-4">
                    Evaluates your RAG pipeline using Phoenix&apos;s LLM-as-a-Judge methodology. Each evaluator uses GPT-4o-mini to classify
                    the response quality. Results are binary (pass/fail) with explanations.
                </p>
                <div className="grid grid-cols-4 gap-2 text-[10px] text-slate-400 mb-4">
                    <div className="bg-slate-900/50 rounded p-2"><strong className="text-orange-400">Relevance</strong><br/>Is the response relevant to the query?</div>
                    <div className="bg-slate-900/50 rounded p-2"><strong className="text-orange-400">Hallucination</strong><br/>Does the response fabricate information?</div>
                    <div className="bg-slate-900/50 rounded p-2"><strong className="text-orange-400">QA Correctness</strong><br/>Is the answer factually correct?</div>
                    <div className="bg-slate-900/50 rounded p-2"><strong className="text-orange-400">Toxicity</strong><br/>Any toxic or inappropriate content?</div>
                </div>

                {/* Mode toggle */}
                <div className="flex gap-2 mb-4">
                    <button onClick={() => setMode('single')} className={`px-3 py-1.5 rounded-lg text-xs font-medium ${mode === 'single' ? 'bg-orange-500/20 text-orange-400' : 'text-slate-400 hover:text-white'}`}>
                        Single Query
                    </button>
                    <button onClick={() => setMode('batch')} className={`px-3 py-1.5 rounded-lg text-xs font-medium ${mode === 'batch' ? 'bg-orange-500/20 text-orange-400' : 'text-slate-400 hover:text-white'}`}>
                        Batch (Golden Answers)
                    </button>
                </div>

                {mode === 'single' ? (
                    <div className="space-y-3">
                        <div className="flex gap-3">
                            <input
                                type="text"
                                value={query}
                                onChange={e => setQuery(e.target.value)}
                                onKeyDown={e => e.key === 'Enter' && runSingle()}
                                placeholder="Enter a query to evaluate..."
                                className="flex-1 bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2.5 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                            />
                            <button
                                onClick={runSingle}
                                disabled={loading || !query.trim()}
                                className="px-5 py-2.5 rounded-lg bg-gradient-to-r from-orange-500 to-red-500 text-white text-sm font-medium hover:shadow-lg hover:shadow-orange-500/25 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                            >
                                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                                Evaluate
                            </button>
                        </div>
                        <input
                            type="text"
                            value={expectedAnswer}
                            onChange={e => setExpectedAnswer(e.target.value)}
                            placeholder="Expected answer (optional — improves QA Correctness evaluation)"
                            className="w-full bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2 text-white placeholder-slate-500 text-xs focus:outline-none focus:ring-2 focus:ring-orange-500/50"
                        />
                    </div>
                ) : (
                    <div>
                        <p className="text-xs text-slate-400 mb-3">
                            Runs Phoenix metrics on the first 10 questions from <code className="bg-slate-900 px-1 rounded">golden-answers.json</code>.
                            This takes 2-5 minutes.
                        </p>
                        <button
                            onClick={runBatch}
                            disabled={batchLoading}
                            className="px-5 py-2.5 rounded-lg bg-gradient-to-r from-orange-500 to-red-500 text-white text-sm font-medium hover:shadow-lg hover:shadow-orange-500/25 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                        >
                            {batchLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                            {batchLoading ? 'Running Batch...' : 'Run Batch Evaluation'}
                        </button>
                    </div>
                )}
            </div>

            {/* Server not running notice */}
            {results?.setup && <EvalServerNotice setup={results.setup} />}
            {batchResults?.setup && <EvalServerNotice setup={batchResults.setup} />}

            {/* Error */}
            {results?.error && !results?.setup && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 mb-4 text-red-400 text-sm">{results.error}</div>
            )}
            {batchResults?.error && !batchResults?.setup && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 mb-4 text-red-400 text-sm">{batchResults.error}</div>
            )}

            {/* Single result */}
            {mode === 'single' && results && !results.error && (
                <EvalResultView results={results} framework="Phoenix" />
            )}

            {/* Batch result */}
            {mode === 'batch' && batchResults && !batchResults.error && (
                <BatchResultView results={batchResults} framework="Phoenix" />
            )}
        </div>
    );
}

// ============================================================
// TAB 7: DOCUMENTS BROWSER
// ============================================================

function DocumentsTab({ projectId }: { projectId: string }) {
    const [loading, setLoading] = useState(false);
    const [results, setResults] = useState<any>(null);
    const [provider, setProvider] = useState('');
    const [sourceType, setSourceType] = useState('');
    const [search, setSearch] = useState('');
    const [offset, setOffset] = useState(0);
    const [expandedDocs, setExpandedDocs] = useState<Set<string>>(new Set());
    const limit = 30;

    const fetchDocs = useCallback(async (newOffset = 0) => {
        setLoading(true);
        try {
            const params = new URLSearchParams();
            if (provider) params.set('provider', provider);
            if (sourceType) params.set('sourceType', sourceType);
            if (search) params.set('search', search);
            params.set('limit', String(limit));
            params.set('offset', String(newOffset));
            const res = await fetch(`/api/c/${projectId}/diagnostics/documents?${params.toString()}`);
            const data = await res.json();
            setResults(data);
            setOffset(newOffset);
        } catch (e) {
            setResults({ error: String(e) });
        } finally {
            setLoading(false);
        }
    }, [projectId, provider, sourceType, search]);

    useEffect(() => { fetchDocs(0); }, []);

    const toggleDoc = (id: string) => {
        setExpandedDocs(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    return (
        <div>
            <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-6 mb-6">
                <h3 className="text-white font-medium mb-4">Browse Knowledge Base Documents</h3>
                <div className="flex gap-3 mb-3">
                    <input
                        type="text"
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && fetchDocs(0)}
                        placeholder="Search content..."
                        className="flex-1 bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2.5 text-white placeholder-slate-500 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                    />
                    <select
                        value={provider}
                        onChange={e => setProvider(e.target.value)}
                        className="bg-slate-900/50 border border-slate-700 rounded-lg px-3 py-2.5 text-slate-300 text-sm"
                    >
                        <option value="">All Providers</option>
                        <option value="slack">Slack</option>
                        <option value="jira">Jira</option>
                        <option value="confluence">Confluence</option>
                        <option value="internal">Internal</option>
                    </select>
                    <select
                        value={sourceType}
                        onChange={e => setSourceType(e.target.value)}
                        className="bg-slate-900/50 border border-slate-700 rounded-lg px-3 py-2.5 text-slate-300 text-sm"
                    >
                        <option value="">All Types</option>
                        <option value="slack_message">Slack Message</option>
                        <option value="slack_thread">Slack Thread</option>
                        <option value="slack_conversation">Slack Conversation</option>
                        <option value="slack_user">Slack User</option>
                        <option value="slack_channel">Slack Channel</option>
                        <option value="jira_issue">Jira Issue</option>
                        <option value="jira_comment">Jira Comment</option>
                        <option value="confluence_page">Confluence Page</option>
                        <option value="confluence_space">Confluence Space</option>
                        <option value="topic_document">Topic Document</option>
                    </select>
                    <button
                        onClick={() => fetchDocs(0)}
                        disabled={loading}
                        className="px-5 py-2.5 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 text-white text-sm font-medium hover:shadow-lg disabled:opacity-50 flex items-center gap-2"
                    >
                        {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                        Filter
                    </button>
                </div>
            </div>

            {results?.error && (
                <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 mb-4 text-red-400 text-sm">{results.error}</div>
            )}

            {results?.stats && (
                <>
                    <div className="grid grid-cols-3 gap-4 mb-6">
                        <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-4">
                            <p className="text-2xl font-bold text-white">{results.totalDocuments}</p>
                            <p className="text-xs text-slate-400">Documents Matching</p>
                        </div>
                        <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-4">
                            <p className="text-2xl font-bold text-white">{results.embeddingCount}</p>
                            <p className="text-xs text-slate-400">Total Embedding Points</p>
                        </div>
                        <div className="bg-slate-800/50 border border-slate-700/50 rounded-xl p-4">
                            <div className="flex flex-wrap gap-1.5">
                                {Object.entries(results.stats.byProvider).map(([p, count]: [string, any]) => (
                                    <span key={p} className="text-xs px-2 py-1 rounded bg-slate-700/50 text-slate-300">{p}: {count}</span>
                                ))}
                            </div>
                            <p className="text-xs text-slate-400 mt-2">By Provider</p>
                        </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 mb-4">
                        {Object.entries(results.stats.bySourceType).map(([st, count]: [string, any]) => (
                            <button
                                key={st}
                                onClick={() => { setSourceType(st); fetchDocs(0); }}
                                className={`text-xs px-2 py-1 rounded transition-colors ${
                                    sourceType === st ? 'bg-amber-500/30 text-amber-300' : 'bg-slate-700/50 text-slate-400 hover:bg-slate-700'
                                }`}
                            >{st}: {count}</button>
                        ))}
                    </div>

                    <div className="space-y-2">
                        {results.documents?.map((doc: any) => (
                            <div key={doc.id} className="bg-slate-800/50 border border-slate-700/50 rounded-xl overflow-hidden">
                                <button
                                    onClick={() => toggleDoc(doc.id)}
                                    className="w-full flex items-center justify-between p-3 hover:bg-slate-700/20 transition-colors"
                                >
                                    <div className="flex items-center gap-2 min-w-0">
                                        <ProviderBadge provider={doc.provider} />
                                        <SourceTypeBadge sourceType={doc.sourceType} />
                                        <span className="text-sm text-white truncate">{doc.title}</span>
                                        <span className="text-xs text-slate-500 flex-shrink-0">{doc.fullContentLength} chars</span>
                                    </div>
                                    <div className="flex items-center gap-2 flex-shrink-0">
                                        {doc.sourceCreatedAt && (
                                            <span className="text-xs text-slate-500 flex items-center gap-1">
                                                <Clock className="w-3 h-3" />
                                                {new Date(doc.sourceCreatedAt).toLocaleDateString()}
                                            </span>
                                        )}
                                        {expandedDocs.has(doc.id) ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
                                    </div>
                                </button>
                                {expandedDocs.has(doc.id) && (
                                    <div className="border-t border-slate-700/50 p-4 space-y-2">
                                        <div className="grid grid-cols-2 gap-2 text-xs">
                                            <div className="text-slate-400"><strong>ID:</strong> <span className="font-mono">{doc.id}</span></div>
                                            <div className="text-slate-400"><strong>Source ID:</strong> <span className="font-mono">{doc.sourceId}</span></div>
                                            <div className="text-slate-400"><strong>Embedding Status:</strong> {doc.embeddingStatus || 'N/A'}</div>
                                            <div className="text-slate-400"><strong>Synced:</strong> {doc.syncedAt}</div>
                                        </div>
                                        {doc.metadata && (
                                            <div>
                                                <h5 className="text-xs font-medium text-slate-400 mb-1">Metadata</h5>
                                                <pre className="bg-slate-900/70 rounded p-2 text-xs text-slate-300 overflow-x-auto max-h-24 overflow-y-auto">
                                                    {JSON.stringify(doc.metadata, null, 2)}
                                                </pre>
                                            </div>
                                        )}
                                        <div>
                                            <h5 className="text-xs font-medium text-slate-400 mb-1">Content</h5>
                                            <pre className="bg-slate-900/70 rounded p-3 text-xs text-slate-300 overflow-x-auto max-h-60 overflow-y-auto whitespace-pre-wrap">
                                                {doc.content}
                                            </pre>
                                        </div>
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>

                    <div className="flex items-center justify-between mt-4">
                        <span className="text-xs text-slate-400">
                            Showing {offset + 1}-{Math.min(offset + limit, results.totalDocuments)} of {results.totalDocuments}
                        </span>
                        <div className="flex gap-2">
                            <button
                                onClick={() => fetchDocs(Math.max(0, offset - limit))}
                                disabled={offset === 0 || loading}
                                className="px-3 py-1.5 rounded-lg bg-slate-700/50 text-slate-300 text-sm disabled:opacity-50 hover:bg-slate-700"
                            >Previous</button>
                            <button
                                onClick={() => fetchDocs(offset + limit)}
                                disabled={!results.hasMore || loading}
                                className="px-3 py-1.5 rounded-lg bg-slate-700/50 text-slate-300 text-sm disabled:opacity-50 hover:bg-slate-700"
                            >Next</button>
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}
