import re
from pydantic import BaseModel

class Diagnostic(BaseModel):
    severity: str
    message: str
    file: str | None = None
    line: int | None = None
    column: int | None = None
    source: str = "tectonic"

def parse_diagnostics(stderr: str, log_content: str) -> list[Diagnostic]:
    diagnostics = []
    seen = set()
    
    def add_diag(diag: Diagnostic):
        clean_msg = diag.message.strip().rstrip('.')
        diag.message = clean_msg
        key = (diag.severity, diag.line, clean_msg.lower())
        if key not in seen:
            seen.add(key)
            diagnostics.append(diag)
    
    # 1. Parse stderr for Tectonic errors (supports Windows drive letters e.g. C:\...)
    stderr_pattern = re.compile(r"error:\s+((?:[a-zA-Z]:)?[^:]+):(\d+)(?::(\d+))?:\s+(.+)")
    stderr_plain_pattern = re.compile(r"^\s*error:\s+(.+)")
    for line in stderr.splitlines():
        if match := stderr_pattern.search(line):
            add_diag(Diagnostic(
                severity="error",
                file=match.group(1).strip(),
                line=int(match.group(2)),
                column=int(match.group(3)) if match.group(3) else None,
                message=match.group(4).strip()
            ))
        elif match := stderr_plain_pattern.match(line):
            add_diag(Diagnostic(
                severity="error",
                message=match.group(1).strip()
            ))

    # 2. Parse standard LaTeX / TeX log
    lines = log_content.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        
        if line.startswith("! "):
            msg = line[2:].strip()
            if msg.startswith("LaTeX Error:"):
                msg = msg[12:].strip()
            line_no = None
            j = i + 1
            while j < min(i + 8, len(lines)):
                if match := re.match(r"^l\.(\d+)", lines[j]):
                    line_no = int(match.group(1))
                    break
                j += 1
            add_diag(Diagnostic(
                severity="error",
                message=msg,
                line=line_no
            ))
            if line_no is not None:
                i = j
            
        elif line.startswith("LaTeX Warning:") or (line.startswith("Package") and "Warning:" in line):
            msg = line[14:].strip() if line.startswith("LaTeX Warning:") else line.strip()
            # Join wrapped continuation lines (TeX wraps at ~79 chars, often
            # indenting or prefixing with "(pkg)").
            j = i + 1
            while j < min(i + 5, len(lines)):
                cont = lines[j]
                if not cont.strip():
                    break
                if cont.startswith(("! ", "LaTeX Warning:", "Package ", "Overfull", "Underfull")):
                    break
                if cont[0].isspace() or cont.startswith("("):
                    msg = f"{msg} {cont.strip()}"
                    j += 1
                else:
                    break
            i = j - 1
            line_no = None
            if match := re.search(r"on input line (\d+)", msg):
                line_no = int(match.group(1))
            add_diag(Diagnostic(
                severity="warning",
                message=msg,
                line=line_no
            ))
            
        elif line.startswith("Overfull") or line.startswith("Underfull"):
            line_no = None
            if match := re.search(r"(?:at lines? |lines )(\d+)(?:--\d+)?", line):
                line_no = int(match.group(1))
            add_diag(Diagnostic(
                severity="warning",
                message=line.strip(),
                line=line_no
            ))
            
        i += 1
        
    return diagnostics
