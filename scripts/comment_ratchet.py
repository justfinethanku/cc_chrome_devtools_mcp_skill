import argparse
import io
import json
import re
import subprocess
import tokenize
from pathlib import Path

DIRECTIVE = re.compile(
    r"^\s*(?:noqa\b|type:\s*ignore\b|fmt:\s*(?:off|on|skip)\b|"
    r"ruff:\s*noqa\b|pylint:\s*(?:disable|enable)\b|pragma:\s*no cover\b|"
    r"SPDX-License-Identifier:|Copyright\b)"
)
ENCODING = re.compile(r"^\s*coding[:=]\s*[-\w.]+")


def count_comments(source):
    count = 0
    for token in tokenize.tokenize(io.BytesIO(source).readline):
        if token.type != tokenize.COMMENT:
            continue
        comment = token.string[1:]
        row = token.start[0]
        if (row == 1 and comment.startswith("!")) or (row <= 2 and ENCODING.match(comment)):
            continue
        if not DIRECTIVE.match(comment):
            count += 1
    return count, count


def check(root, tighten=False):
    budget_path = root / ".comment-ratchet.json"
    budget = json.loads(budget_path.read_text())
    files = subprocess.check_output(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "*.py"],
        cwd=root,
    ).decode().split("\0")
    actual = {}
    violations = []
    for name in sorted(set(files) - {""}):
        path = root / name
        if not path.is_file():
            continue
        count, lines = count_comments(path.read_bytes())
        max_count, max_lines = budget.get(name, [0, 0])
        if count > max_count or lines > max_lines:
            violations.append(f"{name}: {count}/{lines} comments/lines exceeds {max_count}/{max_lines}")
        if count:
            actual[name] = [count, lines]
    if tighten and not violations:
        budget_path.write_text(json.dumps(actual, indent=2) + "\n")
    return violations


def main():
    parser = argparse.ArgumentParser(description="Check per-file Python comment and line budgets")
    parser.add_argument("--tighten", action="store_true")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    violations = check(root, args.tighten)
    if violations:
        parser.exit(1, "\n".join(violations) + "\n")


if __name__ == "__main__":
    main()
