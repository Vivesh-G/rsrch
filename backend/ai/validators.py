import re

_ENV_TOKEN_RE = re.compile(r'\\(begin|end)\{([^}]+)\}')
# Verbatim blocks can contain arbitrary unbalanced braces / TeX syntax.
_VERBATIM_ENV_RE = re.compile(r'\\begin\{verbatim\*?\}.*?\\end\{verbatim\*?\}', re.DOTALL)
_VERB_CMD_RE = re.compile(r'\\verb\*?(?P<delim>[^\s\n]).*?(?P=delim)')
# LaTeX comments start at a `%` preceded by an even number of backslashes
# (0, 2, 4, ...), preserving escaped `\%` while stripping `\\% comment`.
_COMMENT_RE = re.compile(r'(?<!\\)((?:\\\\)*)%[^\n]*')


def has_balanced_environments(latex_code: str) -> bool:
    """Check whether LaTeX environments (``\\begin{...}`` / ``\\end{...}``) and
    curly braces ``{ }`` are balanced.

    Verbatim blocks (``verbatim`` / ``\\verb``) and LaTeX comments (``% ...``
    preceded by an even number of backslashes) are stripped before checking,
    and escaped braces (``\\{`` / ``\\}``) are ignored while accounting for
    escaped backslashes (``\\\\}``).
    """
    text = latex_code or ""
    text = _VERBATIM_ENV_RE.sub("", text)
    text = _VERB_CMD_RE.sub("", text)
    uncommented = _COMMENT_RE.sub(r"\1", text)

    # --- Environments (comments & verbatim ignored) ---
    stack: list[str] = []

    for match in _ENV_TOKEN_RE.finditer(uncommented):
        kind, env_name = match.group(1), match.group(2)
        if kind == "begin":
            stack.append(env_name)
        else:
            if not stack or stack.pop() != env_name:
                return False  # Unmatched or mismatched \end

    if stack:
        return False  # Unmatched \begin

    # --- Braces (count unescaped '{' and '}', handling even/odd backslashes) ---
    brace_count = 0
    backslashes = 0
    for char in uncommented:
        if char == '\\':
            backslashes += 1
            continue
        escaped = (backslashes % 2) == 1
        backslashes = 0
        if not escaped:
            if char == '{':
                brace_count += 1
            elif char == '}':
                brace_count -= 1
                if brace_count < 0:
                    return False

    return brace_count == 0