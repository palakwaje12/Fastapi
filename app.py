"""
Student Management Dashboard: Streamlit host
============================================
This file is the Python layer only. The interface itself lives in web/:

    web/index.html   structure (HTML only)
    web/style.css    all styling
    web/app.js       all behaviour and the FastAPI calls

Streamlit can only display custom HTML inside an iframe, and that iframe can't
load sibling files by URL. So at runtime this script reads the three files from
disk and swaps the <link> and <script> tags in index.html for their contents.
The source files stay separate and index.html still references them normally.

Run:
    uvicorn main:app --reload      (backend, in the folder that has main.py)
    streamlit run app.py           (this dashboard)
"""

import html
import os
import re
from pathlib import Path

import streamlit as st
import streamlit.components.v1 as components

ROOT = Path(__file__).resolve().parent
WEB_DIR = ROOT / "web"
TEMPLATE_FILE = WEB_DIR / "index.html"
STYLE_FILE = WEB_DIR / "style.css"
SCRIPT_FILE = WEB_DIR / "app.js"

DEFAULT_API_URL = os.getenv("API_BASE_URL", "http://127.0.0.1:8000")

# The exact tags index.html uses to reference the project's own CSS and JS.
STYLE_TAG = re.compile(r'<link[^>]+href="style\.css"[^>]*>')
SCRIPT_TAG = re.compile(r'<script[^>]+src="app\.js"[^>]*></script>')

st.set_page_config(
    page_title="Student Management Dashboard",
    page_icon="🎓",
    layout="wide",
    initial_sidebar_state="collapsed",
)


def build_page(api_url: str) -> str:
    """Read the template, CSS and JS from disk and assemble one document."""
    page = TEMPLATE_FILE.read_text(encoding="utf-8")
    css = STYLE_FILE.read_text(encoding="utf-8")
    js = SCRIPT_FILE.read_text(encoding="utf-8")

    # Lambdas keep backslashes in the CSS/JS from being treated as regex escapes.
    page = STYLE_TAG.sub(lambda _: "<style>\n" + css + "\n</style>", page)
    page = SCRIPT_TAG.sub(lambda _: "<script>\n" + js + "\n</script>", page)
    return page.replace("__API_BASE_URL__", html.escape(api_url, quote=True))


def main() -> None:
    # Connection settings live in the Streamlit sidebar (collapsed by default).
    with st.sidebar:
        st.header("Connection")
        api_url = st.text_input("FastAPI base URL", value=DEFAULT_API_URL).strip().rstrip("/")
        frame_height = st.slider("Dashboard height (px)", min_value=600, max_value=1400, value=900, step=50)
        st.caption("Start the backend with `uvicorn main:app --reload`.")

    missing = [p.name for p in (TEMPLATE_FILE, STYLE_FILE, SCRIPT_FILE) if not p.exists()]
    if missing:
        st.error(f"Missing project files: {', '.join(missing)}. Keep the web/ folder next to app.py.")
        st.stop()

    if not api_url.startswith(("http://", "https://")):
        st.error("The API URL must start with http:// or https://")
        st.stop()

    components.html(build_page(api_url), height=frame_height, scrolling=False)


main()
