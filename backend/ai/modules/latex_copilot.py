import re
import dspy
from ai.signatures import FixTectonicError, SafeLatexGenerator
from ai.validators import has_balanced_environments
from citations import sanitize_output

MAX_RETRIES = 3

_RETRY_WARNING = (
    "\n\nCRITICAL: Your previous response had unbalanced LaTeX "
    "environments or braces. You MUST ensure every \\begin is matched "
    "with an \\end and all { } are balanced."
)


def strip_code_fences(code: str) -> str:
    """Remove markdown ```latex / ``` fences and leaked DSPy delimiters."""
    cleaned = sanitize_output(code or "")
    if not cleaned:
        return ""

    fence_match = re.search(r"```(?:latex|tex)?\s*\n?(.*?)\n?```", cleaned, re.DOTALL)
    if fence_match:
        cleaned = fence_match.group(1).strip()
    else:
        for prefix in ("```latex", "```tex", "```"):
            if cleaned.startswith(prefix):
                cleaned = cleaned[len(prefix):].strip()
                break
        if cleaned.endswith("```"):
            cleaned = cleaned[:-3].strip()

    return sanitize_output(cleaned)


class SafeLatexModule(dspy.Module):
    def __init__(self):
        super().__init__()
        self.generator = dspy.ChainOfThought(SafeLatexGenerator)

    def forward(self, context: list[str], instruction: str):
        # Try up to MAX_RETRIES times if environments are unbalanced. The
        # cleaned `code` is written back onto the prediction on EVERY attempt,
        # so the retry-exhausted return never leaks ```latex fences to callers.
        result = None
        base_instruction = instruction
        current_instruction = base_instruction
        for _attempt in range(MAX_RETRIES):
            result = self.generator(context=context, instruction=current_instruction)
            code = strip_code_fences(result.latex_code)
            result.latex_code = code

            if has_balanced_environments(code):
                result.is_valid = True
                return result

            # Failed validation: retry with a single, non-stacking warning.
            current_instruction = base_instruction + _RETRY_WARNING

        # Still invalid after MAX_RETRIES: return the last attempt with fences
        # already stripped and flag is_valid=False so callers can warn cleanly.
        if result is not None:
            result.is_valid = False
        return result


class FixTectonicModule(dspy.Module):
    def __init__(self):
        super().__init__()
        self.fixer = dspy.ChainOfThought(FixTectonicError)

    def forward(self, error_log: str, latex_context: str):
        result = None
        base_log = error_log
        current_log = base_log
        for _attempt in range(MAX_RETRIES):
            result = self.fixer(error_log=current_log, latex_context=latex_context)
            code = strip_code_fences(getattr(result, "corrected_code", "") or "")
            result.corrected_code = code
            result.explanation = sanitize_output(getattr(result, "explanation", "") or "")

            if has_balanced_environments(code):
                result.is_valid = True
                return result

            current_log = base_log + _RETRY_WARNING

        if result is not None:
            result.is_valid = False
        return result