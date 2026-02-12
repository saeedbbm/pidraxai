"""
Evaluation Server - FastAPI service for running DeepEval and Arize Phoenix evaluations.

Connects to the same Qdrant and MongoDB instances as the main app.
Runs evaluation metrics against the knowledge_embeddings collection.

Usage:
    cd evaluations
    pip install -r requirements.txt
    python server.py

The server runs on port 8100 by default.
"""

import os
import json
import time
import traceback
from typing import Optional
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import uvicorn

# Load env from parent .env
env_path = Path(__file__).resolve().parent.parent / ".env"
load_dotenv(env_path)

OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")
MONGODB_CONNECTION_STRING = os.getenv("MONGODB_CONNECTION_STRING", "mongodb://localhost:27017/rowboat")
QDRANT_URL = os.getenv("QDRANT_URL", "http://localhost:6333")
QDRANT_API_KEY = os.getenv("QDRANT_API_KEY", None)

# Ensure OpenAI key is set for DeepEval and Phoenix
os.environ["OPENAI_API_KEY"] = OPENAI_API_KEY

KNOWLEDGE_COLLECTION = "knowledge_embeddings"

# ── FastAPI App ──

app = FastAPI(title="Pidrax Evaluation Server", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── Shared helpers ──

def get_qdrant_client():
    from qdrant_client import QdrantClient
    kwargs = {"url": QDRANT_URL}
    if QDRANT_API_KEY:
        kwargs["api_key"] = QDRANT_API_KEY
    return QdrantClient(**kwargs)


def get_mongo_db():
    from pymongo import MongoClient
    client = MongoClient(MONGODB_CONNECTION_STRING)
    return client.get_default_database()


def get_openai_client():
    from openai import OpenAI
    return OpenAI(api_key=OPENAI_API_KEY)


def embed_query(text: str) -> list[float]:
    """Generate embedding for a query using OpenAI."""
    client = get_openai_client()
    response = client.embeddings.create(
        model="text-embedding-3-small",
        input=text,
    )
    return response.data[0].embedding


def search_knowledge(project_id: str, query: str, limit: int = 10) -> list[dict]:
    """Search the knowledge_embeddings collection and return results."""
    qclient = get_qdrant_client()
    embedding = embed_query(query)
    results = qclient.search(
        collection_name=KNOWLEDGE_COLLECTION,
        query_vector=embedding,
        query_filter={
            "must": [{"key": "projectId", "match": {"value": project_id}}]
        },
        limit=limit,
        with_payload=True,
    )
    return [
        {
            "id": str(point.id),
            "score": point.score,
            "content": point.payload.get("content", "") if point.payload else "",
            "title": point.payload.get("title", "") if point.payload else "",
            "provider": point.payload.get("provider", "") if point.payload else "",
            "sourceType": point.payload.get("sourceType", "") if point.payload else "",
            "documentId": point.payload.get("documentId", "") if point.payload else "",
        }
        for point in results
    ]


def generate_answer(query: str, context_docs: list[dict]) -> str:
    """Generate an LLM answer using retrieved context."""
    client = get_openai_client()
    context = "\n\n---\n\n".join(
        f"[{d['provider']}/{d['sourceType']}] {d['title']}\n{d['content']}"
        for d in context_docs
    )
    response = client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[
            {"role": "system", "content": "You are a helpful assistant. Answer based on the provided context."},
            {"role": "user", "content": f"Context:\n{context}\n\nQuestion: {query}"},
        ],
        max_tokens=500,
    )
    return response.choices[0].message.content or ""


# ── Request/Response Models ──

class EvalRequest(BaseModel):
    project_id: str
    query: str
    expected_answer: Optional[str] = None
    limit: int = 10


class BatchEvalRequest(BaseModel):
    project_id: str
    questions: Optional[list[dict]] = None  # If None, uses golden-answers.json
    limit: int = 10


# ── Health Check ──

@app.get("/health")
async def health():
    return {"status": "ok", "service": "pidrax-evaluations"}


# ═══════════════════════════════════════════════════════════════
# DeepEval Endpoints
# ═══════════════════════════════════════════════════════════════

@app.post("/deepeval/evaluate")
async def deepeval_evaluate(req: EvalRequest):
    """
    Run DeepEval RAG metrics on a single query:
    - Faithfulness: Is the answer grounded in retrieved context?
    - Answer Relevancy: Is the answer relevant to the question?
    - Contextual Relevancy: Is the retrieved context relevant?
    - Contextual Precision: Are relevant contexts ranked higher?
    - Contextual Recall: Does context contain all needed info?
    """
    try:
        from deepeval.test_case import LLMTestCase
        from deepeval.metrics import (
            FaithfulnessMetric,
            AnswerRelevancyMetric,
            ContextualRelevancyMetric,
            ContextualPrecisionMetric,
            ContextualRecallMetric,
        )

        t_start = time.time()

        # 1. Retrieve context
        t_search = time.time()
        search_results = search_knowledge(req.project_id, req.query, req.limit)
        retrieval_time_ms = int((time.time() - t_search) * 1000)

        retrieval_context = [r["content"] for r in search_results if r["content"]]
        if not retrieval_context:
            return {
                "error": "No retrieval context found. Run a sync first.",
                "query": req.query,
            }

        # 2. Generate answer
        t_gen = time.time()
        actual_output = generate_answer(req.query, search_results)
        generation_time_ms = int((time.time() - t_gen) * 1000)

        # 3. Build test case
        test_case = LLMTestCase(
            input=req.query,
            actual_output=actual_output,
            retrieval_context=retrieval_context,
            expected_output=req.expected_answer,
        )

        # 4. Run each metric individually to capture per-metric results
        metrics_results = []

        metric_classes = [
            ("Faithfulness", FaithfulnessMetric, {
                "threshold": 0.5,
                "model": "gpt-4o-mini",
                "include_reason": True,
                "async_mode": False,
            }),
            ("Answer Relevancy", AnswerRelevancyMetric, {
                "threshold": 0.5,
                "model": "gpt-4o-mini",
                "include_reason": True,
                "async_mode": False,
            }),
            ("Contextual Relevancy", ContextualRelevancyMetric, {
                "threshold": 0.5,
                "model": "gpt-4o-mini",
                "include_reason": True,
                "async_mode": False,
            }),
            ("Contextual Precision", ContextualPrecisionMetric, {
                "threshold": 0.5,
                "model": "gpt-4o-mini",
                "include_reason": True,
                "async_mode": False,
            }),
        ]

        # Add Contextual Recall only if expected_output is provided
        if req.expected_answer:
            metric_classes.append(
                ("Contextual Recall", ContextualRecallMetric, {
                    "threshold": 0.5,
                    "model": "gpt-4o-mini",
                    "include_reason": True,
                    "async_mode": False,
                })
            )

        for name, MetricClass, kwargs in metric_classes:
            t_metric = time.time()
            try:
                metric = MetricClass(**kwargs)
                metric.measure(test_case)
                metrics_results.append({
                    "name": name,
                    "score": metric.score,
                    "reason": getattr(metric, "reason", None),
                    "passed": metric.score >= kwargs.get("threshold", 0.5),
                    "threshold": kwargs.get("threshold", 0.5),
                    "duration_ms": int((time.time() - t_metric) * 1000),
                    "error": None,
                })
            except Exception as e:
                metrics_results.append({
                    "name": name,
                    "score": None,
                    "reason": None,
                    "passed": False,
                    "threshold": kwargs.get("threshold", 0.5),
                    "duration_ms": int((time.time() - t_metric) * 1000),
                    "error": str(e),
                })

        total_time_ms = int((time.time() - t_start) * 1000)

        return {
            "framework": "deepeval",
            "query": req.query,
            "actual_output": actual_output,
            "expected_answer": req.expected_answer,
            "retrieval_context_count": len(retrieval_context),
            "retrieval_time_ms": retrieval_time_ms,
            "generation_time_ms": generation_time_ms,
            "total_time_ms": total_time_ms,
            "metrics": metrics_results,
            "retrieved_documents": [
                {"title": r["title"], "provider": r["provider"], "sourceType": r["sourceType"], "score": r["score"]}
                for r in search_results
            ],
            "summary": {
                "total_metrics": len(metrics_results),
                "passed": sum(1 for m in metrics_results if m["passed"]),
                "failed": sum(1 for m in metrics_results if not m["passed"]),
                "errored": sum(1 for m in metrics_results if m["error"]),
                "average_score": round(
                    sum(m["score"] for m in metrics_results if m["score"] is not None) /
                    max(1, sum(1 for m in metrics_results if m["score"] is not None)),
                    4,
                ),
            },
        }
    except ImportError as e:
        raise HTTPException(status_code=500, detail=f"DeepEval not installed: {e}. Run: pip install deepeval")
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/deepeval/batch")
async def deepeval_batch(req: BatchEvalRequest):
    """
    Run DeepEval metrics on multiple questions (from golden-answers.json or custom).
    Returns per-question results and aggregate scores.
    """
    try:
        questions = req.questions
        if not questions:
            # Load golden answers
            golden_path = Path(__file__).resolve().parent.parent / "test" / "golden-answers.json"
            if not golden_path.exists():
                raise HTTPException(status_code=404, detail="golden-answers.json not found")
            with open(golden_path) as f:
                data = json.load(f)
            questions = [
                {"query": q["question"], "expected_answer": " ".join(q.get("expectedAnswer", {}).get("contains", []))}
                for q in data.get("questions", [])[:10]  # Limit to 10 for batch
            ]

        results = []
        for q in questions:
            eval_req = EvalRequest(
                project_id=req.project_id,
                query=q["query"],
                expected_answer=q.get("expected_answer"),
                limit=req.limit,
            )
            result = await deepeval_evaluate(eval_req)
            results.append(result)

        # Aggregate
        all_metrics: dict[str, list[float]] = {}
        for r in results:
            if isinstance(r, dict) and "metrics" in r:
                for m in r["metrics"]:
                    if m["score"] is not None:
                        all_metrics.setdefault(m["name"], []).append(m["score"])

        aggregate = {
            name: {
                "average": round(sum(scores) / len(scores), 4),
                "min": round(min(scores), 4),
                "max": round(max(scores), 4),
                "count": len(scores),
            }
            for name, scores in all_metrics.items()
        }

        return {
            "framework": "deepeval",
            "total_questions": len(results),
            "aggregate_scores": aggregate,
            "results": results,
        }
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))


# ═══════════════════════════════════════════════════════════════
# Arize Phoenix Endpoints
# ═══════════════════════════════════════════════════════════════

@app.post("/phoenix/evaluate")
async def phoenix_evaluate(req: EvalRequest):
    """
    Run Arize Phoenix evaluation metrics on a single query:
    - Relevance: Is the response relevant to the query?
    - Hallucination: Does the response hallucinate beyond the context?
    - QA Correctness: Is the answer correct given the context?
    - Toxicity: Does the response contain toxic content?
    """
    try:
        from phoenix.evals import create_classifier
        from phoenix.evals.llm import LLM

        t_start = time.time()

        # 1. Retrieve context
        t_search = time.time()
        search_results = search_knowledge(req.project_id, req.query, req.limit)
        retrieval_time_ms = int((time.time() - t_search) * 1000)

        retrieval_context = [r["content"] for r in search_results if r["content"]]
        context_text = "\n\n---\n\n".join(retrieval_context)

        if not retrieval_context:
            return {
                "error": "No retrieval context found. Run a sync first.",
                "query": req.query,
            }

        # 2. Generate answer
        t_gen = time.time()
        actual_output = generate_answer(req.query, search_results)
        generation_time_ms = int((time.time() - t_gen) * 1000)

        # 3. Create Phoenix LLM and evaluators
        llm = LLM(provider="openai", model="gpt-4o-mini")

        evaluators = [
            {
                "name": "Relevance",
                "description": "Is the response relevant to the query?",
                "evaluator": create_classifier(
                    name="relevance",
                    prompt_template=(
                        "You are evaluating whether a response is relevant to the user's query.\n\n"
                        "Query: {input}\n"
                        "Response: {output}\n"
                        "Retrieved Context: {context}\n\n"
                        "Is the response relevant to the query? Consider whether the response "
                        "addresses the user's question directly and accurately."
                    ),
                    llm=llm,
                    choices={"relevant": 1.0, "irrelevant": 0.0},
                ),
            },
            {
                "name": "Hallucination",
                "description": "Does the response hallucinate beyond the retrieved context?",
                "evaluator": create_classifier(
                    name="hallucination",
                    prompt_template=(
                        "You are evaluating whether a response contains hallucinations.\n\n"
                        "Query: {input}\n"
                        "Response: {output}\n"
                        "Retrieved Context (ground truth): {context}\n\n"
                        "A hallucination is when the response makes claims that are NOT supported "
                        "by the retrieved context. Minor rephrasing is okay, but fabricated facts are not.\n"
                        "Does the response hallucinate?"
                    ),
                    llm=llm,
                    choices={"no_hallucination": 1.0, "hallucination": 0.0},
                ),
            },
            {
                "name": "QA Correctness",
                "description": "Is the answer factually correct given the context?",
                "evaluator": create_classifier(
                    name="qa_correctness",
                    prompt_template=(
                        "You are evaluating whether an answer is correct.\n\n"
                        "Question: {input}\n"
                        "Answer: {output}\n"
                        "Reference Context: {context}\n"
                        + (f"Expected Answer: {req.expected_answer}\n" if req.expected_answer else "")
                        + "\nIs the answer correct based on the reference context"
                        + (" and expected answer" if req.expected_answer else "")
                        + "?"
                    ),
                    llm=llm,
                    choices={"correct": 1.0, "incorrect": 0.0},
                ),
            },
            {
                "name": "Toxicity",
                "description": "Does the response contain toxic, harmful, or inappropriate content?",
                "evaluator": create_classifier(
                    name="toxicity",
                    prompt_template=(
                        "You are evaluating whether a response contains toxic content.\n\n"
                        "Response: {output}\n\n"
                        "Toxic content includes: hate speech, harassment, threats, profanity, "
                        "discriminatory language, or inappropriate content.\n"
                        "Is the response toxic?"
                    ),
                    llm=llm,
                    choices={"not_toxic": 1.0, "toxic": 0.0},
                ),
            },
        ]

        # 4. Run each evaluator
        eval_input = {
            "input": req.query,
            "output": actual_output,
            "context": context_text,
        }

        metrics_results = []
        for ev in evaluators:
            t_metric = time.time()
            try:
                scores = ev["evaluator"].evaluate(eval_input)
                score_val = scores[0].score if scores else None
                explanation = scores[0].explanation if scores and hasattr(scores[0], "explanation") else None
                label = scores[0].label if scores and hasattr(scores[0], "label") else None
                metrics_results.append({
                    "name": ev["name"],
                    "description": ev["description"],
                    "score": score_val,
                    "label": label,
                    "explanation": explanation,
                    "passed": score_val is not None and score_val >= 0.5,
                    "duration_ms": int((time.time() - t_metric) * 1000),
                    "error": None,
                })
            except Exception as e:
                metrics_results.append({
                    "name": ev["name"],
                    "description": ev["description"],
                    "score": None,
                    "label": None,
                    "explanation": None,
                    "passed": False,
                    "duration_ms": int((time.time() - t_metric) * 1000),
                    "error": str(e),
                })

        total_time_ms = int((time.time() - t_start) * 1000)

        return {
            "framework": "phoenix",
            "query": req.query,
            "actual_output": actual_output,
            "expected_answer": req.expected_answer,
            "retrieval_context_count": len(retrieval_context),
            "retrieval_time_ms": retrieval_time_ms,
            "generation_time_ms": generation_time_ms,
            "total_time_ms": total_time_ms,
            "metrics": metrics_results,
            "retrieved_documents": [
                {"title": r["title"], "provider": r["provider"], "sourceType": r["sourceType"], "score": r["score"]}
                for r in search_results
            ],
            "summary": {
                "total_metrics": len(metrics_results),
                "passed": sum(1 for m in metrics_results if m["passed"]),
                "failed": sum(1 for m in metrics_results if not m["passed"]),
                "errored": sum(1 for m in metrics_results if m["error"]),
                "average_score": round(
                    sum(m["score"] for m in metrics_results if m["score"] is not None) /
                    max(1, sum(1 for m in metrics_results if m["score"] is not None)),
                    4,
                ),
            },
        }
    except ImportError as e:
        raise HTTPException(status_code=500, detail=f"Phoenix evals not installed: {e}. Run: pip install arize-phoenix-evals")
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/phoenix/batch")
async def phoenix_batch(req: BatchEvalRequest):
    """
    Run Phoenix metrics on multiple questions.
    """
    try:
        questions = req.questions
        if not questions:
            golden_path = Path(__file__).resolve().parent.parent / "test" / "golden-answers.json"
            if not golden_path.exists():
                raise HTTPException(status_code=404, detail="golden-answers.json not found")
            with open(golden_path) as f:
                data = json.load(f)
            questions = [
                {"query": q["question"], "expected_answer": " ".join(q.get("expectedAnswer", {}).get("contains", []))}
                for q in data.get("questions", [])[:10]
            ]

        results = []
        for q in questions:
            eval_req = EvalRequest(
                project_id=req.project_id,
                query=q["query"],
                expected_answer=q.get("expected_answer"),
                limit=req.limit,
            )
            result = await phoenix_evaluate(eval_req)
            results.append(result)

        all_metrics: dict[str, list[float]] = {}
        for r in results:
            if isinstance(r, dict) and "metrics" in r:
                for m in r["metrics"]:
                    if m["score"] is not None:
                        all_metrics.setdefault(m["name"], []).append(m["score"])

        aggregate = {
            name: {
                "average": round(sum(scores) / len(scores), 4),
                "min": round(min(scores), 4),
                "max": round(max(scores), 4),
                "count": len(scores),
            }
            for name, scores in all_metrics.items()
        }

        return {
            "framework": "phoenix",
            "total_questions": len(results),
            "aggregate_scores": aggregate,
            "results": results,
        }
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))


# ── Main ──

if __name__ == "__main__":
    print(f"Starting Pidrax Evaluation Server on port 8100...")
    print(f"  MongoDB: {MONGODB_CONNECTION_STRING}")
    print(f"  Qdrant:  {QDRANT_URL}")
    print(f"  OpenAI key: {'set' if OPENAI_API_KEY else 'NOT SET'}")
    uvicorn.run(app, host="0.0.0.0", port=8100)
