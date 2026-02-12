# Pidrax Evaluation Server

A standalone Python FastAPI service that runs **DeepEval** and **Arize Phoenix** evaluation metrics against the knowledge base.

## Setup

```bash
cd evaluations
pip install -r requirements.txt
```

## Run

```bash
python server.py
```

The server starts on `http://localhost:8100`.

## Endpoints

### DeepEval

- `POST /deepeval/evaluate` — Run all RAG metrics on a single query
- `POST /deepeval/batch` — Run metrics on multiple questions (or golden-answers.json)

### Arize Phoenix

- `POST /phoenix/evaluate` — Run Phoenix evaluation metrics on a single query
- `POST /phoenix/batch` — Run metrics on multiple questions (or golden-answers.json)

### Request body

```json
{
  "project_id": "41bf81ea-4ea9-4442-a7fd-9a72ac72d1f7",
  "query": "Who owns the billing API?",
  "expected_answer": "Alice Chen owns the billing API",
  "limit": 10
}
```

## Metrics

### DeepEval Metrics
- **Faithfulness**: Is the answer grounded in the retrieved context?
- **Answer Relevancy**: Is the answer relevant to the question?
- **Contextual Relevancy**: Is the retrieved context relevant to the question?
- **Contextual Precision**: Are relevant contexts ranked higher?
- **Contextual Recall**: Does context contain everything needed? (requires expected_answer)

### Phoenix Metrics
- **Relevance**: Is the response relevant to the query?
- **Hallucination**: Does the response hallucinate beyond the context?
- **QA Correctness**: Is the answer factually correct?
- **Toxicity**: Does the response contain toxic content?
