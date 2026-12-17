#!/usr/bin/env python3
"""Build TruAgent Handbook (handbook.html + builder/handbook-data.js) from truagent-world/Handbook.

Zero external dependencies (Python 3.9+ standard library only).

Usage:
    python3 builder/build-handbook.py [path/to/Handbook]

Resolution order when no argument is provided:
    1. $TRULAB_HANDBOOK_DIR
    2. ../Handbook
    3. ../Docs
    4. ../Documentation
"""
from __future__ import annotations

import html
import json
import os
import posixpath
import re
import shutil
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple

SCRIPT_DIR = Path(__file__).resolve().parent
FRONTEND_DIR = SCRIPT_DIR.parent
REPO_URL = "https://github.com/truagent-world/Handbook"
SITE_PREFIX = "https://truagent-world.github.io/"

# Ordered module tree for the Handbook sidebar.
# Only the default module ("guide") starts expanded on initial load.
MODULES = [
    {
        "id": "guide",
        "title": "Guide",
        "pages": [
            ("guide/overview", "Overview", "guide/README.md"),
            ("guide/setup", "Environment Setup", "guide/00-setup.md"),
            ("guide/web-quickstart", "Web Quickstart", "guide/01-web-quickstart.md"),
            ("guide/cli-quickstart", "CLI Quickstart", "guide/01-quickstart.md"),
            ("guide/custom-code", "Custom Code & Extensions", "guide/02-custom-code.md"),
            ("guide/troubleshooting", "Troubleshooting", "guide/03-troubleshooting.md"),
        ],
    },
    {
        "id": "concepts",
        "title": "Concepts",
        "pages": [
            ("concepts/design-philosophy", "01 Design Philosophy", "concepts/01-design-philosophy.md"),
            ("concepts/overall-architecture", "02 Overall Architecture", "concepts/02-overall-architecture.md"),
            ("concepts/kernel-design", "03 Kernel Design", "concepts/03-kernel-design.md"),
            ("concepts/scenario-protocol", "04 Scenario Protocol", "concepts/04-scenario-protocol.md"),
        ],
    },
    {
        "id": "scenarios",
        "title": "Scenarios",
        "pages": [
            ("scenarios/overview", "Overview", "scenarios/README.md"),
            ("scenarios/openlibrary", "Open Library", "scenarios/openlibrary_sampled.md"),
            ("scenarios/retail", "Retail Operations", "scenarios/tau_retail_fulfillment.md"),
            ("scenarios/science-virtual-lab", "Scientific Research", "scenarios/science_virtual_lab.md"),
            ("scenarios/cooperbench", "CooperBench", "scenarios/cooperbench.md"),
            ("scenarios/scenario-template", "Scenario Template", "scenarios/scenario_template.md"),
        ],
    },
    {
        "id": "reference",
        "title": "Reference",
        "pages": [
            ("reference/overview", "Overview", "reference/README.md"),
            ("reference/scenario-contract", "Scenario Contract", "reference/scenario-contract.md"),
            ("reference/usage", "Token Usage", "reference/usage.md"),
        ],
    },
]

DEFAULT_PAGE = "guide/overview"

# Index-only markdown files that redirect to a rendered page when linked.
FILE_ALIASES = {
    "README.md": "guide/overview",
    "concepts/README.md": "concepts/design-philosophy",
}

# Preserve anchors from the former single-page user-guide.html and module shortcuts.
LEGACY_ANCHORS = {
    "overview": "guide/overview",
    "setup": "guide/setup",
    "first-run": "guide/web-quickstart:your-first-run",
    "trace": "guide/web-quickstart:check-the-result",
    "scenarios": "scenarios/overview",
    "custom-code": "guide/custom-code",
    "cases": "guide/web-quickstart:compare-cases",
    "usage": "guide/web-quickstart:token-usage",
    "troubleshooting": "guide/troubleshooting",
    "custom-handler": "guide/troubleshooting:5-custom_handler_disabled-in-web-mode",
    "guide": "guide/overview",
    "concepts": "concepts/design-philosophy",
    "reference": "reference/overview",
}

FAVICON_URI = (
    "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20"
    "viewBox%3D%220%200%2032%2032%22%3E%3Crect%20width%3D%2232%22%20height%3D%2232%22%20"
    "rx%3D%228%22%20fill%3D%22%23eee9df%22%2F%3E%3Cpath%20d%3D%22M7%2016h18M16%207v18"
    "M9.6%209.6l12.8%2012.8m0-12.8L9.6%2022.4%22%20stroke%3D%22%23262523%22%20"
    "stroke-width%3D%222.2%22%20stroke-linecap%3D%22round%22%2F%3E%3Ccircle%20cx%3D%2216%22%20"
    "cy%3D%2216%22%20r%3D%224%22%20fill%3D%22%23eee9df%22%20stroke%3D%22%23262523%22%20"
    "stroke-width%3D%221.75%22%2F%3E%3C%2Fsvg%3E"
)


def resolve_handbook_dir(cli_arg: Optional[str]) -> Path:
    candidates: List[Path] = []
    if cli_arg:
        candidates.append(Path(cli_arg).expanduser())
    env_dir = os.environ.get("TRULAB_HANDBOOK_DIR", "").strip()
    if env_dir:
        candidates.append(Path(env_dir).expanduser())
    parent = FRONTEND_DIR.parent
    candidates.extend([parent / "Handbook", parent / "Docs", parent / "Documentation"])
    for cand in candidates:
        if (cand / "guide" / "README.md").is_file():
            return cand.resolve()
    searched = ", ".join(str(c) for c in candidates)
    raise SystemExit(f"Could not find Handbook markdown repository. Searched: {searched}")


def slugify(text: str, counts: Dict[str, int]) -> str:
    """GitHub-compatible heading slugifier."""
    # Remove markdown link syntax, keeping link label.
    plain = re.sub(r"!\[([^\]]*)\]\([^)]+\)", r"\1", text)
    plain = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", plain)
    plain = re.sub(r"`([^`]*)`", r"\1", plain)
    plain = re.sub(r"[*~]+", "", plain)
    plain = html.unescape(plain).strip().lower()
    # Keep unicode word chars, spaces, hyphens, underscores.
    plain = re.sub(r"[^\w\s-]", "", plain)
    slug = re.sub(r"\s+", "-", plain).strip("-") or "section"
    n = counts.get(slug, 0)
    counts[slug] = n + 1
    return slug if n == 0 else f"{slug}-{n}"


def strip_plain(text: str) -> str:
    plain = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    plain = re.sub(r"`([^`]*)`", r"\1", plain)
    plain = re.sub(r"\*\*([^*]+)\*\*", r"\1", plain)
    plain = re.sub(r"\*([^*]+)\*", r"\1", plain)
    return html.unescape(plain).strip()


def split_table_row(line: str) -> List[str]:
    """Split a GFM pipe table row while honoring escaped pipes and backtick spans."""
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|") and not s.endswith(r"\|"):
        s = s[:-1]
    cells: List[str] = []
    buf: List[str] = []
    in_code = False
    i = 0
    while i < len(s):
        ch = s[i]
        if ch == "\\" and i + 1 < len(s) and s[i + 1] == "|":
            buf.append("|")
            i += 2
            continue
        if ch == "`":
            in_code = not in_code
            buf.append(ch)
            i += 1
            continue
        if ch == "|" and not in_code:
            cells.append("".join(buf).strip())
            buf = []
            i += 1
            continue
        buf.append(ch)
        i += 1
    cells.append("".join(buf).strip())
    return cells


def parse_table_alignments(line: str) -> Optional[List[str]]:
    cells = split_table_row(line)
    if not cells:
        return None
    aligns: List[str] = []
    for cell in cells:
        c = cell.strip()
        if not re.fullmatch(r":?-{3,}:?", c):
            return None
        if c.startswith(":") and c.endswith(":"):
            aligns.append("center")
        elif c.endswith(":"):
            aligns.append("right")
        else:
            aligns.append("")
    return aligns


def strip_trailing_nav(md: str) -> str:
    """Drop the bottom GitHub-only breadcrumb row after a final '---' divider."""
    lines = md.replace("\r\n", "\n").rstrip().split("\n")
    while lines and not lines[-1].strip():
        lines.pop()
    if len(lines) >= 2:
        last = lines[-1].strip()
        if re.fullmatch(r"(?:\[[^\]]+\]\([^)]+\)(?:\s*·\s*)?)+", last):
            j = len(lines) - 2
            while j >= 0 and not lines[j].strip():
                j -= 1
            if j >= 0 and re.fullmatch(r"-{3,}", lines[j].strip()):
                lines = lines[:j]
    return "\n".join(lines).rstrip() + "\n"


def render_markdown(
    md: str,
    rel_path: str,
    page_id: str,
    file_to_page: Dict[str, str],
    used_links: List[Tuple[str, str]],
    used_assets: List[str],
) -> Tuple[str, Optional[str], List[Dict[str, object]], List[str]]:
    """Render Markdown to HTML, returning (html, h1_title, toc, all_heading_ids)."""
    slug_counts: Dict[str, int] = {}
    toc: List[Dict[str, object]] = []
    all_ids: List[str] = []
    h1_title: Optional[str] = None
    src_dir = posixpath.dirname(rel_path)

    def rewrite_href(raw_url: str, is_image: bool = False) -> Tuple[str, bool]:
        """Return (rewritten_url, is_external)."""
        url = raw_url.strip()
        url = url.replace(
            "https://github.com/truagent-world/Documentation",
            REPO_URL,
        )
        if url.startswith(SITE_PREFIX):
            return url[len(SITE_PREFIX):], False
        if url.startswith(("https://", "http://", "mailto:")):
            return url, True
        if url.startswith("#"):
            anchor = url[1:]
            used_links.append((page_id, f"{page_id}:{anchor}"))
            return f"#{page_id}:{anchor}", False

        if "#" in url:
            path_part, anchor = url.split("#", 1)
        else:
            path_part, anchor = url, ""

        norm = posixpath.normpath(posixpath.join(src_dir, path_part)) if src_dir else posixpath.normpath(path_part)
        if norm.startswith("assets/"):
            used_assets.append(norm)
            return norm, False
        if norm in file_to_page:
            target = file_to_page[norm]
            if anchor:
                used_links.append((page_id, f"{target}:{anchor}"))
                return f"#{target}:{anchor}", False
            used_links.append((page_id, target))
            return f"#{target}", False
        if is_image:
            used_assets.append(norm)
        return url, False

    def render_inline(text: str) -> str:
        tokens: List[str] = []

        def hold(fragment: str) -> str:
            idx = len(tokens)
            tokens.append(fragment)
            return f"\x00T{idx}\x00"

        # 1. Inline code spans.
        def repl_code(m: re.Match[str]) -> str:
            return hold(f"<code>{html.escape(m.group(1), quote=False)}</code>")

        s = re.sub(r"`([^`]+)`", repl_code, text)

        # 2. Inline images.
        def repl_img(m: re.Match[str]) -> str:
            alt = html.escape(strip_plain(m.group(1)), quote=True)
            href, _ = rewrite_href(m.group(2), is_image=True)
            return hold(f'<img src="{html.escape(href, quote=True)}" alt="{alt}" loading="lazy">')

        s = re.sub(r"!\[([^\]]*)\]\(([^)\s]+)\)", repl_img, s)

        # 3. Markdown links (support nested bold/code placeholders inside label).
        def repl_link(m: re.Match[str]) -> str:
            label_html = format_emphasis(html.escape(m.group(1), quote=False))
            href, is_ext = rewrite_href(m.group(2), is_image=False)
            if is_ext and href.startswith(("http://", "https://")):
                return hold(
                    f'<a href="{html.escape(href, quote=True)}" target="_blank" '
                    f'rel="noopener noreferrer">{label_html}</a>'
                )
            return hold(f'<a href="{html.escape(href, quote=True)}">{label_html}</a>')

        s = re.sub(r"\[((?:[^\[\]]|\[[^\]]*\])+)\]\(([^)\s]+)\)", repl_link, s)

        # 4. Autolinks <https://...>.
        def repl_auto(m: re.Match[str]) -> str:
            href = m.group(1)
            return hold(
                f'<a href="{html.escape(href, quote=True)}" target="_blank" '
                f'rel="noopener noreferrer">{html.escape(href, quote=False)}</a>'
            )

        s = re.sub(r"<(https?://[^>\s]+)>", repl_auto, s)

        # 5. Escape remaining plain text and restore allowed <code> inside summary if passed.
        s = html.escape(s, quote=False)
        s = format_emphasis(s)

        # Restore placeholders (multiple passes in case a link wrapped a code token).
        for _ in range(4):
            if "\x00T" not in s:
                break
            s = re.sub(r"\x00T(\d+)\x00", lambda m: tokens[int(m.group(1))], s)
        return s

    def format_emphasis(s: str) -> str:
        s = re.sub(r"\*\*(?=\S)(.+?)(?<=\S)\*\*", r"<strong>\1</strong>", s)
        s = re.sub(r"(?<!\*)\*(?=\S)([^*]+?)(?<=\S)\*(?!\*)", r"<em>\1</em>", s)
        return s

    def render_code_block(lang: str, code_lines: List[str]) -> str:
        code = html.escape("\n".join(code_lines), quote=False)
        clean_lang = re.sub(r"[^a-zA-Z0-9_+-]", "", lang)
        cls = f' class="language-{clean_lang}"' if clean_lang else ""
        label = f'<span class="hb-code-lang">{clean_lang}</span>' if clean_lang else ""
        return (
            f'<div class="hb-code">'
            f'<div class="hb-code-bar">{label}'
            f'<button type="button" class="hb-copy" aria-label="Copy code">Copy</button>'
            f"</div>"
            f"<pre><code{cls}>{code}</code></pre>"
            f"</div>"
        )

    def render_blocks(lines: List[str]) -> str:
        nonlocal h1_title
        out: List[str] = []
        i = 0
        n = len(lines)

        while i < n:
            line = lines[i]
            stripped = line.strip()

            if not stripped:
                i += 1
                continue

            # Fenced code block.
            fence = re.match(r"^ {0,3}(`{3,})\s*(.*)$", line)
            if fence:
                marker = fence.group(1)
                lang = fence.group(2).strip()
                i += 1
                code_lines: List[str] = []
                while i < n and not re.match(rf"^ {{0,3}}{re.escape(marker)}\s*$", lines[i]):
                    code_lines.append(lines[i])
                    i += 1
                if i < n:
                    i += 1
                out.append(render_code_block(lang, code_lines))
                continue

            # <details> block.
            if stripped == "<details>":
                i += 1
                summary_html = "Details"
                inner: List[str] = []
                while i < n and lines[i].strip() != "</details>":
                    sm = re.fullmatch(r"\s*<summary>(.*)</summary>\s*", lines[i])
                    if sm:
                        # Convert inline <code>...</code> inside summary safely.
                        raw_sum = re.sub(r"<code>([^<]+)</code>", r"`\1`", sm.group(1))
                        summary_html = render_inline(raw_sum)
                    else:
                        inner.append(lines[i])
                    i += 1
                if i < n:
                    i += 1
                inner_html = render_blocks(inner)
                out.append(f"<details><summary>{summary_html}</summary><div class=\"hb-details-body\">{inner_html}</div></details>")
                continue

            # Horizontal rule.
            if re.fullmatch(r"-{3,}", stripped):
                out.append("<hr>")
                i += 1
                continue

            # Heading (# .. ####).
            hm = re.match(r"^(#{1,4})\s+(.+?)\s*#*$", stripped)
            if hm:
                level = len(hm.group(1))
                raw_text = hm.group(2)
                if level == 1 and h1_title is None:
                    h1_title = strip_plain(raw_text)
                    out.append(f"<h1>{render_inline(raw_text)}</h1>")
                else:
                    hid = slugify(raw_text, slug_counts)
                    all_ids.append(hid)
                    if level in (2, 3):
                        toc.append({"id": hid, "text": strip_plain(raw_text), "level": level})
                    out.append(f'<h{level} id="hb-h-{hid}" data-heading-id="{hid}">{render_inline(raw_text)}</h{level}>')
                i += 1
                continue

            # Standalone image -> figure with click-to-zoom class.
            im = re.fullmatch(r"!\[([^\]]*)\]\(([^)\s]+)\)", stripped)
            if im:
                alt_plain = strip_plain(im.group(1))
                href, _ = rewrite_href(im.group(2), is_image=True)
                cap = f"<figcaption>{html.escape(alt_plain, quote=False)}</figcaption>" if alt_plain else ""
                out.append(
                    f'<figure class="hb-figure">'
                    f'<img src="{html.escape(href, quote=True)}" alt="{html.escape(alt_plain, quote=True)}" '
                    f'class="hb-diagram" tabindex="0" loading="lazy">'
                    f"{cap}</figure>"
                )
                i += 1
                continue

            # Blockquote.
            if stripped.startswith(">"):
                q_lines: List[str] = []
                while i < n and lines[i].strip().startswith(">"):
                    q_lines.append(re.sub(r"^\s*>\s?", "", lines[i]))
                    i += 1
                out.append(f"<blockquote>{render_blocks(q_lines)}</blockquote>")
                continue

            # GFM table.
            if "|" in line and i + 1 < n:
                aligns = parse_table_alignments(lines[i + 1])
                if aligns is not None:
                    headers = split_table_row(line)
                    i += 2
                    rows: List[List[str]] = []
                    while i < n and "|" in lines[i] and lines[i].strip():
                        rows.append(split_table_row(lines[i]))
                        i += 1
                    thead_cells = []
                    for col_idx, cell in enumerate(headers):
                        al = aligns[col_idx] if col_idx < len(aligns) else ""
                        attr = f' style="text-align:{al}"' if al else ""
                        thead_cells.append(f"<th{attr}>{render_inline(cell)}</th>")
                    tbody_rows = []
                    for row in rows:
                        tds = []
                        for col_idx in range(len(headers)):
                            val = row[col_idx] if col_idx < len(row) else ""
                            al = aligns[col_idx] if col_idx < len(aligns) else ""
                            attr = f' style="text-align:{al}"' if al else ""
                            tds.append(f"<td{attr}>{render_inline(val)}</td>")
                        tbody_rows.append("<tr>" + "".join(tds) + "</tr>")
                    out.append(
                        '<div class="hb-table-wrap"><table>'
                        "<thead><tr>" + "".join(thead_cells) + "</tr></thead>"
                        "<tbody>" + "".join(tbody_rows) + "</tbody>"
                        "</table></div>"
                    )
                    continue

            # Unordered or ordered list.
            lm = re.match(r"^( *)([-*]|\d+\.)\s+(.*)$", line)
            if lm:
                base_indent = len(lm.group(1))
                is_ordered = lm.group(2).endswith(".")
                tag = "ol" if is_ordered else "ul"
                start_attr = ""
                if is_ordered:
                    start_num = int(lm.group(2)[:-1])
                    if start_num != 1:
                        start_attr = f' start="{start_num}"'
                items_html: List[str] = []
                while i < n:
                    cur = lines[i]
                    m_item = re.match(r"^( *)([-*]|\d+\.)\s+(.*)$", cur)
                    if not m_item:
                        break
                    cur_indent = len(m_item.group(1))
                    cur_ordered = m_item.group(2).endswith(".")
                    if cur_indent != base_indent or cur_ordered != is_ordered:
                        break
                    content_indent = cur_indent + len(m_item.group(2)) + 1
                    item_lines = [m_item.group(3)]
                    i += 1
                    while i < n:
                        nxt = lines[i]
                        if not nxt.strip():
                            # Peek ahead to see if another indented continuation or sibling follows.
                            k = i + 1
                            while k < n and not lines[k].strip():
                                k += 1
                            if k < n and (len(lines[k]) - len(lines[k].lstrip(" "))) >= base_indent + 2:
                                item_lines.append("")
                                i += 1
                                continue
                            break
                        nxt_indent = len(nxt) - len(nxt.lstrip(" "))
                        if nxt_indent >= base_indent + 2:
                            trim = min(nxt_indent, content_indent)
                            item_lines.append(nxt[trim:])
                            i += 1
                        else:
                            break
                    # Render simple single-paragraph item without wrapping <p>, rich items with blocks.
                    has_block = any(
                        re.match(r"^\s*(?:[-*]|\d+\.|>|`{3,}|\|)", ln) or not ln.strip()
                        for ln in item_lines[1:]
                    )
                    if not has_block:
                        joined = " ".join(ln.strip() for ln in item_lines if ln.strip())
                        items_html.append(f"<li>{render_inline(joined)}</li>")
                    else:
                        lead = item_lines[0].strip()
                        rest = render_blocks(item_lines[1:])
                        items_html.append(f"<li>{render_inline(lead)}{rest}</li>")
                out.append(f"<{tag}{start_attr}>" + "".join(items_html) + f"</{tag}>")
                continue

            # Paragraph (join consecutive plain lines).
            p_lines = [stripped]
            i += 1
            while i < n:
                nxt = lines[i]
                ns = nxt.strip()
                if (
                    not ns
                    or re.match(r"^(#{1,4})\s+", ns)
                    or ns.startswith(">")
                    or ns.startswith("```")
                    or ns in ("<details>", "</details>")
                    or re.fullmatch(r"-{3,}", ns)
                    or re.match(r"^( *)([-*]|\d+\.)\s+", nxt)
                    or ("|" in nxt and i + 1 < n and parse_table_alignments(lines[i + 1]) is not None)
                ):
                    break
                p_lines.append(ns)
                i += 1
            out.append(f"<p>{render_inline(' '.join(p_lines))}</p>")

        return "\n".join(out)

    cleaned = strip_trailing_nav(md)
    rendered = render_blocks(cleaned.split("\n"))
    return rendered, h1_title, toc, all_ids


def render_sidebar_html() -> str:
    chevron = (
        '<svg class="hb-chevron" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">'
        '<path d="M6 3.5L10.5 8L6 12.5" fill="none" stroke="currentColor" stroke-width="1.7" '
        'stroke-linecap="round" stroke-linejoin="round"/></svg>'
    )
    groups: List[str] = []
    for mod in MODULES:
        expanded = mod["id"] == "guide"
        exp_str = "true" if expanded else "false"
        hidden_attr = "" if expanded else " hidden"
        first_page = mod["pages"][0][0]
        items: List[str] = []
        for pid, title, _rel in mod["pages"]:
            cur = ' aria-current="page"' if pid == DEFAULT_PAGE else ""
            items.append(
                f'<li class="hb-page-item" data-page-item="{pid}">'
                f'<a class="hb-page-link" href="#{pid}" data-page="{pid}"{cur}>{html.escape(title)}</a>'
                f'<ul class="hb-subtoc" data-subtoc="{pid}" hidden></ul>'
                f"</li>"
            )
        groups.append(
            f'<div class="hb-group" data-module="{mod["id"]}">'
            f'<button type="button" class="hb-group-toggle" aria-expanded="{exp_str}" '
            f'aria-controls="hb-group-{mod["id"]}" data-module-toggle="{mod["id"]}" '
            f'data-first-page="{first_page}">'
            f"<span>{html.escape(mod['title'])}</span>{chevron}"
            f"</button>"
            f'<ul class="hb-group-list" id="hb-group-{mod["id"]}"{hidden_attr}>'
            + "".join(items)
            + "</ul></div>"
        )
    return "\n".join(groups)


def render_toc_items(toc: List[Dict[str, object]], page_id: str) -> str:
    items = []
    for entry in toc:
        cls = "hb-toc-link is-sub" if entry["level"] == 3 else "hb-toc-link"
        items.append(
            f'<li><a class="{cls}" href="#{page_id}:{entry["id"]}" '
            f'data-anchor="{entry["id"]}">{html.escape(str(entry["text"]))}</a></li>'
        )
    return "".join(items)


def build_handbook_html(default_page: Dict[str, object], next_page: Optional[Dict[str, object]]) -> str:
    sidebar_html = render_sidebar_html()
    toc_html = render_toc_items(default_page["toc"], str(default_page["id"]))  # type: ignore[arg-type]
    next_html = ""
    if next_page:
        next_html = (
            f'<a class="hb-pager-link is-next" href="#{next_page["id"]}">'
            f'<span class="hb-pager-label">Next</span>'
            f'<span class="hb-pager-title">{html.escape(str(next_page["title"]))}</span>'
            f"</a>"
        )
    return f"""<!-- Generated by builder/build-handbook.py from truagent-world/Handbook. Do not edit by hand. -->
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#faf9f6">
  <title>Handbook · TruAgent</title>
  <link rel="icon" href="{FAVICON_URI}" type="image/svg+xml">
  <link rel="stylesheet" href="builder/landing.css">
  <link rel="stylesheet" href="builder/handbook.css">
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <header>
    <div class="wrap header-row">
      <a href="TruLab.html#home" class="wordmark" aria-label="TruAgent home"><img src="{FAVICON_URI}" width="28" height="28" alt="">TruAgent</a>
      <nav aria-label="Main navigation">
        <a href="TruLab.html#scenarios">Why TruAgent</a>
        <a href="TruLab.html#exploration">Explore</a>
      </nav>
      <nav class="nav-tools" aria-label="Resources">
        <a href="handbook.html" aria-label="Handbook" data-label="Handbook" aria-current="page">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="11.25"/>
            <path fill="var(--paper)" d="M5.5 7.2q3-.6 5.8 1.1v9q-2.8-1.7-5.8-1.1zM18.5 7.2q-3-.6-5.8 1.1v9q2.8-1.7 5.8-1.1z"/>
          </svg>
        </a>
        <a href="#team" aria-label="Team and Contact" data-label="Team">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="11.25"/>
            <circle fill="var(--paper)" cx="9.5" cy="9.1" r="2.3"/>
            <path fill="var(--paper)" d="M5.4 16.2c0-2.1 1.8-3.6 4.1-3.6s4.1 1.5 4.1 3.6c0 .35-.28.6-.65.6h-6.9c-.37 0-.65-.25-.65-.6Z"/>
            <circle fill="var(--paper)" cx="15.3" cy="9.9" r="1.85"/>
            <path fill="var(--paper)" d="M14.4 13.05c.28-.08.58-.13.9-.13 1.85 0 3.3 1.25 3.3 3.28 0 .35-.28.6-.65.6h-3.15c.14-.4.2-.82.2-1.25 0-.93-.22-1.78-.6-2.5Z"/>
          </svg>
        </a>
        <a class="github" href="https://github.com/truagent-world" target="_blank" rel="noopener noreferrer" aria-label="TruAgent on GitHub"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M12 .75a11.25 11.25 0 0 0-3.56 21.92c.56.1.77-.24.77-.54v-2.1c-3.13.68-3.79-1.33-3.79-1.33-.51-1.3-1.25-1.65-1.25-1.65-1.02-.7.08-.69.08-.69 1.13.08 1.72 1.16 1.72 1.16 1 1.73 2.64 1.23 3.29.94.1-.73.39-1.23.71-1.51-2.5-.28-5.12-1.25-5.12-5.56 0-1.23.44-2.23 1.16-3.02-.12-.28-.5-1.43.11-2.98 0 0 .95-.3 3.09 1.15a10.76 10.76 0 0 1 5.62 0c2.15-1.45 3.09-1.15 3.09-1.15.61 1.55.23 2.7.12 2.98.72.79 1.15 1.79 1.15 3.02 0 4.32-2.63 5.28-5.13 5.56.4.35.76 1.03.76 2.08v3.1c0 .3.2.65.77.54A11.25 11.25 0 0 0 12 .75Z"/></svg></a>
      </nav>
    </div>
  </header>
  <main id="main" class="hb-wrap hb-shell">
    <aside class="hb-sidebar" aria-label="Handbook navigation">
      <button type="button" class="hb-mobile-toggle" id="hb-mobile-toggle" aria-controls="hb-nav" aria-expanded="false" hidden>
        <span class="hb-mobile-label" id="hb-mobile-label">Guide · Overview</span>
      </button>
      <nav id="hb-nav" class="hb-nav" aria-label="Handbook chapters">
        <p class="hb-nav-eyebrow">Handbook</p>
        {sidebar_html}
      </nav>
    </aside>
    <div class="hb-main">
      <div class="hb-crumb" id="hb-crumb" aria-label="Breadcrumb">
        <a href="#guide/overview">Guide</a><span aria-hidden="true">/</span><span>Overview</span>
      </div>
      <article class="hb-article" id="hb-content">
        {default_page["html"]}
      </article>
      <div class="hb-meta-row">
        <a class="hb-source-link" id="hb-source-link" href="{REPO_URL}/blob/main/{default_page["source"]}" target="_blank" rel="noopener noreferrer">View source on GitHub</a>
      </div>
      <nav class="hb-pager" id="hb-pager" aria-label="Page navigation">
        <span></span>
        {next_html}
      </nav>
    </div>
    <aside class="hb-toc" id="hb-toc-wrap" aria-label="On this page">
      <p class="hb-toc-title">On this page</p>
      <ul class="hb-toc-list" id="hb-toc">{toc_html}</ul>
    </aside>
  </main>
  <dialog class="scenario-preview hb-lightbox" id="hb-lightbox" aria-label="Diagram preview">
    <div class="preview-tools">
      <button type="button" id="hb-lightbox-close" aria-label="Close diagram">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </div>
    <div class="preview-scroll">
      <img id="hb-lightbox-img" src="" alt="">
    </div>
  </dialog>
  <script src="builder/handbook-data.js"></script>
  <script src="builder/handbook.js"></script>
  <footer id="team">
    <div class="wrap footer-grid">
      <div class="footer-brand">
        <a href="TruLab.html#home" class="wordmark" aria-label="TruAgent home"><img src="{FAVICON_URI}" width="28" height="28" alt="">TruAgent</a>
        <p class="footer-tagline">The Environment Layer for the Agentic AI Stack.</p>
      </div>
      <div class="footer-credits">
        <p class="footer-powered">Powered by <a href="https://mincyu.github.io/" class="lab-link" target="_blank" rel="noopener noreferrer">S4 Lab</a></p>
        <ul class="team-list" aria-label="Project contributors and contact">
          <li>
            <span class="member-name">ZHENG Yihao</span>
            <a class="member-email" href="mailto:225040496@link.cuhk.edu.cn">225040496@link.cuhk.edu.cn</a>
          </li>
          <li>
            <span class="member-name">ZHAO Jiamu</span>
            <a class="member-email" href="mailto:225040485@link.cuhk.edu.cn">225040485@link.cuhk.edu.cn</a>
          </li>
          <li>
            <span class="member-name">FU Tianlin</span>
            <a class="member-email" href="mailto:tianlinfu@link.cuhk.edu.cn">tianlinfu@link.cuhk.edu.cn</a>
          </li>
          <li>
            <span class="member-name">WU Bohui</span>
            <a class="member-email" href="mailto:bohuiwu1@link.cuhk.edu.cn">bohuiwu1@link.cuhk.edu.cn</a>
          </li>
          <li>
            <span class="member-name">YU Minchen</span>
            <a class="member-email" href="mailto:yuminchen@cuhk.edu.cn">yuminchen@cuhk.edu.cn</a>
          </li>
        </ul>
      </div>
    </div>
  </footer>
</body>
</html>
"""


def main(argv: List[str]) -> int:
    handbook_dir = resolve_handbook_dir(argv[1] if len(argv) > 1 else None)

    file_to_page: Dict[str, str] = dict(FILE_ALIASES)
    for mod in MODULES:
        for pid, _title, rel in mod["pages"]:
            file_to_page[rel] = pid

    pages: Dict[str, Dict[str, object]] = {}
    order: List[str] = []
    heading_ids_by_page: Dict[str, set[str]] = {}
    used_links: List[Tuple[str, str]] = []
    used_assets: List[str] = []

    for mod in MODULES:
        for pid, title, rel in mod["pages"]:
            md_path = handbook_dir / rel
            if not md_path.is_file():
                raise SystemExit(f"Missing markdown file: {md_path}")
            raw_md = md_path.read_text(encoding="utf-8")
            body_html, h1, toc, all_ids = render_markdown(
                raw_md, rel, pid, file_to_page, used_links, used_assets
            )
            pages[pid] = {
                "id": pid,
                "module": mod["id"],
                "moduleTitle": mod["title"],
                "title": title,
                "heading": h1 or title,
                "source": rel,
                "toc": toc,
                "html": body_html,
            }
            order.append(pid)
            heading_ids_by_page[pid] = set(all_ids)

    # Validate internal links and legacy anchor mappings.
    errors: List[str] = []
    for src_pid, target in used_links:
        if ":" in target:
            t_page, t_anchor = target.split(":", 1)
            if t_page not in pages:
                errors.append(f"{src_pid}: broken page link '{t_page}'")
            elif t_anchor not in heading_ids_by_page[t_page]:
                errors.append(
                    f"{src_pid}: broken anchor '{t_anchor}' in '{t_page}' "
                    f"(known: {sorted(heading_ids_by_page[t_page])})"
                )
        elif target not in pages:
            errors.append(f"{src_pid}: broken page link '{target}'")

    for alias, target in LEGACY_ANCHORS.items():
        if ":" in target:
            t_page, t_anchor = target.split(":", 1)
            if t_page not in pages or t_anchor not in heading_ids_by_page[t_page]:
                errors.append(f"legacy anchor #{alias} -> broken target '{target}'")
        elif target not in pages:
            errors.append(f"legacy anchor #{alias} -> broken target '{target}'")

    # Sync SVG assets from Handbook/assets -> Frontend/assets.
    src_assets = handbook_dir / "assets"
    dst_assets = FRONTEND_DIR / "assets"
    dst_assets.mkdir(parents=True, exist_ok=True)
    copied_svgs = 0
    if src_assets.is_dir():
        for svg in sorted(src_assets.glob("*.svg")):
            shutil.copy2(svg, dst_assets / svg.name)
            copied_svgs += 1

    for asset_rel in sorted(set(used_assets)):
        if not (FRONTEND_DIR / asset_rel).is_file():
            errors.append(f"missing asset: {asset_rel}")

    if errors:
        raise SystemExit("Handbook build validation failed:\n  - " + "\n  - ".join(errors))

    payload = {
        "defaultPage": DEFAULT_PAGE,
        "repoUrl": REPO_URL,
        "order": order,
        "modules": [
            {
                "id": m["id"],
                "title": m["title"],
                "firstPage": m["pages"][0][0],
            }
            for m in MODULES
        ],
        "legacyAnchors": LEGACY_ANCHORS,
        "pages": pages,
    }

    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    encoded = encoded.replace("</", "<\\/").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    data_path = SCRIPT_DIR / "handbook-data.js"
    data_path.write_text(
        "// Generated by builder/build-handbook.py from truagent-world/Handbook. Do not edit by hand.\n"
        f"window.__HANDBOOK__={encoded};\n",
        encoding="utf-8",
    )

    default_obj = pages[DEFAULT_PAGE]
    next_obj = pages[order[1]] if len(order) > 1 else None
    html_path = FRONTEND_DIR / "handbook.html"
    html_path.write_text(build_handbook_html(default_obj, next_obj), encoding="utf-8")

    print(
        f"Built Handbook from {handbook_dir}: "
        f"{len(pages)} pages, {copied_svgs} SVG assets, "
        f"{len(used_links)} internal links verified."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
