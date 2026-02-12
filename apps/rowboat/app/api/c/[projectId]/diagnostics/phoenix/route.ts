/**
 * Arize Phoenix Diagnostics Proxy
 * 
 * POST /api/c/[projectId]/diagnostics/phoenix
 *   Body: { query, expected_answer?, limit?, batch? }
 *   - If batch is true, runs Phoenix on golden-answers.json
 *   - Otherwise runs Phoenix evaluation metrics on a single query
 * 
 * Proxies to the Python evaluation server at localhost:8100
 */

import { NextRequest, NextResponse } from "next/server";

const EVAL_SERVER_URL = process.env.EVAL_SERVER_URL || "http://localhost:8100";

export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
    const { projectId } = await params;
    const body = await req.json();
    const { query, expected_answer, limit = 10, batch = false, questions } = body;

    if (!batch && !query) {
        return NextResponse.json({ error: "query is required (or set batch: true)" }, { status: 400 });
    }

    try {
        // Check if evaluation server is running
        let healthOk = false;
        try {
            const healthRes = await fetch(`${EVAL_SERVER_URL}/health`, { signal: AbortSignal.timeout(3000) });
            healthOk = healthRes.ok;
        } catch {
            // Server not reachable
        }

        if (!healthOk) {
            return NextResponse.json({
                error: "Evaluation server is not running",
                setup: {
                    message: "The Phoenix evaluation requires a Python server. Start it with:",
                    steps: [
                        "cd evaluations",
                        "pip install -r requirements.txt",
                        "python server.py",
                    ],
                    serverUrl: EVAL_SERVER_URL,
                },
            }, { status: 503 });
        }

        const endpoint = batch ? "/phoenix/batch" : "/phoenix/evaluate";
        const payload = batch
            ? { project_id: projectId, questions, limit }
            : { project_id: projectId, query, expected_answer, limit };

        const res = await fetch(`${EVAL_SERVER_URL}${endpoint}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(300000), // 5 min timeout for batch
        });

        if (!res.ok) {
            const errorData = await res.json().catch(() => ({ detail: res.statusText }));
            return NextResponse.json(
                { error: `Phoenix server error: ${errorData.detail || res.statusText}` },
                { status: res.status }
            );
        }

        const data = await res.json();
        return NextResponse.json(data);
    } catch (error) {
        console.error("[Phoenix Proxy] Error:", error);
        return NextResponse.json(
            { error: `Phoenix evaluation failed: ${error instanceof Error ? error.message : String(error)}` },
            { status: 500 }
        );
    }
}
