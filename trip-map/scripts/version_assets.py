#!/usr/bin/env python3
"""Stamp local JS/CSS references in every page with their content hashes."""
from pathlib import Path
import hashlib
import re
root = Path(__file__).resolve().parents[1]
site = root / 'dist' if (root / 'dist' / 'index.html').exists() else root
for page in site.glob('*.html'):
    def version(match):
        attr, path = match.group(1), match.group(2)
        if path.startswith(('http:', 'https:', '//')):
            return match.group(0)
        target = site / path
        if not target.is_file():
            raise FileNotFoundError(f'{page.name} references missing asset {path}')
        digest = hashlib.sha256(target.read_bytes()).hexdigest()[:10]
        return f'{attr}="{path}?v={digest}"'
    text = re.sub(r'(src|href)="([^"?]+\.(?:js|css))(?:\?[^\"]*)?"', version, page.read_text())
    page.write_text(text)
print('Versioned local JS/CSS references in all pages.')
