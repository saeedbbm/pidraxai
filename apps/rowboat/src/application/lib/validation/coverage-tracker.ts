import { IKnowledgeDocumentsRepository } from "@/src/application/repositories/knowledge-documents.repository.interface";
import { IKnowledgeEntitiesRepository } from "@/src/application/repositories/knowledge-entities.repository.interface";

export interface SourceConsulted {
    provider: string;
    sourceId: string;
    sourceType: string;
    title: string;
    relevanceScore: number;
}

export interface EntityFound {
    entityId: string;
    entityType: string;
    entityName: string;
    matchedFields: string[];
    confidence: number;
}

export interface QueryCoverage {
    queryId: string;
    question: string;
    sourcesConsulted: SourceConsulted[];
    entitiesFound: EntityFound[];
    expectedSources: string[];
    missedSources: string[];
    expectedEntities: string[];
    missedEntities: string[];
    sourceCoverage: number;
    entityCoverage: number;
    overallCoverage: number;
}

export interface CoverageReport {
    timestamp: string;
    totalQueries: number;
    averageSourceCoverage: number;
    averageEntityCoverage: number;
    averageOverallCoverage: number;
    queries: QueryCoverage[];
    summary: {
        fullyCorrect: number;
        partiallyCorrect: number;
        incorrect: number;
    };
}

export interface GoldenAnswer {
    id: string;
    question: string;
    expectedEntities: string[];
    expectedSources: string[];
    expectedAnswer: {
        contains?: string[];
        notContains?: string[];
        matchAlias?: boolean;
    };
}

export class CoverageTracker {
    private knowledgeDocumentsRepository: IKnowledgeDocumentsRepository;
    private knowledgeEntitiesRepository: IKnowledgeEntitiesRepository;
    private currentQuery: {
        queryId: string;
        question: string;
        sourcesConsulted: SourceConsulted[];
        entitiesFound: EntityFound[];
    } | null = null;

    constructor(
        knowledgeDocumentsRepository: IKnowledgeDocumentsRepository,
        knowledgeEntitiesRepository: IKnowledgeEntitiesRepository
    ) {
        this.knowledgeDocumentsRepository = knowledgeDocumentsRepository;
        this.knowledgeEntitiesRepository = knowledgeEntitiesRepository;
    }

    /**
     * Start tracking a new query
     */
    startQuery(queryId: string, question: string): void {
        this.currentQuery = {
            queryId,
            question,
            sourcesConsulted: [],
            entitiesFound: [],
        };
    }

    /**
     * Record a source that was consulted for the current query
     */
    addSourceConsulted(
        provider: string,
        sourceId: string,
        sourceType: string,
        title: string,
        relevanceScore: number
    ): void {
        if (!this.currentQuery) {
            throw new Error('No active query. Call startQuery() first.');
        }

        this.currentQuery.sourcesConsulted.push({
            provider,
            sourceId,
            sourceType,
            title,
            relevanceScore,
        });
    }

    /**
     * Record an entity that was found/used for the current query
     */
    addEntityFound(
        entityId: string,
        entityType: string,
        entityName: string,
        matchedFields: string[],
        confidence: number
    ): void {
        if (!this.currentQuery) {
            throw new Error('No active query. Call startQuery() first.');
        }

        this.currentQuery.entitiesFound.push({
            entityId,
            entityType,
            entityName,
            matchedFields,
            confidence,
        });
    }

    /**
     * Calculate coverage for the current query against expected values
     */
    calculateCoverage(
        expectedSources: string[],
        expectedEntities: string[]
    ): QueryCoverage {
        if (!this.currentQuery) {
            throw new Error('No active query. Call startQuery() first.');
        }

        const { queryId, question, sourcesConsulted, entitiesFound } = this.currentQuery;

        // Calculate source coverage
        const foundSourceIds = new Set(
            sourcesConsulted.map(s => `${s.provider}:${s.sourceId}`)
        );
        const missedSources = expectedSources.filter(s => !foundSourceIds.has(s));
        const sourceCoverage = expectedSources.length > 0
            ? (expectedSources.length - missedSources.length) / expectedSources.length
            : 1;

        // Calculate entity coverage
        const foundEntityIds = new Set(entitiesFound.map(e => e.entityId));
        const foundEntityTypes = entitiesFound.map(e => `${e.entityType}:${e.entityId.split('-').slice(1).join('-')}`);
        const missedEntities = expectedEntities.filter(e => {
            // Check both ID and type:id format
            return !foundEntityIds.has(e) && !foundEntityTypes.includes(e);
        });
        const entityCoverage = expectedEntities.length > 0
            ? (expectedEntities.length - missedEntities.length) / expectedEntities.length
            : 1;

        // Overall coverage is weighted average
        const overallCoverage = (sourceCoverage * 0.5) + (entityCoverage * 0.5);

        return {
            queryId,
            question,
            sourcesConsulted,
            entitiesFound,
            expectedSources,
            missedSources,
            expectedEntities,
            missedEntities,
            sourceCoverage,
            entityCoverage,
            overallCoverage,
        };
    }

    /**
     * End the current query and return its coverage
     */
    endQuery(
        expectedSources: string[],
        expectedEntities: string[]
    ): QueryCoverage {
        const coverage = this.calculateCoverage(expectedSources, expectedEntities);
        this.currentQuery = null;
        return coverage;
    }

    /**
     * Validate an answer against golden answer expectations
     */
    validateAnswer(
        answer: string,
        goldenAnswer: GoldenAnswer
    ): {
        isCorrect: boolean;
        containsExpected: string[];
        missingExpected: string[];
        containsUnexpected: string[];
    } {
        const lowerAnswer = answer.toLowerCase();
        
        const containsExpected: string[] = [];
        const missingExpected: string[] = [];
        
        // Check contains
        if (goldenAnswer.expectedAnswer.contains) {
            for (const term of goldenAnswer.expectedAnswer.contains) {
                if (lowerAnswer.includes(term.toLowerCase())) {
                    containsExpected.push(term);
                } else {
                    missingExpected.push(term);
                }
            }
        }

        // Check notContains
        const containsUnexpected: string[] = [];
        if (goldenAnswer.expectedAnswer.notContains) {
            for (const term of goldenAnswer.expectedAnswer.notContains) {
                if (lowerAnswer.includes(term.toLowerCase())) {
                    containsUnexpected.push(term);
                }
            }
        }

        const isCorrect = missingExpected.length === 0 && containsUnexpected.length === 0;

        return {
            isCorrect,
            containsExpected,
            missingExpected,
            containsUnexpected,
        };
    }

    /**
     * Generate a coverage report from multiple query coverages
     */
    generateReport(queryCoverages: QueryCoverage[]): CoverageReport {
        const totalQueries = queryCoverages.length;
        
        const avgSourceCoverage = queryCoverages.reduce((sum, q) => sum + q.sourceCoverage, 0) / totalQueries;
        const avgEntityCoverage = queryCoverages.reduce((sum, q) => sum + q.entityCoverage, 0) / totalQueries;
        const avgOverallCoverage = queryCoverages.reduce((sum, q) => sum + q.overallCoverage, 0) / totalQueries;

        // Categorize queries
        const fullyCorrect = queryCoverages.filter(q => q.overallCoverage >= 0.95).length;
        const partiallyCorrect = queryCoverages.filter(q => q.overallCoverage >= 0.5 && q.overallCoverage < 0.95).length;
        const incorrect = queryCoverages.filter(q => q.overallCoverage < 0.5).length;

        return {
            timestamp: new Date().toISOString(),
            totalQueries,
            averageSourceCoverage: avgSourceCoverage,
            averageEntityCoverage: avgEntityCoverage,
            averageOverallCoverage: avgOverallCoverage,
            queries: queryCoverages,
            summary: {
                fullyCorrect,
                partiallyCorrect,
                incorrect,
            },
        };
    }

    /**
     * Format a coverage report as a human-readable string
     */
    formatReport(report: CoverageReport): string {
        const lines: string[] = [
            '=== COVERAGE REPORT ===',
            `Generated: ${report.timestamp}`,
            `Total Queries: ${report.totalQueries}`,
            '',
            '--- Summary ---',
            `Source Coverage: ${(report.averageSourceCoverage * 100).toFixed(1)}%`,
            `Entity Coverage: ${(report.averageEntityCoverage * 100).toFixed(1)}%`,
            `Overall Coverage: ${(report.averageOverallCoverage * 100).toFixed(1)}%`,
            '',
            `Fully Correct: ${report.summary.fullyCorrect}`,
            `Partially Correct: ${report.summary.partiallyCorrect}`,
            `Incorrect: ${report.summary.incorrect}`,
            '',
            '--- Query Details ---',
        ];

        for (const query of report.queries) {
            lines.push('');
            lines.push(`Query: "${query.question}"`);
            lines.push(`Expected sources: ${query.expectedSources.length} | Found: ${query.sourcesConsulted.length} | Coverage: ${(query.sourceCoverage * 100).toFixed(0)}%`);
            
            for (const source of query.sourcesConsulted) {
                const isExpected = query.expectedSources.some(s => s === `${source.provider}:${source.sourceId}`);
                const prefix = isExpected ? '✓' : '?';
                lines.push(`  ${prefix} ${source.provider}:${source.sourceId} (relevance: ${source.relevanceScore.toFixed(2)})`);
            }
            
            for (const missed of query.missedSources) {
                lines.push(`  ✗ ${missed} (MISSED)`);
            }

            lines.push(`Expected entities: ${query.expectedEntities.length} | Found: ${query.entitiesFound.length} | Coverage: ${(query.entityCoverage * 100).toFixed(0)}%`);
            
            for (const entity of query.entitiesFound) {
                const isExpected = query.expectedEntities.some(e => e.includes(entity.entityId) || e.includes(entity.entityName.toLowerCase().replace(' ', '-')));
                const prefix = isExpected ? '✓' : '?';
                lines.push(`  ${prefix} ${entity.entityType}:${entity.entityName} (confidence: ${entity.confidence.toFixed(2)})`);
            }
            
            for (const missed of query.missedEntities) {
                lines.push(`  ✗ ${missed} (MISSED)`);
            }
        }

        return lines.join('\n');
    }
}
