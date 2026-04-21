#!/usr/bin/env python3
"""
Standalone Gemini LLM call helper for debugging/analyzing payloads.

This script mirrors the extension's request structure:
- system_instruction
- user text prompt
- inline_data image (base64)
- generationConfig.thinkingConfig
"""

from __future__ import annotations

import argparse
import base64
import json
import mimetypes
import pathlib
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Tuple


PROMPT_CONFIG_SCHEMA = "ai-grader.prompt-config"
PROMPT_CONFIG_VERSION = 1
DEFAULT_MODEL = "gemini-2.5-flash-lite"
DEFAULT_GENERATION_CONFIG: Dict[str, Any] = {
    "thinkingConfig": {"includeThoughts": False, "thinkingBudget": 0},
    "temperature": 0.0,
    "maxOutputTokens": 1024,
}
DEFAULT_PROMPT = "\n".join(
    [
        "Task: Grade Question 5 Python code from one image submission.",
        "Focus ONLY on Part B: longest_pulse(signal, threshold, min_length) [6 marks].",
        "A pulse is a contiguous run of '1' values in the mask.",
        "",
        "Rubric Part B (6): high/low detection(1), full traversal(1), init current/longest(1), update current increment/reset(1), track longest correctly including end cases(1), apply min_length correctly returning 0 when no qualifying pulse(1).",
        "Allow partial marks where intent is correct but implementation has mistakes.",
        "",
        "Output format only:",
        "Score: <score>/6",
        "Deductions:",
        "- <criterion>: <short reason>",
        "If no deduction, write 'Deductions: None'.",
        "Be concise and direct; no filler.",
    ]
)
DEFAULT_SYSTEM_INSTRUCTION_PARTS = [
    "You are a specialized Computer Science Teaching Assistant grading Python code.",
    "Grade ONLY Part B of Question 5 (longest_pulse).",
    "Ignore Part A completely; do not score it and do not mention it.",
    "Use ONLY the latest image in the current request.",
    "Ignore all previous messages, images, submissions, and prior grading context.",
    "Do not hallucinate unseen code. Grade only what is visible in the image.",
    "Follow the rubric exactly and award partial marks when justified.",
    "Your final answer must be short, direct, and strictly formatted as requested.",
]


def build_payload(
    mime_type: str,
    image_b64: str,
    user_prompt: str,
    system_instruction: str,
    generation_config: Dict[str, Any],
) -> Dict[str, Any]:
    return {
        "system_instruction": {"parts": [{"text": system_instruction}]},
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"text": user_prompt},
                    {"inline_data": {"mime_type": mime_type, "data": image_b64}},
                ],
            }
        ],
        "generationConfig": generation_config,
    }


def parse_gemini_response(resp: Dict[str, Any]) -> Tuple[List[str], str]:
    thoughts: List[str] = []
    finals: List[str] = []

    candidates = resp.get("candidates", [])
    if not isinstance(candidates, list):
        return thoughts, ""

    for candidate in candidates:
        parts = ((candidate or {}).get("content") or {}).get("parts", [])
        if not isinstance(parts, list):
            continue
        for part in parts:
            if not isinstance(part, dict):
                continue
            has_thought = bool(part.get("thought") is True)
            summary = part.get("thoughtSummary")
            if isinstance(summary, str) and summary.strip():
                thoughts.append(summary.strip())
                has_thought = True
            elif isinstance(summary, list):
                for s in summary:
                    if isinstance(s, str) and s.strip():
                        thoughts.append(s.strip())
                        has_thought = True

            text = part.get("text")
            if isinstance(text, str) and text.strip():
                if has_thought:
                    thoughts.append(text.strip())
                else:
                    finals.append(text.strip())

    return thoughts, "\n".join(finals).strip()


def read_image_as_base64(path: str) -> Tuple[str, str]:
    p = pathlib.Path(path)
    if not p.exists():
        raise FileNotFoundError(f"Image file not found: {path}")
    raw = p.read_bytes()
    image_b64 = base64.b64encode(raw).decode("ascii")
    mime_type, _ = mimetypes.guess_type(str(p))
    if not mime_type:
        mime_type = "image/png"
    return mime_type, image_b64


def post_json(url: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url=url,
        method="POST",
        data=body,
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            text = resp.read().decode("utf-8", errors="replace")
            return json.loads(text) if text else {}
    except urllib.error.HTTPError as err:
        err_text = err.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {err.code}: {err_text}") from err
    except urllib.error.URLError as err:
        raise RuntimeError(f"Network error: {err}") from err


def load_prompt_config(path: str) -> Dict[str, Any]:
    p = pathlib.Path(path)
    if not p.exists():
        raise FileNotFoundError(f"Config file not found: {path}")
    raw = json.loads(p.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise ValueError("Config root must be a JSON object.")
    if raw.get("schema") != PROMPT_CONFIG_SCHEMA:
        raise ValueError(f"Unsupported schema: {raw.get('schema')}")
    version = raw.get("version")
    if not isinstance(version, int) or version > PROMPT_CONFIG_VERSION:
        raise ValueError(f"Unsupported config version: {version}")
    return raw


def extract_prompt_from_config(config: Dict[str, Any]) -> str:
    prompt = config.get("prompt")
    if isinstance(prompt, str) and prompt.strip():
        return prompt.strip()

    parts = config.get("promptParts")
    if isinstance(parts, list) and parts:
        joined = "\n".join(
            p.strip() for p in parts if isinstance(p, str) and p.strip()
        )
        if joined:
            return joined

    return ""


def normalize_generation_config(raw: Any) -> Dict[str, Any]:
    merged = json.loads(json.dumps(DEFAULT_GENERATION_CONFIG))
    if not isinstance(raw, dict):
        return merged

    if isinstance(raw.get("temperature"), (float, int)):
        merged["temperature"] = float(raw["temperature"])
    if isinstance(raw.get("maxOutputTokens"), int):
        merged["maxOutputTokens"] = int(raw["maxOutputTokens"])

    thinking = raw.get("thinkingConfig")
    if isinstance(thinking, dict):
        if isinstance(thinking.get("includeThoughts"), bool):
            merged["thinkingConfig"]["includeThoughts"] = thinking["includeThoughts"]
        if isinstance(thinking.get("thinkingBudget"), int):
            merged["thinkingConfig"]["thinkingBudget"] = thinking["thinkingBudget"]

    return merged


def main() -> int:
    parser = argparse.ArgumentParser(description="Standalone Gemini LLM call helper.")
    parser.add_argument("--api-key", required=True, help="Gemini API key")
    parser.add_argument("--image-path", required=True, help="Path to image file")
    parser.add_argument("--config", help="Path to exported prompt config JSON")
    parser.add_argument("--model", help="Gemini model id")
    parser.add_argument("--system-instruction", help="Full system instruction text")
    parser.add_argument("--prompt", help="Full user prompt text (overrides config)")
    parser.add_argument("--temperature", type=float)
    parser.add_argument("--max-output-tokens", type=int)
    parser.add_argument("--thinking-budget", type=int)
    parser.add_argument("--include-thoughts", choices=["true", "false"])
    parser.add_argument(
        "--print-payload",
        action="store_true",
        help="Print JSON payload before sending",
    )
    args = parser.parse_args()

    mime_type, image_b64 = read_image_as_base64(args.image_path)
    config_data = load_prompt_config(args.config) if args.config else {}

    if args.prompt:
        user_prompt = args.prompt.strip()
    else:
        config_prompt = extract_prompt_from_config(config_data)
        user_prompt = config_prompt if config_prompt else DEFAULT_PROMPT

    model = args.model or config_data.get("model") or DEFAULT_MODEL
    system_instruction = (
        args.system_instruction
        or config_data.get("systemInstruction")
        or " ".join(DEFAULT_SYSTEM_INSTRUCTION_PARTS)
    )
    generation_config = normalize_generation_config(config_data.get("generationConfig"))
    if args.temperature is not None:
        generation_config["temperature"] = args.temperature
    if args.max_output_tokens is not None:
        generation_config["maxOutputTokens"] = args.max_output_tokens
    if args.thinking_budget is not None:
        generation_config["thinkingConfig"]["thinkingBudget"] = args.thinking_budget
    if args.include_thoughts is not None:
        generation_config["thinkingConfig"]["includeThoughts"] = (
            args.include_thoughts == "true"
        )

    endpoint = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        + urllib.parse.quote(model, safe="")
        + ":generateContent?key="
        + urllib.parse.quote(args.api_key, safe="")
    )
    payload = build_payload(
        mime_type=mime_type,
        image_b64=image_b64,
        user_prompt=user_prompt,
        system_instruction=system_instruction.strip(),
        generation_config=generation_config,
    )

    if args.print_payload:
        print(json.dumps(payload, indent=2))

    response = post_json(endpoint, payload)
    thoughts, final_text = parse_gemini_response(response)

    print("\n=== Thinking Process ===")
    if thoughts:
        for idx, thought in enumerate(thoughts, start=1):
            print(f"{idx}. {thought}")
    else:
        print("No thought trace returned.")

    print("\n=== Final Output ===")
    print(final_text or "No final grading text returned.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:  # pylint: disable=broad-except
        print(f"Error: {exc}", file=sys.stderr)
        raise SystemExit(1)
